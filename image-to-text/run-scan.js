/**
 * One screenshot scan in its own process.
 * A crash here must not take down the HRM server.
 *
 * Default: local Tesseract only (light on RAM).
 * Optional vision (cloud Gemini/Groq — not a local LLM):
 *   node run-scan.js /abs/image.jpg off
 *   node run-scan.js /abs/image.jpg only      # vision only (after OCR miss)
 *   node run-scan.js /abs/image.jpg if_weak
 *   node run-scan.js /abs/image.jpg always
 */

const fs = require("fs");
const path = require("path");
const { scanImageForPolicy } = require("./lib/scanImage");

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("image path required");
  const visionArg = String(process.argv[3] || process.env.GUARD_SCAN_VISION || "off")
    .trim()
    .toLowerCase();
  const vision =
    visionArg === "only" ||
    visionArg === "always" ||
    visionArg === "if_weak" ||
    visionArg === "off"
      ? visionArg
      : "off";

  const buf = fs.readFileSync(file);
  const scanned = await scanImageForPolicy(buf, path.basename(file), {
    lang: "eng",
    vision,
  });
  process.stdout.write(
    JSON.stringify({
      ok: true,
      text: scanned.text || "",
      ocrText: scanned.ocrText || "",
      visionText: scanned.visionText || "",
      visionAssisted: Boolean(scanned.visionAssisted),
      mode: scanned.mode || "lines",
      provider: scanned.provider || "tesseract",
      words: scanned.words || [],
      quality: scanned.quality ?? null,
      meanConfidence: scanned.meanConfidence ?? null,
      passes: scanned.passes ?? 1,
      darkUi: Boolean(scanned.darkUi),
    }),
  );
}

main().catch((err) => {
  const msg = String((err && err.message) || err || "Scan failed")
    .replace(/key=[^&\s]+/gi, "key=redacted")
    .slice(0, 300);
  process.stdout.write(JSON.stringify({ ok: false, error: msg }));
});
