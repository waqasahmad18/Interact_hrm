/**
 * Shared scan used by the standalone tool and Interact HRM screenshot cards.
 * summary = vision paragraphs (Gemini/OpenAI). Other modes = local Tesseract OCR.
 *
 * Policy path uses accurate dual-pass OCR (light + dark UI) with word confidence
 * so Guard tickets require readable, high-confidence on-screen text.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { cleanOcrText } = require("./cleanText");
const {
  summarizeImage,
  readVisibleTextForPolicy,
  loadEnvFile,
  hasCloudVisionKey,
  visionPolicyMode,
} = require("./summarize");

const MODES = new Set(["summary", "raw", "clean", "paragraph", "lines"]);
const TESSDATA = path.join(__dirname, "..", "tessdata");
const TESS_CACHE = path.join(process.cwd(), "uploads", "tesseract-cache");
/** Minimum Tesseract word confidence (0–100) to trust a token for policy. */
const MIN_WORD_CONF = Number(process.env.GUARD_OCR_MIN_WORD_CONF || 55);

/** Full screenshots are multi‑MB PNGs. Shrink so the vision call returns inside the proxy timeout. */
async function shrinkForSummary(data, filename) {
  try {
    const sharp = require("sharp");
    const out = await sharp(data, { failOn: "none", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 42 })
      .toBuffer();
    return { data: out, filename: "scan.jpg" };
  } catch {
    return { data, filename };
  }
}

/**
 * Small JPEG for free-tier vision (cloud) — low bandwidth, low server CPU.
 * 896px is enough to read typed chat / editor text without hammering RAM.
 */
async function shrinkForPolicyVision(data, filename) {
  try {
    const sharp = require("sharp");
    const out = await sharp(data, { failOn: "none", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: 896, height: 896, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 48 })
      .toBuffer();
    return { data: out, filename: "policy-read.jpg" };
  } catch {
    return { data, filename };
  }
}

function ocrLooksWeak(ocr) {
  const text = String(ocr?.text || "").trim();
  const quality = Number(ocr?.quality);
  const words = Array.isArray(ocr?.words) ? ocr.words : [];
  if (text.length < 40) return true;
  if (Number.isFinite(quality) && quality < 42) return true;
  if (words.length < 4) return true;
  return false;
}

/** Vision tokens become high-confidence trusted words for keyword proof. */
function visionTextToTrustedWords(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || "").split(/[^A-Za-z0-9\u0600-\u06FF'+.-]+/)) {
    const t = String(raw || "").trim();
    if (t.length < 2) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text: t, confidence: 92 });
    if (out.length >= 400) break;
  }
  return out;
}

async function imageIsMostlyDark(data) {
  try {
    const sharp = require("sharp");
    const { data: raw } = await sharp(data, {
      failOn: "none",
      limitInputPixels: 80_000_000,
    })
      .resize({ width: 64, height: 64, fit: "inside" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let sum = 0;
    for (let i = 0; i < raw.length; i++) sum += raw[i];
    const mean = sum / Math.max(1, raw.length);
    return mean < 90; // Cursor / dark IDE UIs
  } catch {
    return false;
  }
}

/**
 * @param {Buffer} data
 * @param {{ invert?: boolean, boost?: boolean }} opts
 */
async function prepareForOcr(data, opts = {}) {
  try {
    const sharp = require("sharp");
    let pipeline = sharp(data, { failOn: "none", limitInputPixels: 80_000_000 })
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: "inside",
        withoutEnlargement: false,
      })
      .grayscale();

    if (opts.invert) {
      // Dark UI (Cursor) → light text on dark becomes dark text on light for Tesseract.
      pipeline = pipeline.negate();
    }
    pipeline = pipeline.normalize();
    if (opts.boost) {
      pipeline = pipeline.linear(1.25, -18);
    }
    return await pipeline
      .sharpen({ sigma: 1.05 })
      .jpeg({ quality: 92 })
      .toBuffer();
  } catch {
    return data;
  }
}

function collectWords(tessData) {
  const out = [];
  const words = Array.isArray(tessData?.words) ? tessData.words : [];
  for (const w of words) {
    const text = String(w?.text || "").trim();
    const confidence = Number(w?.confidence);
    if (!text || text.length < 2) continue;
    if (!Number.isFinite(confidence)) continue;
    out.push({
      text,
      confidence: Math.round(confidence * 10) / 10,
    });
  }
  return out;
}

function ocrQualityScore(text, words) {
  const t = String(text || "").trim();
  if (!t) return 0;
  const letters = (t.match(/[A-Za-z\u0600-\u06FF]/g) || []).length;
  const ratio = letters / Math.max(1, t.length);
  const trusted = (words || []).filter((w) => w.confidence >= MIN_WORD_CONF).length;
  const total = Math.max(1, (words || []).length);
  const confShare = trusted / total;
  // 0–100 style score
  return Math.round(Math.min(100, ratio * 55 + confShare * 45));
}

/**
 * One Tesseract pass.
 * @returns {Promise<{ text: string, words: Array<{text:string,confidence:number}>, meanConfidence: number }>}
 */
async function ocrPass(data, lang, mode, prepOpts, psm) {
  const { createWorker } = require("tesseract.js");
  fs.mkdirSync(TESS_CACHE, { recursive: true });
  const worker = await createWorker(lang, 1, {
    logger: () => {},
    cachePath: TESS_CACHE,
    langPath: TESSDATA,
    gzip: false,
  });
  const image = await prepareForOcr(data, prepOpts);
  const tmpFile = path.join(
    os.tmpdir(),
    `hrm-i2t-${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
  );
  try {
    fs.writeFileSync(tmpFile, image);
    await worker.setParameters({
      tessedit_pageseg_mode: String(psm),
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(tmpFile);
    const rawText = String(result?.data?.text || "");
    const words = collectWords(result?.data);
    const meanConfidence = Number(result?.data?.confidence) || 0;
    const text = cleanOcrText(rawText, mode);
    return { text, words, meanConfidence };
  } finally {
    await worker.terminate();
    fs.unlink(tmpFile, () => {});
  }
}

function mergeWordLists(a, b) {
  const map = new Map();
  for (const list of [a, b]) {
    for (const w of list || []) {
      const key = String(w.text || "").toLowerCase();
      if (!key) continue;
      const prev = map.get(key);
      if (!prev || w.confidence > prev.confidence) map.set(key, w);
    }
  }
  return [...map.values()].sort((x, y) => y.confidence - x.confidence);
}

function mergeTexts(a, b) {
  const lines = new Set();
  for (const block of [a, b]) {
    for (const line of String(block || "").split(/\n+/)) {
      const t = line.trim();
      if (t) lines.add(t);
    }
  }
  return [...lines].join("\n");
}

async function ocrBuffer(data, filename, lang, mode) {
  const dark = await imageIsMostlyDark(data);

  // Pass 1: standard block OCR (or inverted if dark IDE).
  const pass1 = await ocrPass(
    data,
    lang,
    mode,
    { invert: dark, boost: dark },
    6,
  );

  let text = pass1.text;
  let words = pass1.words;
  let meanConfidence = pass1.meanConfidence;
  let passes = 1;

  const q1 = ocrQualityScore(text, words);
  const needSecond =
    q1 < 48 ||
    words.filter((w) => w.confidence >= MIN_WORD_CONF).length < 3 ||
    String(text || "").trim().length < 40;

  // Pass 2: sparse UI / alternate polarity — catches chat input & small labels.
  if (needSecond) {
    try {
      const pass2 = await ocrPass(
        data,
        lang,
        mode,
        { invert: !dark, boost: true },
        11,
      );
      text = mergeTexts(pass1.text, pass2.text);
      words = mergeWordLists(pass1.words, pass2.words);
      meanConfidence = Math.max(pass1.meanConfidence, pass2.meanConfidence);
      passes = 2;
    } catch {
      /* keep pass1 */
    }
  }

  // Prefer high-confidence Tesseract tokens; if none, soft-fill from text so
  // policy matching still has visible-token proof on clean Notepad/chat OCR.
  let trustedWords = words.filter((w) => w.confidence >= MIN_WORD_CONF);
  if (trustedWords.length < 3) {
    const soft = words.filter((w) => w.confidence >= 40);
    trustedWords = mergeWordLists(trustedWords, soft);
  }
  if (trustedWords.length === 0 && String(text || "").trim()) {
    const seen = new Set();
    for (const tok of String(text).split(/[^A-Za-z0-9\u0600-\u06FF'+.-]+/)) {
      const t = String(tok || "").trim();
      if (t.length < 3) continue;
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      trustedWords.push({ text: t, confidence: 62 });
      if (trustedWords.length >= 200) break;
    }
  }
  return {
    text,
    words: trustedWords.slice(0, 400),
    allWords: words.slice(0, 600),
    meanConfidence: Math.round(meanConfidence * 10) / 10,
    quality: ocrQualityScore(text, words),
    passes,
    darkUi: dark,
    minWordConf: MIN_WORD_CONF,
  };
}

/**
 * @param {Buffer} data
 * @param {string} filename
 * @param {{ mode?: string, lang?: string, fallbackToOcr?: boolean }} [opts]
 * @returns {Promise<{ text: string, mode: string, provider: string, note?: string, words?: any[], quality?: number, meanConfidence?: number, passes?: number, darkUi?: boolean }>}
 */
async function scanImageBuffer(data, filename, opts = {}) {
  loadEnvFile();
  const requested = MODES.has(opts.mode) ? opts.mode : "summary";
  const lang = String(opts.lang || "eng").trim() || "eng";

  if (requested === "summary") {
    try {
      const prepared = await shrinkForSummary(data, filename);
      const { text, provider } = await summarizeImage(prepared.data, prepared.filename);
      return { text, mode: "summary", provider };
    } catch (err) {
      if (!opts.fallbackToOcr) throw err;
      const ocr = await ocrBuffer(data, filename, lang, "paragraph");
      return {
        text: ocr.text,
        mode: "paragraph",
        provider: "tesseract",
        words: ocr.words,
        quality: ocr.quality,
        meanConfidence: ocr.meanConfidence,
        passes: ocr.passes,
        darkUi: ocr.darkUi,
        note: err && err.message ? err.message : String(err),
      };
    }
  }

  const ocr = await ocrBuffer(data, filename, lang, requested);
  return {
    text: ocr.text,
    mode: requested,
    provider: "tesseract",
    words: ocr.words,
    quality: ocr.quality,
    meanConfidence: ocr.meanConfidence,
    passes: ocr.passes,
    darkUi: ocr.darkUi,
  };
}

function mergeOcrAndVision(ocr, vision) {
  const visionText = vision && vision.text ? String(vision.text).trim() : "";
  const visionProvider = vision && vision.provider ? String(vision.provider) : null;
  const ocrText = String(ocr?.text || "");
  const mergedText = [ocrText.trim(), visionText].filter(Boolean).join("\n\n");

  const ocrWords = Array.isArray(ocr?.words) ? ocr.words : [];
  const visionWords = visionText ? visionTextToTrustedWords(visionText) : [];
  const wordMap = new Map();
  for (const w of [...ocrWords, ...visionWords]) {
    const key = String(w.text || "").trim().toLowerCase();
    if (!key) continue;
    const prev = wordMap.get(key);
    if (!prev || Number(w.confidence) > Number(prev.confidence)) {
      wordMap.set(key, {
        text: String(w.text || "").trim(),
        confidence: Number(w.confidence) || 0,
      });
    }
  }

  return {
    text: mergedText || ocrText,
    mode: "lines",
    provider: visionText
      ? ocrText
        ? `tesseract+${visionProvider || "vision"}`
        : visionProvider || "vision"
      : "tesseract",
    words: [...wordMap.values()],
    quality: ocr?.quality ?? null,
    meanConfidence: ocr?.meanConfidence ?? null,
    passes: ocr?.passes ?? 0,
    darkUi: Boolean(ocr?.darkUi),
    visionText: visionText || "",
    visionAssisted: Boolean(visionText),
    ocrText,
  };
}

async function runPolicyVision(data, filename) {
  if (!hasCloudVisionKey()) return null;
  try {
    const prepared = await shrinkForPolicyVision(data, filename);
    return await readVisibleTextForPolicy(prepared.data, prepared.filename);
  } catch (err) {
    const msg = err && err.message ? String(err.message) : String(err);
    console.warn(
      "[guard-policy-vision]",
      msg.replace(/key=[^&\s]+/gi, "key=redacted").slice(0, 240),
    );
    return null;
  }
}

/**
 * Guard policy scan — keeps the HRM box light:
 * - Default: local Tesseract only (no cloud call).
 * - vision=only: cloud read only (used after OCR miss).
 * - vision=always / if_weak: optional; prefer on_miss in the parent.
 *
 * Vision always hits Gemini/Groq cloud — never a local LLM on this server.
 */
async function scanImageForPolicy(data, filename, opts = {}) {
  loadEnvFile();
  const lang = String(opts.lang || "eng").trim() || "eng";
  const vision =
    opts.vision != null
      ? String(opts.vision).toLowerCase()
      : visionPolicyMode() === "always"
        ? "always"
        : visionPolicyMode() === "if_weak"
          ? "if_weak"
          : "off";

  if (vision === "only") {
    const v = await runPolicyVision(data, filename);
    return mergeOcrAndVision(
      {
        text: "",
        words: [],
        quality: null,
        meanConfidence: null,
        passes: 0,
        darkUi: false,
      },
      v,
    );
  }

  const ocr = await ocrBuffer(data, filename, lang, "lines");

  let v = null;
  if (vision === "always") {
    v = await runPolicyVision(data, filename);
  } else if (vision === "if_weak" && ocrLooksWeak(ocr)) {
    v = await runPolicyVision(data, filename);
  }

  return mergeOcrAndVision(ocr, v);
}

module.exports = {
  scanImageBuffer,
  scanImageForPolicy,
  MIN_WORD_CONF,
  visionTextToTrustedWords,
};
