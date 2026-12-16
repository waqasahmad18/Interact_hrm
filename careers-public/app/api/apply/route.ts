import { NextRequest, NextResponse } from "next/server";
import { saveApplication } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_RESUME = 5 * 1024 * 1024;
const ALLOWED = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function clean(v: FormDataEntryValue | null, max = 191): string {
  if (typeof v !== "string") return "";
  return v.replace(/<[^>]*>/g, "").trim().slice(0, max);
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const full_name = clean(form.get("full_name"), 150);
    const email = clean(form.get("email"), 191).toLowerCase();
    if (!full_name || !email || !email.includes("@")) {
      return NextResponse.json(
        { ok: false, error: "Name and valid email required" },
        { status: 400 },
      );
    }

    const file = form.get("resume");
    let resume: { buffer: Buffer; fileName: string; contentType: string } | null =
      null;
    if (file && typeof file === "object" && "arrayBuffer" in file) {
      const f = file as File;
      if (f.size > MAX_RESUME) {
        return NextResponse.json(
          { ok: false, error: "Resume max 5MB" },
          { status: 400 },
        );
      }
      const contentType = f.type || "application/octet-stream";
      if (f.size > 0) {
        if (
          !ALLOWED.has(contentType) &&
          !/\.(pdf|doc|docx)$/i.test(f.name || "")
        ) {
          return NextResponse.json(
            { ok: false, error: "Resume must be PDF/DOC/DOCX" },
            { status: 400 },
          );
        }
        resume = {
          buffer: Buffer.from(await f.arrayBuffer()),
          fileName: (f.name || "resume.pdf").slice(0, 200),
          contentType,
        };
      }
    }

    if (!resume) {
      return NextResponse.json(
        { ok: false, error: "Resume required" },
        { status: 400 },
      );
    }

    const row = await saveApplication({
      full_name,
      email,
      phone: clean(form.get("phone"), 40),
      cnic: clean(form.get("cnic"), 40),
      experience: clean(form.get("experience"), 40),
      position: clean(form.get("position"), 150),
      notice: clean(form.get("notice"), 40),
      linkedin: clean(form.get("linkedin"), 300),
      portfolio: clean(form.get("portfolio"), 300),
      resume_name: null,
      resume,
    });

    return NextResponse.json({
      ok: true,
      id: row.id,
      message: "Application received. Thank you.",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
