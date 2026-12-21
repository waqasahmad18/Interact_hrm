import "server-only";

import fs from "fs/promises";
import path from "path";
import { enqueueScreenshotPolicyScan } from "@/lib/guard-screenshot-ingest";
import { GUARD_SCREENSHOTS_ROOT } from "@/lib/guard-screenshots";

type FileEntry = { abs: string; rel: string; mtimeMs: number };

async function listRecentScreenshots(
  root: string,
  limit: number,
): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  async function walk(dir: string, relBase: string, depth: number) {
    if (depth > 5 || out.length >= limit * 3) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      const rel = relBase ? `${relBase}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(abs, rel, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      const lower = e.name.toLowerCase();
      if (!lower.endsWith(".jpg") && !lower.endsWith(".jpeg") && !lower.endsWith(".png")) {
        continue;
      }
      try {
        const st = await fs.stat(abs);
        out.push({ abs, rel: rel.replace(/\\/g, "/"), mtimeMs: st.mtimeMs });
      } catch {
        /* ignore */
      }
    }
  }
  await walk(root, "", 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, limit);
}

/**
 * After deploy/restart, re-queue the newest screenshots so a missed policy hit
 * (e.g. Harami Kutta visible on screen) still gets a ticket.
 */
export function registerGuardOcrBackfill(): void {
  if (
    process.env.GUARD_SS_OCR_BACKFILL === "0" ||
    process.env.GUARD_SS_OCR_BACKFILL === "false"
  ) {
    return;
  }
  const g = globalThis as typeof globalThis & {
    __guardOcrBackfillDone?: boolean;
  };
  if (g.__guardOcrBackfillDone) return;
  g.__guardOcrBackfillDone = true;

  const limit = Math.max(
    1,
    Math.min(20, Number(process.env.GUARD_SS_OCR_BACKFILL_N || 8) || 8),
  );

  setTimeout(() => {
    void (async () => {
      try {
        const files = await listRecentScreenshots(GUARD_SCREENSHOTS_ROOT, limit);
        if (!files.length) return;
        console.log(
          `[guard-ss-ingest] OCR backfill queueing ${files.length} recent screenshot(s)`,
        );
        for (const f of files) {
          const employeeId = f.rel.split("/")[0] || "";
          if (!employeeId) continue;
          enqueueScreenshotPolicyScan({
            absolutePath: f.abs,
            relativePath: f.rel,
            employeeId,
          });
        }
      } catch (e) {
        console.warn("[guard-ss-ingest] OCR backfill failed:", e);
      }
    })();
  }, 45_000);
}
