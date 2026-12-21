/**
 * Readable screenshot summary using a vision model (Gemini or OpenAI).
 * Plain OCR cannot write clean paragraphs from busy IDE screenshots —
 * this sends the image to a vision API and asks for simple English.
 *
 * Policy path also uses vision to *read* on-screen text (not OCR-only).
 */

const fs = require("fs");
const path = require("path");

const SUMMARY_PROMPT = `What is on this screenshot? Reply in 2 or 3 short sentences of plain English. Skip menus, icons, and window chrome. Do not invent details.`;

/** Verbatim on-screen text for Guard policy — look at the image, do not invent. */
const POLICY_READ_PROMPT = `You are reading a desktop screenshot for workplace policy. Look at the image carefully and transcribe EVERY clearly readable word from editors, chats, browsers, documents, search bars, and typed text — exactly as shown on screen.

Rules:
- Output plain text only (no markdown, no commentary).
- Prefer one visible line per output line.
- Copy spelling exactly (including slang / abusive words if visible).
- Do NOT invent, guess, autocomplete, or add words that are not clearly visible.
- Skip tiny icons and unreadable chrome. If nothing is readable, reply with exactly: NONE`;

function loadEnvFromPath(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const key = m[1];
    let val = m[2];
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function loadEnvFile() {
  const root = path.join(__dirname, "..");
  const appRoot = path.join(root, "..");
  loadEnvFromPath(path.join(root, ".env"));
  loadEnvFromPath(path.join(appRoot, ".env.local"));
  loadEnvFromPath(path.join(appRoot, ".env"));
}

async function geminiGenerate(url, imagePart, generationConfig, prompt) {
  const promptText = prompt || SUMMARY_PROMPT;
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(28000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: promptText }, imagePart] }],
        generationConfig,
      }),
    });
  } catch (err) {
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new Error("Scan timed out before a summary came back. Try again.");
    }
    throw err;
  }

  const json = await res.json();
  if (!res.ok) {
    const msg = json.error?.message || "Gemini request failed";
    throw new Error(`Gemini error: ${String(msg).slice(0, 240)}`);
  }
  return json;
}

function mimeFromName(filename) {
  const ext = path.extname(filename || "").toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

function geminiTextFromResponse(json) {
  return (
    json.candidates?.[0]?.content?.parts
      ?.filter((p) => p && !p.thought)
      ?.map((p) => p.text || "")
      .join("\n")
      .trim() || ""
  );
}

async function visionWithGemini(imageBuffer, mimeType, prompt, maxTokens) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;

  // Free AI Studio — keep default on a current flash model (2.0 was retired).
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;

  const imagePart = {
    inline_data: {
      mime_type: mimeType,
      data: imageBuffer.toString("base64"),
    },
  };
  const fastConfig = {
    temperature: 0.1,
    maxOutputTokens: maxTokens,
    mediaResolution: "MEDIA_RESOLUTION_LOW",
    thinkingConfig: { thinkingBudget: 0 },
  };

  let json;
  try {
    json = await geminiGenerate(url, imagePart, fastConfig, prompt);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/thinking|mediaResolution|thinkingBudget|Unknown name/i.test(msg)) throw err;
    json = await geminiGenerate(
      url,
      imagePart,
      { temperature: 0.1, maxOutputTokens: maxTokens },
      prompt,
    );
  }

  const text = geminiTextFromResponse(json);
  if (!text) throw new Error("Gemini returned empty vision text");
  return text;
}

async function visionWithOpenAICompat(
  imageBuffer,
  mimeType,
  prompt,
  maxTokens,
  opts,
) {
  const { apiKey, model, baseUrl, label } = opts;
  if (!apiKey) return null;

  const dataUrl = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(28000),
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      temperature: 0.1,
      max_tokens: maxTokens,
    }),
  });

  const json = await res.json();
  if (!res.ok) {
    const msg = json.error?.message || JSON.stringify(json);
    throw new Error(`${label} error: ${msg}`);
  }

  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`${label} returned empty vision text`);
  return text;
}

async function visionWithOpenAI(imageBuffer, mimeType, prompt, maxTokens) {
  return visionWithOpenAICompat(imageBuffer, mimeType, prompt, maxTokens, {
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    baseUrl: "https://api.openai.com/v1",
    label: "OpenAI",
  });
}

/** Free tier: https://console.groq.com — vision without loading the HRM server. */
async function visionWithGroq(imageBuffer, mimeType, prompt, maxTokens) {
  return visionWithOpenAICompat(imageBuffer, mimeType, prompt, maxTokens, {
    apiKey: process.env.GROQ_API_KEY,
    model: process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b",
    baseUrl: "https://api.groq.com/openai/v1",
    label: "Groq",
  });
}

function hasCloudVisionKey() {
  return Boolean(
    process.env.GEMINI_API_KEY ||
      process.env.GROQ_API_KEY ||
      process.env.OPENAI_API_KEY,
  );
}

/**
 * Free-first provider order (cloud only — never a local LLM on the HRM box):
 * 1) Gemini AI Studio free key
 * 2) Groq free vision
 * 3) OpenAI (paid) last resort
 */
async function visionWithPreferredProvider(imageBuffer, mimeType, prompt, maxTokens) {
  if (process.env.GEMINI_API_KEY) {
    const text = await visionWithGemini(imageBuffer, mimeType, prompt, maxTokens);
    return { text, provider: "gemini" };
  }
  if (process.env.GROQ_API_KEY) {
    const text = await visionWithGroq(imageBuffer, mimeType, prompt, maxTokens);
    return { text, provider: "groq" };
  }
  if (process.env.OPENAI_API_KEY) {
    const text = await visionWithOpenAI(imageBuffer, mimeType, prompt, maxTokens);
    return { text, provider: "openai" };
  }
  return null;
}

/**
 * @returns {Promise<{ text: string, provider: string }>}
 */
async function summarizeImage(imageBuffer, filename = "image.png") {
  loadEnvFile();
  const mimeType = mimeFromName(filename);
  const result = await visionWithPreferredProvider(
    imageBuffer,
    mimeType,
    SUMMARY_PROMPT,
    160,
  );
  if (!result) {
    throw new Error(
      "Readable summary needs a free key: GEMINI_API_KEY (aistudio.google.com/apikey) or GROQ_API_KEY (console.groq.com). OPENAI_API_KEY also works but is paid.",
    );
  }
  return result;
}

function normalizePolicyVisionText(raw) {
  const text = String(raw || "")
    .replace(/^```[\w]*\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  if (!text || /^none\.?$/i.test(text)) return "";
  return text;
}

/** GUARD_VISION_POLICY: off | 0 | on_miss (default) | always | if_weak */
function visionPolicyMode() {
  const raw = String(process.env.GUARD_VISION_POLICY || "on_miss")
    .trim()
    .toLowerCase();
  if (raw === "0" || raw === "off" || raw === "false" || raw === "never") {
    return "off";
  }
  if (raw === "always" || raw === "1" || raw === "on" || raw === "true") {
    return "always";
  }
  if (raw === "if_weak" || raw === "weak") return "if_weak";
  return "on_miss";
}

/**
 * Look at the screenshot (vision) and extract visible text for Guard policy.
 * Cloud APIs only — keeps HRM RAM free. Returns null when disabled / no key.
 * @returns {Promise<{ text: string, provider: string } | null>}
 */
async function readVisibleTextForPolicy(imageBuffer, filename = "image.jpg") {
  loadEnvFile();
  if (visionPolicyMode() === "off") return null;
  if (!hasCloudVisionKey()) return null;

  const mimeType = mimeFromName(filename);
  // Keep output short — free-tier token budget + faster responses.
  const result = await visionWithPreferredProvider(
    imageBuffer,
    mimeType,
    POLICY_READ_PROMPT,
    450,
  );
  if (!result) return null;

  const cleaned = normalizePolicyVisionText(result.text);
  if (!cleaned) return null;
  return { text: cleaned, provider: result.provider };
}

module.exports = {
  summarizeImage,
  readVisibleTextForPolicy,
  loadEnvFile,
  normalizePolicyVisionText,
  hasCloudVisionKey,
  visionPolicyMode,
};
