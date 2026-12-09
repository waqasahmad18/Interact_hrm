import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import { v4 as uuidv4 } from "uuid";
import {
  createApplication,
  getJobBySlug,
  scoreApplicationMatch,
} from "@/lib/recruitment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_RESUME_BYTES = 8 * 1024 * 1024;
const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads", "recruitment");

export async function GET(req: NextRequest) {
  try {
    const slug = String(req.nextUrl.searchParams.get("slug") || "").trim();
    if (!slug) {
      return NextResponse.json(
        { success: false, error: "slug required" },
        { status: 400 },
      );
    }
    const job = await getJobBySlug(slug);
    if (!job || job.status !== "open") {
      return NextResponse.json(
        { success: false, error: "Job not found or closed" },
        { status: 404 },
      );
    }
    return NextResponse.json({
      success: true,
      job: {
        id: job.id,
        slug: job.slug,
        title: job.title,
        company: job.company,
        department: job.department,
        location: job.location,
        employment_type: job.employment_type,
        min_experience_years: job.min_experience_years,
        description: job.description,
        requirements: job.requirements,
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Failed to load job";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const slug = String(form.get("slug") || "").trim();
    const fullName = String(form.get("full_name") || "").trim();
    const email = String(form.get("email") || "").trim();
    const phone = String(form.get("phone") || "").trim();
    const city = String(form.get("city") || "").trim();
    const locationText = String(form.get("location_text") || city || "").trim();
    const currentTitle = String(form.get("current_title") || "").trim();
    const coverNote = String(form.get("cover_note") || "").trim();
    const expRaw = String(form.get("experience_years") || "").trim();
    const experienceYears = expRaw === "" ? null : Number(expRaw);

    if (!slug || !fullName || !email) {
      return NextResponse.json(
        { success: false, error: "Name, email, and job are required" },
        { status: 400 },
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, error: "Valid email required" },
        { status: 400 },
      );
    }
    if (!locationText) {
      return NextResponse.json(
        { success: false, error: "City / location is required for matching" },
        { status: 400 },
      );
    }

    const job = await getJobBySlug(slug);
    if (!job || job.status !== "open") {
      return NextResponse.json(
        { success: false, error: "Job not found or closed" },
        { status: 404 },
      );
    }

    let resume_file_name: string | null = null;
    let resume_path: string | null = null;
    let resume_size: number | null = null;
    const resume = form.get("resume");
    if (resume && resume instanceof File && resume.size > 0) {
      if (resume.size > MAX_RESUME_BYTES) {
        return NextResponse.json(
          { success: false, error: "Resume must be 8MB or smaller" },
          { status: 400 },
        );
      }
      const ext = path.extname(resume.name || "").toLowerCase() || ".pdf";
      if (![".pdf", ".doc", ".docx"].includes(ext)) {
        return NextResponse.json(
          { success: false, error: "Resume must be PDF, DOC, or DOCX" },
          { status: 400 },
        );
      }
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      const uniqueName = `${uuidv4()}${ext}`;
      const filePath = path.join(UPLOAD_DIR, uniqueName);
      const buf = Buffer.from(await resume.arrayBuffer());
      await fs.writeFile(filePath, buf);
      resume_file_name = resume.name || uniqueName;
      resume_path = `/uploads/recruitment/${uniqueName}`;
      resume_size = resume.size;
    } else {
      return NextResponse.json(
        { success: false, error: "Resume PDF is required" },
        { status: 400 },
      );
    }

    const match = scoreApplicationMatch({
      locationText,
      city,
      experienceYears:
        experienceYears != null && Number.isFinite(experienceYears)
          ? experienceYears
          : null,
      jobLocation: job.location,
      locationKeywords: job.location_keywords,
      minExperienceYears: Number(job.min_experience_years) || 0,
    });

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      null;

    const id = await createApplication({
      job_id: job.id,
      full_name: fullName,
      email,
      phone: phone || null,
      city: city || null,
      location_text: locationText,
      experience_years:
        experienceYears != null && Number.isFinite(experienceYears)
          ? experienceYears
          : null,
      current_title: currentTitle || null,
      cover_note: coverNote || null,
      resume_file_name,
      resume_path,
      resume_size,
      match_status: match.match_status,
      match_score: match.match_score,
      match_notes: match.match_notes,
      source: "public_apply",
      ip_address: ip,
    });

    return NextResponse.json({
      success: true,
      id,
      match_status: match.match_status,
      message:
        match.match_status === "best_match"
          ? "Application received. Our team will review matching profiles."
          : "Application received. Thank you for applying.",
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Application failed";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
