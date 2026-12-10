/** WordPress / third-party iframe: keep ?embed=1 on all careers links. */

export function isCareersEmbed(
  searchParams: { get: (k: string) => string | null } | null | undefined,
): boolean {
  if (!searchParams) return false;
  return String(searchParams.get("embed") || "").trim() === "1";
}

export function careersPath(path: string, embed: boolean): string {
  const base = path.startsWith("/") ? path : `/${path}`;
  if (!embed) return base;
  return base.includes("?") ? `${base}&embed=1` : `${base}?embed=1`;
}
