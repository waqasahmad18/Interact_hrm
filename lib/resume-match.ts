import fs from "fs/promises";
import path from "path";

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "for",
  "on",
  "with",
  "at",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "this",
  "that",
  "it",
  "we",
  "you",
  "our",
  "your",
  "will",
  "can",
  "must",
  "have",
  "has",
  "had",
  "not",
  "but",
  "if",
  "into",
  "also",
  "etc",
  "via",
]);

export function tokenize(text: string): Set<string> {
  const tokens = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, " ")
    .split(/[\s/_.,;:|()[\]{}]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP.has(t) && !/^\d+$/.test(t));
  return new Set(tokens);
}

/** Jaccard similarity 0–100. */
export function jaccardPercent(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  if (union <= 0) return 0;
  return Math.round((100 * inter) / union);
}

export function extractResumeTitle(text: string): string {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 12)) {
    if (line.length < 4 || line.length > 120) continue;
    if (/@|http|www\.|phone|email|address|resume|curriculum/i.test(line)) continue;
    if (/^\+?\d[\d\s()-]{7,}$/.test(line)) continue;
    return line.slice(0, 160);
  }
  return lines[0]?.slice(0, 160) || "";
}

/**
 * Prefer "Current / Present address" blocks on a CV.
 * Permanent / home / domicile addresses must not drive location discard when
 * a current address is present (even if permanent is another city).
 */
export function extractCurrentAddressFromResume(text: string): string {
  const raw = String(text || "");
  if (!raw.trim()) return "";
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const currentRe =
    /current\s*(address|location|residence|city)|present\s*(address|location)|currently\s*(living|based|residing)|address\s*\(current\)/i;
  const permanentRe =
    /permanent\s*(address|residence|city)|home\s*address|domicile|address\s*\(permanent\)/i;

  const currentIdx = lines.findIndex((l) => currentRe.test(l));
  if (currentIdx >= 0) {
    const block: string[] = [];
    for (let i = currentIdx; i < Math.min(lines.length, currentIdx + 5); i += 1) {
      if (i > currentIdx && permanentRe.test(lines[i])) break;
      if (lines[i]) block.push(lines[i]);
    }
    return block.join(" ").slice(0, 400);
  }

  // No explicit current block — drop permanent sections so they never veto location.
  return raw
    .replace(/permanent\s*(address|residence|city)[\s\S]{0,220}/gi, " ")
    .replace(/home\s*address[\s\S]{0,220}/gi, " ")
    .replace(/domicile[\s\S]{0,120}/gi, " ")
    .slice(0, 500);
}

export async function extractTextFromResumeFile(
  absolutePath: string,
): Promise<string> {
  const ext = path.extname(absolutePath).toLowerCase();
  const buf = await fs.readFile(absolutePath);
  if (ext === ".docx") {
    try {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer: buf });
      return String(result.value || "").trim();
    } catch {
      return "";
    }
  }
  if (ext === ".pdf") {
    try {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: buf });
      const result = await parser.getText();
      try {
        await parser.destroy();
      } catch {
        /* ignore */
      }
      return String(result?.text || "").trim();
    } catch {
      return "";
    }
  }
  // .doc or unknown — best-effort UTF-8 strip
  try {
    return buf.toString("utf8").replace(/[^\x09\x0A\x0D\x20-\x7E]/g, " ").trim();
  } catch {
    return "";
  }
}

export function scoreResumeAgainstJob(input: {
  resumeText: string;
  jobTitle: string;
  jobDescription?: string | null;
  jobRequirements?: string | null;
  candidateTitle?: string | null;
  coverNote?: string | null;
}): {
  resume_score: number;
  title_snippet: string;
  title_score: number;
  body_score: number;
} {
  const resumeText = String(input.resumeText || "").trim();
  const fallbackBlob = [
    input.candidateTitle || "",
    input.coverNote || "",
  ]
    .join("\n")
    .trim();
  const source = resumeText || fallbackBlob;
  const titleSnippet = extractResumeTitle(source) || String(input.candidateTitle || "").trim();

  const jobTitleTokens = tokenize(input.jobTitle);
  const jobBodyTokens = tokenize(
    `${input.jobTitle}\n${input.jobDescription || ""}\n${input.jobRequirements || ""}`,
  );
  const resumeTitleTokens = tokenize(titleSnippet);
  const resumeBodyTokens = tokenize(source);

  const title_score = jaccardPercent(jobTitleTokens, resumeTitleTokens.size ? resumeTitleTokens : resumeBodyTokens);
  const body_score = jaccardPercent(jobBodyTokens, resumeBodyTokens);

  // Weight title match higher; body fills the rest.
  const resume_score = Math.min(
    100,
    Math.round(title_score * 0.45 + body_score * 0.55),
  );

  return {
    resume_score,
    title_snippet: titleSnippet.slice(0, 160),
    title_score,
    body_score,
  };
}
