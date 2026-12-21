import "server-only";

import {
  getGuardKeywordWatchSettings,
  saveGuardKeywordWatchSettings,
} from "@/lib/guard-keyword-watch";

/** Persist CORE words (harami, kutta, …) into the saved Words list once at boot. */
export async function ensureGuardCoreKeywordsPersisted(): Promise<void> {
  try {
    const settings = await getGuardKeywordWatchSettings();
    // get() already merges CORE into the in-memory list; save writes them to DB
    // so Admin → Words shows the same tokens the matcher uses.
    await saveGuardKeywordWatchSettings({
      keywords: settings.keywords,
      websites: settings.websites,
      apps: settings.apps,
      uploads: settings.uploads,
      dedupMinutes: settings.dedupMinutes,
      enabled: settings.enabled,
    });
    console.log(
      `[guard-policy] Words list synced (${settings.keywords.length} tokens, CORE included).`,
    );
  } catch (e) {
    console.warn("[guard-policy] CORE keyword sync failed:", e);
  }
}
