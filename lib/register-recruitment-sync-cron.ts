import "server-only";

import { syncAllOpenJobGoogleApplications } from "./recruitment";

/**
 * Every 30 minutes, pull new Google Form CVs into HRM for all open jobs.
 * Careers / WordPress applications are already saved on submit — this covers
 * Google Form responses that need an explicit sync.
 */
export function registerRecruitmentSyncCron(): void {
  if (
    process.env.RECRUITMENT_SYNC_AUTO_ENABLED === "false" ||
    process.env.RECRUITMENT_SYNC_AUTO_ENABLED === "0"
  ) {
    console.log(
      "[recruitment-sync] Auto fetch off (RECRUITMENT_SYNC_AUTO_ENABLED=false).",
    );
    return;
  }

  const parsed = Number(
    process.env.RECRUITMENT_SYNC_AUTO_INTERVAL_MS ?? 30 * 60 * 1000,
  );
  const intervalMs =
    Number.isFinite(parsed) && parsed >= 60_000 ? parsed : 30 * 60 * 1000;

  const g = globalThis as typeof globalThis & {
    __recruitmentSyncInterval?: ReturnType<typeof setInterval>;
  };
  if (g.__recruitmentSyncInterval) return;

  const tick = () => {
    syncAllOpenJobGoogleApplications()
      .then((r) => {
        if (r.imported > 0 || r.updated > 0) {
          console.log(
            `[recruitment-sync] Fetched CVs: ${r.imported} new, ${r.updated} updated across ${r.jobs} job(s)`,
          );
        }
        if (r.errors.length) {
          console.warn(
            `[recruitment-sync] ${r.errors.length} job sync error(s):`,
            r.errors.slice(0, 3).join(" | "),
          );
        }
      })
      .catch((e) => {
        console.error("[recruitment-sync] Auto fetch failed:", e);
      });
  };

  g.__recruitmentSyncInterval = setInterval(tick, intervalMs);
  console.log(
    `[recruitment-sync] Auto CV fetch every ${Math.round(intervalMs / 60000)} min (browser independent).`,
  );

  // First run shortly after boot so new CVs appear without waiting a full interval
  setTimeout(tick, 20_000);
}
