export function inboxKey(): string {
  return String(process.env.CAREERS_INBOX_KEY || "").trim();
}

export function requireInboxKey(req: Request): Response | null {
  const expected = inboxKey();
  if (!expected || expected.length < 16) {
    return Response.json(
      { ok: false, error: "CAREERS_INBOX_KEY not configured" },
      { status: 503 },
    );
  }
  const header =
    req.headers.get("x-ig-hrm-key") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    "";
  if (!header || header !== expected) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
