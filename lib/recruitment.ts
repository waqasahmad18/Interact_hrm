import crypto from "crypto";
import { pool, query } from "@/lib/db";
import { getEmployeeAccessPayload } from "@/lib/access-control/store";
import { permissionSetHas } from "@/lib/access-control/permission-scope";

export const RECRUITMENT_VIEW_PERM = "people.recruitment.view";
export const RECRUITMENT_MANAGE_PERM = "people.recruitment.manage";

export type JobOpening = {
  id: number;
  slug: string;
  title: string;
  department: string | null;
  company: string;
  location: string;
  location_keywords: string | null;
  employment_type: string;
  min_experience_years: number;
  description: string | null;
  requirements: string | null;
  status: string;
  apply_token: string;
  google_form_id?: string | null;
  google_form_url?: string | null;
  google_form_edit_url?: string | null;
  google_last_sync_at?: string | null;
  applications_total?: number;
  applications_best?: number;
  applications_discarded?: number;
};

export type JobApplication = {
  id: number;
  job_id: number;
  full_name: string;
  email: string;
  phone: string | null;
  city: string | null;
  location_text: string | null;
  experience_years: number | null;
  current_title: string | null;
  cover_note: string | null;
  resume_file_name: string | null;
  resume_path: string | null;
  resume_size: number | null;
  resume_url?: string | null;
  external_response_id?: string | null;
  match_status: string;
  match_score: number;
  match_notes: string | null;
  source: string;
  created_at?: string;
  job_title?: string;
  job_slug?: string;
  job_location?: string;
};

export async function viewerRecruitmentAccess(
  viewerId: string,
  opts?: { isAdminPortal?: boolean },
): Promise<{
  ok: boolean;
  canView: boolean;
  canManage: boolean;
  error?: string;
}> {
  if (opts?.isAdminPortal) {
    return { ok: true, canView: true, canManage: true };
  }
  if (!viewerId || !/^\d+$/.test(viewerId)) {
    return {
      ok: false,
      canView: false,
      canManage: false,
      error: "viewerId required",
    };
  }
  try {
    const access = await getEmployeeAccessPayload(viewerId);
    const perms = new Set(access.permissions || []);
    const canManage = permissionSetHas(perms, RECRUITMENT_MANAGE_PERM);
    const canView =
      canManage || permissionSetHas(perms, RECRUITMENT_VIEW_PERM);
    if (!canView) {
      return {
        ok: false,
        canView: false,
        canManage: false,
        error: "Recruitment permission required",
      };
    }
    return { ok: true, canView: true, canManage };
  } catch {
    return {
      ok: false,
      canView: false,
      canManage: false,
      error: "Access check failed",
    };
  }
}

function newToken() {
  return crypto.randomBytes(16).toString("hex");
}

export function scoreApplicationMatch(input: {
  locationText: string;
  city: string;
  experienceYears: number | null;
  jobLocation: string;
  locationKeywords: string | null;
  minExperienceYears: number;
}): { match_status: "best_match" | "discarded"; match_score: number; match_notes: string } {
  const hay = `${input.locationText} ${input.city}`.toLowerCase();
  const keywords = String(input.locationKeywords || input.jobLocation || "")
    .split(/[,|;/]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const locationHit = keywords.some((k) => k.length >= 3 && hay.includes(k));
  const expOk =
    input.experienceYears == null
      ? false
      : Number(input.experienceYears) >= Number(input.minExperienceYears || 0);

  let score = 0;
  const notes: string[] = [];
  if (locationHit) {
    score += 70;
    notes.push("Location matched");
  } else {
    notes.push("Location did not match job requirement");
  }
  if (expOk) {
    score += 30;
    notes.push(`Experience OK (≥ ${input.minExperienceYears} yrs)`);
  } else if (input.experienceYears != null) {
    notes.push(
      `Experience below requirement (${input.experienceYears} < ${input.minExperienceYears})`,
    );
  } else {
    notes.push("Experience not provided");
  }

  // Primary rule from product discussion: location drives Best vs Discarded.
  const match_status = locationHit ? "best_match" : "discarded";
  return { match_status, match_score: score, match_notes: notes.join("; ") };
}

export async function listJobOpenings(opts?: {
  status?: string;
}): Promise<JobOpening[]> {
  const params: unknown[] = [];
  let where = "WHERE 1=1";
  if (opts?.status) {
    where += " AND j.status = ?";
    params.push(opts.status);
  }
  const [rows] = (await query(
    `SELECT j.*,
      (SELECT COUNT(*) FROM job_applications a WHERE a.job_id = j.id) AS applications_total,
      (SELECT COUNT(*) FROM job_applications a WHERE a.job_id = j.id AND a.match_status = 'best_match') AS applications_best,
      (SELECT COUNT(*) FROM job_applications a WHERE a.job_id = j.id AND a.match_status = 'discarded') AS applications_discarded
     FROM job_openings j
     ${where}
     ORDER BY j.created_at DESC, j.id DESC`,
    params,
  )) as any;
  return Array.isArray(rows) ? (rows as JobOpening[]) : [];
}

export async function getJobBySlug(slug: string): Promise<JobOpening | null> {
  const [rows] = (await query(
    `SELECT * FROM job_openings WHERE slug = ? LIMIT 1`,
    [slug],
  )) as any;
  return Array.isArray(rows) && rows[0] ? (rows[0] as JobOpening) : null;
}

export async function getJobById(id: number): Promise<JobOpening | null> {
  const [rows] = (await query(
    `SELECT * FROM job_openings WHERE id = ? LIMIT 1`,
    [id],
  )) as any;
  return Array.isArray(rows) && rows[0] ? (rows[0] as JobOpening) : null;
}

export async function listApplications(opts?: {
  jobId?: number;
  matchStatus?: string;
  q?: string;
  limit?: number;
}): Promise<JobApplication[]> {
  const params: unknown[] = [];
  let where = "WHERE 1=1";
  if (opts?.jobId) {
    where += " AND a.job_id = ?";
    params.push(opts.jobId);
  }
  if (opts?.matchStatus) {
    where += " AND a.match_status = ?";
    params.push(opts.matchStatus);
  }
  if (opts?.q?.trim()) {
    where +=
      " AND (a.full_name LIKE ? OR a.email LIKE ? OR a.phone LIKE ? OR a.city LIKE ? OR a.location_text LIKE ?)";
    const like = `%${opts.q.trim()}%`;
    params.push(like, like, like, like, like);
  }
  const limit = Math.min(Math.max(Number(opts?.limit) || 100, 1), 300);
  params.push(limit);
  const [rows] = (await query(
    `SELECT a.*, j.title AS job_title, j.slug AS job_slug, j.location AS job_location
     FROM job_applications a
     JOIN job_openings j ON j.id = a.job_id
     ${where}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ?`,
    params,
  )) as any;
  return Array.isArray(rows) ? (rows as JobApplication[]) : [];
}

export async function createJobOpening(input: {
  slug: string;
  title: string;
  department?: string | null;
  company?: string;
  location: string;
  location_keywords?: string | null;
  employment_type?: string;
  min_experience_years?: number;
  description?: string | null;
  requirements?: string | null;
  status?: string;
  created_by_employee_id?: number | null;
}): Promise<number> {
  const token = newToken();
  const [result] = (await pool.execute(
    `INSERT INTO job_openings
      (slug, title, department, company, location, location_keywords, employment_type,
       min_experience_years, description, requirements, status, apply_token, created_by_employee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.slug,
      input.title,
      input.department || null,
      input.company || "Interact Global",
      input.location,
      input.location_keywords || null,
      input.employment_type || "Full-time",
      Number(input.min_experience_years) || 0,
      input.description || null,
      input.requirements || null,
      input.status || "open",
      token,
      input.created_by_employee_id ?? null,
    ],
  )) as any;
  return Number(result?.insertId) || 0;
}

export async function createApplication(input: {
  job_id: number;
  full_name: string;
  email: string;
  phone?: string | null;
  city?: string | null;
  location_text?: string | null;
  experience_years?: number | null;
  current_title?: string | null;
  cover_note?: string | null;
  resume_file_name?: string | null;
  resume_path?: string | null;
  resume_size?: number | null;
  resume_url?: string | null;
  external_response_id?: string | null;
  match_status: string;
  match_score: number;
  match_notes?: string | null;
  source?: string;
  ip_address?: string | null;
}): Promise<number> {
  const [result] = (await pool.execute(
    `INSERT INTO job_applications
      (job_id, full_name, email, phone, city, location_text, experience_years, current_title,
       cover_note, resume_file_name, resume_path, resume_size, resume_url, external_response_id,
       match_status, match_score, match_notes, source, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.job_id,
      input.full_name,
      input.email,
      input.phone || null,
      input.city || null,
      input.location_text || null,
      input.experience_years ?? null,
      input.current_title || null,
      input.cover_note || null,
      input.resume_file_name || null,
      input.resume_path || null,
      input.resume_size ?? null,
      input.resume_url || null,
      input.external_response_id || null,
      input.match_status,
      input.match_score,
      input.match_notes || null,
      input.source || "public_apply",
      input.ip_address || null,
    ],
  )) as any;
  return Number(result?.insertId) || 0;
}

export async function attachGoogleFormToJob(
  jobId: number,
  input: { formId: string; formUrl: string; editUrl: string },
): Promise<void> {
  await pool.execute(
    `UPDATE job_openings
     SET google_form_id = ?, google_form_url = ?, google_form_edit_url = ?
     WHERE id = ?`,
    [input.formId, input.formUrl, input.editUrl, jobId],
  );
}

export async function markJobGoogleSynced(jobId: number): Promise<void> {
  await pool.execute(
    `UPDATE job_openings SET google_last_sync_at = NOW() WHERE id = ?`,
    [jobId],
  );
}

export async function applicationExistsByExternal(
  jobId: number,
  externalResponseId: string,
): Promise<boolean> {
  const [rows] = (await query(
    `SELECT id FROM job_applications
     WHERE job_id = ? AND external_response_id = ?
     LIMIT 1`,
    [jobId, externalResponseId],
  )) as any;
  return Array.isArray(rows) && rows.length > 0;
}

/** Create Google Form for job if missing; returns updated job. */
export async function ensureGoogleFormForJob(
  job: JobOpening,
): Promise<{ job: JobOpening; created: boolean; error?: string }> {
  if (job.google_form_id && job.google_form_url) {
    return { job, created: false };
  }
  try {
    const { createGoogleFormForJob } = await import(
      "@/lib/google-recruitment-forms"
    );
    const created = await createGoogleFormForJob(job);
    await attachGoogleFormToJob(job.id, {
      formId: created.formId,
      formUrl: created.formUrl,
      editUrl: created.editUrl,
    });
    const refreshed = await getJobById(job.id);
    return { job: refreshed || job, created: true };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Google Form create failed";
    return { job, created: false, error: msg };
  }
}

/** Pull Google Form responses into job_applications (Best/Discarded). */
export async function syncGoogleFormApplications(
  job: JobOpening,
): Promise<{ imported: number; skipped: number; error?: string }> {
  if (!job.google_form_id) {
    return { imported: 0, skipped: 0, error: "No Google Form linked to this job" };
  }
  try {
    const { listGoogleFormResponses } = await import(
      "@/lib/google-recruitment-forms"
    );
    const rows = await listGoogleFormResponses(job.google_form_id);
    let imported = 0;
    let skipped = 0;
    for (const r of rows) {
      if (await applicationExistsByExternal(job.id, r.external_response_id)) {
        skipped += 1;
        continue;
      }
      const match = scoreApplicationMatch({
        locationText: r.location_text,
        city: r.city,
        experienceYears: r.experience_years,
        jobLocation: job.location,
        locationKeywords: job.location_keywords,
        minExperienceYears: Number(job.min_experience_years) || 0,
      });
      await createApplication({
        job_id: job.id,
        full_name: r.full_name,
        email: r.email,
        phone: r.phone || null,
        city: r.city || null,
        location_text: r.location_text || null,
        experience_years: r.experience_years,
        current_title: r.current_title || null,
        cover_note: r.cover_note || null,
        resume_url: r.resume_url || null,
        resume_file_name: r.resume_url ? "Resume link" : null,
        resume_path: r.resume_url || null,
        external_response_id: r.external_response_id,
        match_status: match.match_status,
        match_score: match.match_score,
        match_notes: match.match_notes,
        source: "google_form",
      });
      imported += 1;
    }
    await markJobGoogleSynced(job.id);
    return { imported, skipped };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Google sync failed";
    return { imported: 0, skipped: 0, error: msg };
  }
}

export async function updateApplicationMatchStatus(
  id: number,
  match_status: string,
): Promise<boolean> {
  const [result] = (await pool.execute(
    `UPDATE job_applications SET match_status = ? WHERE id = ?`,
    [match_status, id],
  )) as any;
  return Number(result?.affectedRows || 0) > 0;
}

export async function getApplicationById(
  id: number,
): Promise<JobApplication | null> {
  const [rows] = (await query(
    `SELECT a.*, j.title AS job_title, j.slug AS job_slug, j.location AS job_location
     FROM job_applications a
     JOIN job_openings j ON j.id = a.job_id
     WHERE a.id = ?
     LIMIT 1`,
    [id],
  )) as any;
  return Array.isArray(rows) && rows[0] ? (rows[0] as JobApplication) : null;
}

/** Seed Interact Global — IT Network Administrator (idempotent by slug). */
export async function ensureNetworkAdminJob(): Promise<JobOpening | null> {
  const slug = "it-network-administrator";
  const existing = await getJobBySlug(slug);
  if (existing) return existing;

  const description = `Interact Global is hiring an IT Network Administrator for our Lahore office (WAPDA Town Phase 1).

You will own day-to-day network operations: LAN/WAN/Wi‑Fi, firewalls, VPN, switches/routers, and secure connectivity for BPO / IT operations. The role keeps the office network stable, secure, and well-documented so teams can work without interruption.

Key responsibilities:
• Install, configure, and maintain network hardware and software (routers, switches, firewalls, wireless APs, VPN).
• Monitor network performance, availability, and capacity; resolve incidents before they impact operations.
• Manage VLANs, DNS/DHCP, IP addressing, and access controls.
• Implement and maintain network security (firewall rules, VPN, patching, threat monitoring).
• Troubleshoot connectivity, hardware, and software issues for end users and infrastructure.
• Maintain network diagrams, runbooks, and change documentation.
• Coordinate with vendors/ISPs and support on-site / after-hours incidents when required.
• Assist with workstation network setup, cabling standards, and related IT infrastructure tasks.`;

  const requirements = `Requirements:
• Bachelor's degree in Computer Science, Information Technology, or related field (or equivalent practical experience).
• Minimum 3 years hands-on experience as Network Administrator / Network Engineer (or similar).
• Strong knowledge of routing/switching, LAN/WAN, wireless, and TCP/IP.
• Hands-on experience with firewalls, VPN, VLANs, DNS, and DHCP.
• Solid troubleshooting, documentation, and communication skills.
• Preferred: CCNA / Network+ (or equivalent); exposure to VMware/Hyper-V or cloud networking is a plus.
• Must be able to work on-site at WAPDA Town Phase 1, Lahore.`;

  await createJobOpening({
    slug,
    title: "IT Network Administrator",
    department: "IT",
    company: "Interact Global",
    location: "WAPDA Town Phase 1, Lahore",
    location_keywords: "lahore,wapda,wapda town,phase 1,phase-1",
    employment_type: "Full-time",
    min_experience_years: 3,
    description,
    requirements,
    status: "open",
  });
  return getJobBySlug(slug);
}
