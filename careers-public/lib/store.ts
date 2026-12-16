import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { list, put, del } from "@vercel/blob";

export type InboxApp = {
  id: string;
  external_id: string;
  created_at: string;
  full_name: string;
  email: string;
  phone: string;
  cnic: string;
  experience: string;
  position: string;
  notice: string;
  linkedin: string;
  portfolio: string;
  resume_name: string | null;
  resume_size: number;
  resume_content_type: string | null;
  has_resume: boolean;
};

const LOCAL_DIR = path.join(process.cwd(), ".data", "inbox");

function blobStoreEnabled(): boolean {
  return Boolean(String(process.env.BLOB_READ_WRITE_TOKEN || "").trim());
}

async function ensureLocal() {
  await fs.mkdir(LOCAL_DIR, { recursive: true });
}

export async function saveApplication(
  input: Omit<
    InboxApp,
    | "id"
    | "external_id"
    | "created_at"
    | "has_resume"
    | "resume_size"
    | "resume_content_type"
  > & {
    resume?: { buffer: Buffer; fileName: string; contentType: string } | null;
  },
): Promise<InboxApp> {
  const id = randomUUID().replace(/-/g, "").slice(0, 24);
  const external_id = `vercel-${id}`;
  const created_at = new Date().toISOString();
  let resume_name: string | null = null;
  let resume_size = 0;
  let resume_content_type: string | null = null;
  let has_resume = false;

  if (input.resume?.buffer?.length) {
    resume_name = input.resume.fileName.slice(0, 200);
    resume_size = input.resume.buffer.length;
    resume_content_type = input.resume.contentType;
    has_resume = true;
    if (blobStoreEnabled()) {
      await put(`inbox/${id}.resume`, input.resume.buffer, {
        access: "public",
        contentType: input.resume.contentType,
        addRandomSuffix: false,
      });
    } else {
      await ensureLocal();
      await fs.writeFile(path.join(LOCAL_DIR, `${id}.resume`), input.resume.buffer);
    }
  }

  const row: InboxApp = {
    id,
    external_id,
    created_at,
    full_name: input.full_name,
    email: input.email,
    phone: input.phone || "",
    cnic: input.cnic || "",
    experience: input.experience || "",
    position: input.position || "",
    notice: input.notice || "",
    linkedin: input.linkedin || "",
    portfolio: input.portfolio || "",
    resume_name,
    resume_size,
    resume_content_type,
    has_resume,
  };

  const json = JSON.stringify(row);
  if (blobStoreEnabled()) {
    await put(`inbox/${id}.json`, json, {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
    });
  } else {
    await ensureLocal();
    await fs.writeFile(path.join(LOCAL_DIR, `${id}.json`), json, "utf8");
  }
  return row;
}

export async function listApplications(limit = 20): Promise<InboxApp[]> {
  const out: InboxApp[] = [];
  if (blobStoreEnabled()) {
    const listed = await list({ prefix: "inbox/", limit: 1000 });
    const jsonBlobs = listed.blobs
      .filter((b) => b.pathname.endsWith(".json"))
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1));
    for (const b of jsonBlobs.slice(0, limit)) {
      const res = await fetch(b.url, { cache: "no-store" });
      if (!res.ok) continue;
      const row = (await res.json()) as InboxApp;
      if (row?.id) out.push(row);
    }
    return out;
  }

  await ensureLocal();
  const files = (await fs.readdir(LOCAL_DIR)).filter((f) => f.endsWith(".json"));
  const rows: InboxApp[] = [];
  for (const f of files) {
    try {
      const raw = await fs.readFile(path.join(LOCAL_DIR, f), "utf8");
      rows.push(JSON.parse(raw) as InboxApp);
    } catch {
      /* skip */
    }
  }
  rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return rows.slice(0, limit);
}

export async function readResume(
  id: string,
): Promise<{ buffer: Buffer; contentType: string; fileName: string } | null> {
  const apps = await listApplications(100);
  const app = apps.find((a) => a.id === id);
  if (!app?.has_resume) return null;
  const contentType = app.resume_content_type || "application/octet-stream";
  const fileName = app.resume_name || "resume.pdf";

  if (blobStoreEnabled()) {
    const listed = await list({ prefix: `inbox/${id}.resume`, limit: 10 });
    const blob = listed.blobs.find((b) => b.pathname === `inbox/${id}.resume`);
    if (!blob) return null;
    const res = await fetch(blob.url, { cache: "no-store" });
    if (!res.ok) return null;
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType, fileName };
  }

  try {
    const buffer = await fs.readFile(path.join(LOCAL_DIR, `${id}.resume`));
    return { buffer, contentType, fileName };
  } catch {
    return null;
  }
}

export async function deleteApplications(ids: string[]): Promise<number> {
  const want = new Set(ids.map(String));
  let deleted = 0;
  if (blobStoreEnabled()) {
    const listed = await list({ prefix: "inbox/", limit: 1000 });
    for (const b of listed.blobs) {
      const base = b.pathname.replace(/^inbox\//, "").replace(/\.(json|resume)$/, "");
      if (!want.has(base)) continue;
      await del(b.url);
      deleted += 1;
    }
    return deleted;
  }

  await ensureLocal();
  for (const id of want) {
    for (const ext of [".json", ".resume"]) {
      try {
        await fs.unlink(path.join(LOCAL_DIR, `${id}${ext}`));
        deleted += 1;
      } catch {
        /* miss */
      }
    }
  }
  return deleted;
}
