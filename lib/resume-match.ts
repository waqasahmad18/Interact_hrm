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

const CURRENT_ADDR_RE =
  /current\s*(address|location|residence|city)|present\s*(address|location)|currently\s*(living|based|residing)|address\s*\(current\)/i;
const PERMANENT_ADDR_RE =
  /permanent\s*(address|residence|city)|home\s*address|domicile|address\s*\(permanent\)/i;
const GENERIC_ADDR_RE =
  /^(address|location|city|based\s+in|residing\s+in)\b/i;

function blockFromLines(
  lines: string[],
  startIdx: number,
  stopRe?: RegExp,
): string {
  const block: string[] = [];
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 5); i += 1) {
    if (i > startIdx && stopRe && stopRe.test(lines[i])) break;
    if (lines[i]) block.push(lines[i]);
  }
  return block.join(" ").slice(0, 400);
}

/**
 * Location evidence from CV:
 * - Both current + permanent → use current only (permanent other city must not discard).
 * - Only one address field/block → use that single address as-is for accept/discard.
 */
export function extractLocationEvidenceFromResume(text: string): {
  hay: string;
  mode: "current" | "single" | "none";
} {
  const raw = String(text || "");
  if (!raw.trim()) return { hay: "", mode: "none" };
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const currentIdx = lines.findIndex((l) => CURRENT_ADDR_RE.test(l));
  const permanentIdx = lines.findIndex((l) => PERMANENT_ADDR_RE.test(l));
  const genericIdx = lines.findIndex((l) => GENERIC_ADDR_RE.test(l));

  if (currentIdx >= 0 && permanentIdx >= 0) {
    return {
      hay: blockFromLines(lines, currentIdx, PERMANENT_ADDR_RE).toLowerCase(),
      mode: "current",
    };
  }
  if (currentIdx >= 0) {
    return {
      hay: blockFromLines(lines, currentIdx).toLowerCase(),
      mode: "single",
    };
  }
  if (permanentIdx >= 0) {
    return {
      hay: blockFromLines(lines, permanentIdx).toLowerCase(),
      mode: "single",
    };
  }
  if (genericIdx >= 0) {
    return {
      hay: blockFromLines(lines, genericIdx).toLowerCase(),
      mode: "single",
    };
  }

  // No labeled address — use header/contact lines (cities often sit near name/phone).
  const header = lines.slice(0, 10).join(" ").toLowerCase();
  return { hay: header.slice(0, 500), mode: header.trim() ? "single" : "none" };
}

/** @deprecated Prefer extractLocationEvidenceFromResume */
export function extractCurrentAddressFromResume(text: string): string {
  return extractLocationEvidenceFromResume(text).hay;
}

/** Share of required tokens found in hay (better for long JDs than Jaccard). */
export function coveragePercent(needles: Set<string>, hay: Set<string>): number {
  if (!needles.size) return 0;
  let hit = 0;
  for (const t of needles) if (hay.has(t)) hit += 1;
  return Math.round((100 * hit) / needles.size);
}

/** Important JD tokens: title always + denser requirement/skill words. */
export function importantJobTokens(input: {
  jobTitle: string;
  jobDescription?: string | null;
  jobRequirements?: string | null;
}): Set<string> {
  const title = tokenize(input.jobTitle);
  const body = tokenize(
    `${input.jobRequirements || ""}\n${input.jobDescription || ""}`,
  );
  const out = new Set<string>(title);
  for (const t of body) {
    if (t.length >= 3) out.add(t);
  }
  return out;
}

const SECTION_STOP_RE =
  /^(work\s+experience|experience|education|projects?|technical\s+skills?|core\s+competenc(?:y|ies)|skills?|technologies|tech\s+stack|certifications?|languages?|contact(\s+info(rmation)?)?|employment|achievements?|awards?)\b/i;

const ABOUT_HEADER_RE =
  /^(about(\s+me)?|profile(\s+summary)?|professional\s+summary|career\s+summary|summary|objective|career\s+objective|personal\s+statement|overview)\b/i;

const SKILLS_HEADER_RE =
  /^(skills?|technical\s+skills?|core\s+competenc(?:y|ies)|technologies|tech\s+stack|key\s+skills?|technical\s+proficienc(?:y|ies))\b/i;

function isSectionHeaderLine(line: string): boolean {
  const t = String(line || "").trim();
  if (!t || t.length > 80) return false;
  return (
    ABOUT_HEADER_RE.test(t) ||
    SKILLS_HEADER_RE.test(t) ||
    SECTION_STOP_RE.test(t)
  );
}

function sectionFromResume(
  text: string,
  headers: RegExp,
  maxChars: number,
): string {
  const raw = String(text || "").replace(/\r/g, "\n");
  if (!raw.trim()) return "";
  const lines = raw.split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => headers.test(l));
  if (start < 0) return "";

  const out: string[] = [];
  // Same-line body after header: "PROFILE SUMMARY  Full Stack…"
  const sameLine = lines[start].replace(headers, "").replace(/^[:\-–—\s]+/, "").trim();
  if (sameLine && sameLine.length >= 20) out.push(sameLine);

  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) {
      if (out.length) break;
      continue;
    }
    if (isSectionHeaderLine(line) && !headers.test(line)) break;
    out.push(line);
    if (out.join(" ").length >= maxChars) break;
  }
  return out.join(" ").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

function fallbackAboutParagraph(text: string): string {
  const lines = String(text || "")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 25)) {
    if (isSectionHeaderLine(line)) continue;
    if (/@|http|www\.|^\+?\d[\d\s()-]{7,}$/i.test(line)) continue;
    if (line.length < 60) continue;
    // Prefer sentences that look like a profile blurb.
    if (
      /years?|experience|developer|engineer|proficient|speciali[sz]e|building|applications/i.test(
        line,
      )
    ) {
      return line.slice(0, 420);
    }
  }
  return "";
}

function fallbackSkillsFromCategories(text: string): string {
  const lines = String(text || "")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const cats = lines.filter((l) =>
    /^(frontend|backend|databases?|e-?commerce|cms|tools?|devops|mobile|cloud|frameworks?|libraries)\s*[:|-]/i.test(
      l,
    ),
  );
  if (cats.length) return cats.slice(0, 6).join(" · ").slice(0, 360);
  const dense = lines.filter(
    (l) => (l.match(/[,|/•]/g) || []).length >= 2 && l.length <= 220,
  );
  return dense.slice(0, 3).join(" · ").slice(0, 360);
}

/** Pull About / Profile Summary and Skills blocks from CV text for inbox overview. */
export function extractAboutAndSkills(resumeText: string): {
  about: string;
  skills: string;
} {
  const text = String(resumeText || "");
  let about = sectionFromResume(text, ABOUT_HEADER_RE, 420);
  if (!about) about = fallbackAboutParagraph(text);

  let skills = sectionFromResume(text, SKILLS_HEADER_RE, 360);
  if (!skills) skills = fallbackSkillsFromCategories(text);

  return { about, skills };
}

export function buildMatchHighlight(input: {
  matchStatus: "best_match" | "discarded";
  resumeScore: number;
  threshold: number;
  locationHit: boolean;
  titleSnippet?: string | null;
  skills?: string | null;
  jobTitle?: string | null;
}): string {
  const bits: string[] = [];
  if (input.matchStatus === "best_match") {
    bits.push("Selected as Best match");
  } else {
    bits.push("Rejected overview");
  }
  bits.push(`Resume similarity ${input.resumeScore}% (need ≥${input.threshold}%)`);
  bits.push(
    input.locationHit
      ? "Location OK"
      : "Location did not match job keywords",
  );
  if (input.titleSnippet) bits.push(`CV title: ${input.titleSnippet}`);
  if (input.skills) bits.push(`Skills seen: ${input.skills.slice(0, 180)}`);
  else if (input.resumeScore <= 0) {
    bits.push(
      "CV text could not be read or no overlapping skills with the job title/JD",
    );
  }
  if (input.jobTitle && input.resumeScore > 0 && input.resumeScore < input.threshold) {
    bits.push(`Below threshold vs “${input.jobTitle}”`);
  }
  return bits.join(" · ").slice(0, 600);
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
  const resumeText = String(input.resumeText || "")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  const fallbackBlob = [input.candidateTitle || "", input.coverNote || ""]
    .join("\n")
    .trim();
  const source = resumeText || fallbackBlob;
  const titleSnippet =
    extractResumeTitle(source) || String(input.candidateTitle || "").trim();

  const jobTitleTokens = tokenize(input.jobTitle);
  const jobImportant = importantJobTokens(input);
  const resumeTitleTokens = tokenize(titleSnippet);
  const resumeBodyTokens = tokenize(source);
  const resumeAll = new Set<string>([...resumeTitleTokens, ...resumeBodyTokens]);

  // Title: coverage of job-title words in CV title/body (accurate phrase read).
  const title_score = coveragePercent(
    jobTitleTokens,
    resumeTitleTokens.size ? resumeTitleTokens : resumeAll,
  );
  // Body: % of important JD/requirement tokens actually present in the CV.
  const bodyCoverage = coveragePercent(jobImportant, resumeAll);
  const bodyJaccard = jaccardPercent(jobImportant, resumeAll);
  const body_score = Math.round(bodyCoverage * 0.7 + bodyJaccard * 0.3);

  // Exact/near job-title phrase in CV gets a small accuracy boost.
  const titlePhrase = String(input.jobTitle || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const sourceLower = source.toLowerCase();
  let phraseBoost = 0;
  if (titlePhrase.length >= 4 && sourceLower.includes(titlePhrase)) {
    phraseBoost = 12;
  } else if (title_score >= 80) {
    phraseBoost = 6;
  }

  const resume_score = Math.min(
    100,
    Math.round(title_score * 0.4 + body_score * 0.6 + phraseBoost),
  );

  return {
    resume_score,
    title_snippet: titleSnippet.slice(0, 160),
    title_score,
    body_score,
  };
}
