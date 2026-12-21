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

  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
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

async function visionWithOpenAI(imageBuffer, mimeType, prompt, maxTokens) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;

  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const dataUrl = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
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
    throw new Error(`OpenAI error: ${msg}`);
  }

  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("OpenAI returned empty vision text");
  return text;
}

/**
 * @returns {Promise<{ text: string, provider: string }>}
 */
async function summarizeImage(imageBuffer, filename = "image.png") {
  loadEnvFile();
  const mimeType = mimeFromName(filename);

  if (process.env.GEMINI_API_KEY) {
    const text = await visionWithGemini(imageBuffer, mimeType, SUMMARY_PROMPT, 160);
    return { text, provider: "gemini" };
  }

  if (process.env.OPENAI_API_KEY) {
    const text = await visionWithOpenAI(imageBuffer, mimeType, SUMMARY_PROMPT, 160);
    return { text, provider: "openai" };
  }

  throw new Error(
    "Readable summary needs an API key. Create a .env file with GEMINI_API_KEY=... (free from Google AI Studio) or OPENAI_API_KEY=...",
  );
}

function normalizePolicyVisionText(raw) {
  const text = String(raw || "")
    .replace(/^```[\w]*\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  if (!text || /^none\.?$/i.test(text)) return "";
  return text;
}

/**
 * Look at the screenshot (vision) and extract visible text for Guard policy.
 * Returns null when no API key / disabled / empty — callers keep OCR-only.
 * @returns {Promise<{ text: string, provider: string } | null>}
 */
async function readVisibleTextForPolicy(imageBuffer, filename = "image.jpg") {
  loadEnvFile();
  if (String(process.env.GUARD_VISION_POLICY || "1").trim() === "0") {
    return null;
  }
  const mimeType = mimeFromName(filename);

  let text = null;
  let provider = null;
  if (process.env.GEMINI_API_KEY) {
    text = await visionWithGemini(
      imageBuffer,
      mimeType,
      POLICY_READ_PROMPT,
      900,
    );
    provider = "gemini";
  } else if (process.env.OPENAI_API_KEY) {
    text = await visionWithOpenAI(
      imageBuffer,
      mimeType,
      POLICY_READ_PROMPT,
      900,
    );
    provider = "openai";
  } else {
    return null;
  }

  const cleaned = normalizePolicyVisionText(text);
  if (!cleaned) return null;
  return { text: cleaned, provider };
}

module.exports = {
  summarizeImage,
  readVisibleTextForPolicy,
  loadEnvFile,
  normalizePolicyVisionText,
};
