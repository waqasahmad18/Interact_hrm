/**
 * One screenshot scan in its own process.
 * A crash here must not take down the HRM server.
 *
 * Policy path: dual Tesseract OCR + vision screenshot read (when API key set).
 *
 *   node run-scan.js /absolute/path/to/image.jpg
 * Prints one JSON object to stdout (text + trusted words + quality + vision).
 */

const fs = require("fs");
const path = require("path");
const { scanImageForPolicy } = require("./lib/scanImage");

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("image path required");
  const buf = fs.readFileSync(file);
  const scanned = await scanImageForPolicy(buf, path.basename(file), {
    lang: "eng",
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
