import crypto from "crypto";
import dns from "dns";
import fs from "fs";
import https from "https";
import path from "path";
import { URL } from "url";
import type { JobOpening } from "@/lib/recruitment";
import {
  defaultFieldsForNewJob,
  googleLabelForField,
  SYSTEM_FIELD_LABELS,
  type JobFormField,
} from "@/lib/recruitment-fields";

// Staging (10.6): undici fetch prefers IPv6 and times out to Google; force IPv4 first.
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  /* older Node */
}

export type GoogleCredsStatus = {
  configured: boolean;
  error?: string;
  clientEmail?: string;
};

type ServiceAccount = {
  client_email: string;
  private_key: string;
  token_uri?: string;
};

function loadServiceAccount(): ServiceAccount | null {
  const rawJson = String(process.env.GOOGLE_RECRUITMENT_CREDENTIALS_JSON || "").trim();
  const filePath = String(process.env.GOOGLE_RECRUITMENT_CREDENTIALS_FILE || "").trim();
  let parsed: Record<string, unknown> | null = null;
  try {
    if (rawJson) {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } else if (filePath) {
      const abs = path.isAbsolute(filePath)
        ? filePath
        : path.join(process.cwd(), filePath);
      parsed = JSON.parse(fs.readFileSync(abs, "utf8")) as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  if (!parsed) return null;
  const client_email = String(parsed.client_email || "").trim();
  let private_key = String(parsed.private_key || "").trim();
  if (!client_email || !private_key) return null;
  private_key = private_key.replace(/\\n/g, "\n");
  return {
    client_email,
    private_key,
    token_uri: String(parsed.token_uri || "https://oauth2.googleapis.com/token"),
  };
}

export function googleRecruitmentCredsStatus(): GoogleCredsStatus {
  const sa = loadServiceAccount();
  if (!sa) {
    return {
      configured: false,
      error:
        "Google credentials missing. Set GOOGLE_RECRUITMENT_CREDENTIALS_JSON or GOOGLE_RECRUITMENT_CREDENTIALS_FILE (service account with Forms API).",
    };
  }
  return { configured: true, clientEmail: sa.client_email };
}

function b64url(input: Buffer | string) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Prefer Node https over undici fetch — staging IPv6 to Google times out. */
function httpsJson<T>(
  urlStr: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ ok: boolean; status: number; data: T }> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const method = init?.method || "GET";
    const body = init?.body || null;
    const headers: Record<string, string> = { ...(init?.headers || {}) };
    if (body != null && !headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (body != null) {
      headers["Content-Length"] = String(Buffer.byteLength(body));
    }
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method,
        headers,
        family: 4,
        timeout: 45000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let data: T;
          try {
            data = (raw ? JSON.parse(raw) : {}) as T;
          } catch {
            data = { raw } as T;
          }
          resolve({
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            status: res.statusCode || 0,
            data,
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("Google API timeout"));
    });
    req.on("error", reject);
    if (body != null) req.write(body);
    req.end();
  });
}

async function getAccessToken(): Promise<string> {
  const sa = loadServiceAccount();
  if (!sa) {
    throw new Error(googleRecruitmentCredsStatus().error || "Google not configured");
  }
  const subject = String(process.env.GOOGLE_RECRUITMENT_IMPERSONATE_USER || "")
    .trim()
    .toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimBody: Record<string, string | number> = {
    iss: sa.client_email,
    scope: [
      "https://www.googleapis.com/auth/forms.body",
      "https://www.googleapis.com/auth/forms.responses.readonly",
      "https://www.googleapis.com/auth/drive.file",
      "https://www.googleapis.com/auth/drive",
    ].join(" "),
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  if (subject) claimBody.sub = subject;
  const claim = b64url(JSON.stringify(claimBody));
  const unsigned = `${header}.${claim}`;
  const sig = crypto
    .createSign("RSA-SHA256")
    .update(unsigned)
    .sign(sa.private_key);
  const jwt = `${unsigned}.${b64url(sig)}`;

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: jwt,
  }).toString();

  const res = await httpsJson<{ access_token?: string; error?: string; error_description?: string }>(
    sa.token_uri || "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    },
  );
  if (!res.ok || !res.data.access_token) {
    throw new Error(
      res.data.error_description ||
        res.data.error ||
        `Google token failed (${res.status})`,
    );
  }
  return res.data.access_token;
}

async function googleFetch<T>(
  url: string,
  init?: RequestInit & { token?: string },
): Promise<T> {
  const token = init?.token || (await getAccessToken());
  const method = String(init?.method || "GET").toUpperCase();
  const body =
    typeof init?.body === "string"
      ? init.body
      : init?.body != null
        ? JSON.stringify(init.body)
        : undefined;
  const res = await httpsJson<T & { error?: { message?: string } }>(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers as Record<string, string> | undefined),
    },
    body,
  });
  if (!res.ok) {
    throw new Error(res.data?.error?.message || `Google API ${res.status}`);
  }
  return res.data;
}

async function ensureResumeDriveFolder(
  token: string,
  job: JobOpening,
): Promise<string | null> {
  try {
    const created = await googleFetch<{ id?: string }>(
      "https://www.googleapis.com/drive/v3/files",
      {
        method: "POST",
        token,
        body: JSON.stringify({
          name: `HRM Recruitment — ${job.slug} — CVs`,
          mimeType: "application/vnd.google-apps.folder",
        }),
      },
    );
    const folderId = String(created.id || "").trim();
    if (!folderId) return null;
    try {
      await googleFetch(
        `https://www.googleapis.com/drive/v3/files/${folderId}/permissions`,
        {
          method: "POST",
          token,
          body: JSON.stringify({ role: "writer", type: "anyone" }),
        },
      );
    } catch {
      /* folder still usable by form owner */
    }
    return folderId;
  } catch {
    return null;
  }
}

function textQuestionItem(required: boolean, paragraph: boolean) {
  return {
    question: {
      required,
      textQuestion: paragraph ? { paragraph: true } : {},
    },
  };
}

function fileUploadQuestionItem(required: boolean, folderId: string) {
  return {
    question: {
      required,
      fileUploadQuestion: {
        folderId,
        maxFiles: 1,
        maxFileSize: "10485760",
        types: ["PDF", "DOCUMENT"],
      },
    },
  };
}

function jobFormDescription(job: JobOpening): string {
  return [
    job.brand_tagline || "Apply for this role at Interact Global.",
    "",
    `Location: ${job.location}`,
    `Experience: ${job.min_experience_years}+ years`,
    job.employment_type ? `Type: ${job.employment_type}` : "",
    "",
    String(job.description || "").slice(0, 1600),
    "",
    String(job.requirements || "").slice(0, 1000),
    "",
    "Please upload your CV as PDF (preferred). Required fields are marked.",
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

async function buildFieldItemRequests(
  token: string,
  job: JobOpening,
  fieldList: JobFormField[],
): Promise<unknown[]> {
  const folderId = await ensureResumeDriveFolder(token, job);
  const itemRequests: unknown[] = [];
  let index = 0;
  let usedFileUpload = false;

  for (const f of fieldList) {
    const isFile = f.field_type === "file" || f.field_key === "resume";
    if (isFile && folderId) {
      itemRequests.push({
        createItem: {
          item: {
            title: "Resume / CV (PDF upload)",
            description: "Upload your CV as PDF (max 10MB).",
            questionItem: fileUploadQuestionItem(Boolean(f.required), folderId),
          },
          location: { index },
        },
      });
      usedFileUpload = true;
      index += 1;
      continue;
    }
    if (isFile && !folderId) {
      itemRequests.push({
        createItem: {
          item: {
            title: SYSTEM_FIELD_LABELS.resume_link,
            description:
              "Upload PDF to Google Drive/Dropbox and paste a shareable link.",
            questionItem: textQuestionItem(Boolean(f.required), false),
          },
          location: { index },
        },
      });
      index += 1;
      continue;
    }

    const paragraph = f.field_type === "paragraph";
    itemRequests.push({
      createItem: {
        item: {
          title: googleLabelForField(f),
          questionItem: textQuestionItem(Boolean(f.required), paragraph),
        },
        location: { index },
      },
    });
    index += 1;
  }

  if (usedFileUpload) {
    itemRequests.push({
      createItem: {
        item: {
          title: SYSTEM_FIELD_LABELS.resume_link,
          description: "Optional — if upload fails, paste a PDF link here.",
          questionItem: textQuestionItem(false, false),
        },
        location: { index },
      },
    });
  }
  return itemRequests;
}

/** Replace questions on an existing Google Form (keeps LinkedIn share URL stable). */
export async function syncGoogleFormQuestionsForJob(
  job: JobOpening,
  fields?: JobFormField[],
): Promise<{
  formId: string;
  formUrl: string;
  editUrl: string;
}> {
  const formId = String(job.google_form_id || "").trim();
  if (!formId) throw new Error("No google_form_id to sync");

  const token = await getAccessToken();
  const fieldList =
    fields && fields.length > 0 ? fields : defaultFieldsForNewJob();

  const existing = await googleFetch<{
    items?: Array<{ itemId?: string }>;
    responderUri?: string;
    info?: { title?: string };
  }>(`https://forms.googleapis.com/v1/forms/${formId}`, { token });

  const deleteRequests = (existing.items || [])
    .map((it) => String(it.itemId || "").trim())
    .filter(Boolean)
    .map((itemId) => ({ deleteItem: { itemId } }));

  const createRequests = await buildFieldItemRequests(token, job, fieldList);
  const title = `${job.company} — ${job.title}`;

  await googleFetch(
    `https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`,
    {
      method: "POST",
      token,
      body: JSON.stringify({
        requests: [
          {
            updateFormInfo: {
              info: {
                title,
                description: jobFormDescription(job),
              },
              updateMask: "title,description",
            },
          },
          ...deleteRequests,
          ...createRequests,
        ],
      }),
    },
  );

  const got = await googleFetch<{ responderUri?: string }>(
    `https://forms.googleapis.com/v1/forms/${formId}`,
    { token },
  );
  const formUrl =
    String(got.responderUri || existing.responderUri || "").trim() ||
    String(job.google_form_url || "").trim() ||
    `https://docs.google.com/forms/d/${formId}/viewform`;
  const editUrl =
    String(job.google_form_edit_url || "").trim() ||
    `https://docs.google.com/forms/d/${formId}/edit`;
  return { formId, formUrl, editUrl };
}

/** Create a public Google Form for a job from builder fields (incl. PDF CV upload). */
export async function createGoogleFormForJob(
  job: JobOpening,
  fields?: JobFormField[],
): Promise<{
  formId: string;
  formUrl: string;
  editUrl: string;
}> {
  // Prefer updating an existing form — create often 500s for service accounts,
  // and LinkedIn share URL should stay stable when fields change.
  if (job.google_form_id) {
    try {
      return await syncGoogleFormQuestionsForJob(job, fields);
    } catch (e) {
      // fall through to create if update fails (e.g. form deleted)
      console.warn(
        "[google-form] sync existing failed, creating new:",
        e instanceof Error ? e.message : e,
      );
    }
  }

  const token = await getAccessToken();
  const title = `${job.company} — ${job.title}`;
  const created = await googleFetch<{ formId?: string }>(
    "https://forms.googleapis.com/v1/forms",
    {
      method: "POST",
      token,
      body: JSON.stringify({
        info: { title, documentTitle: `${job.slug}-apply` },
      }),
    },
  );
  const formId = String(created.formId || "");
  if (!formId) throw new Error("Google Forms create returned no formId");

  const fieldList =
    fields && fields.length > 0 ? fields : defaultFieldsForNewJob();

  const itemRequests: unknown[] = [
    {
      updateFormInfo: {
        info: { description: jobFormDescription(job) },
        updateMask: "description",
      },
    },
    ...(await buildFieldItemRequests(token, job, fieldList)),
  ];

  await googleFetch(`https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`, {
    method: "POST",
    token,
    body: JSON.stringify({ requests: itemRequests }),
  });

  try {
    await googleFetch(
      `https://www.googleapis.com/drive/v3/files/${formId}/permissions`,
      {
        method: "POST",
        token,
        body: JSON.stringify({ role: "reader", type: "anyone" }),
      },
    );
  } catch {
    /* responder URI may still work */
  }

  const got = await googleFetch<{ responderUri?: string }>(
    `https://forms.googleapis.com/v1/forms/${formId}`,
    { token },
  );
  const formUrl =
    String(got.responderUri || "").trim() ||
    `https://docs.google.com/forms/d/${formId}/viewform`;
  const editUrl = `https://docs.google.com/forms/d/${formId}/edit`;
  return { formId, formUrl, editUrl };
}

type GoogleAnswerBag = {
  textAnswers?: { answers?: Array<{ value?: string | null }> | null } | null;
  fileUploadAnswers?: {
    answers?: Array<{
      fileId?: string | null;
      fileName?: string | null;
      mimeType?: string | null;
    }> | null;
  } | null;
};

function answerText(
  response: { answers?: Record<string, GoogleAnswerBag> | null },
  questionIdByTitle: Record<string, string>,
  titles: string | string[],
): string {
  const list = Array.isArray(titles) ? titles : [titles];
  for (const title of list) {
    const qid = questionIdByTitle[title];
    if (!qid || !response.answers?.[qid]) continue;
    const vals = response.answers[qid].textAnswers?.answers || [];
    const text = vals
      .map((a) => String(a.value || "").trim())
      .filter(Boolean)
      .join(" ");
    if (text) return text;
  }
  // Case-insensitive / trimmed title fallback
  const lowerMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(questionIdByTitle)) {
    lowerMap[k.trim().toLowerCase()] = v;
  }
  for (const title of list) {
    const qid = lowerMap[String(title || "").trim().toLowerCase()];
    if (!qid || !response.answers?.[qid]) continue;
    const vals = response.answers[qid].textAnswers?.answers || [];
    const text = vals
      .map((a) => String(a.value || "").trim())
      .filter(Boolean)
      .join(" ");
    if (text) return text;
  }
  return "";
}

function answerFileUrl(
  response: { answers?: Record<string, GoogleAnswerBag> | null },
  questionIdByTitle: Record<string, string>,
  titles: string[],
): string {
  for (const title of titles) {
    const qid =
      questionIdByTitle[title] ||
      Object.entries(questionIdByTitle).find(
        ([k]) => k.trim().toLowerCase() === title.trim().toLowerCase(),
      )?.[1];
    if (!qid || !response.answers?.[qid]) continue;
    const files = response.answers[qid].fileUploadAnswers?.answers || [];
    const fileId = String(files[0]?.fileId || "").trim();
    if (fileId) return `https://drive.google.com/file/d/${fileId}/view`;
  }
  return "";
}

function labelForKey(fields: JobFormField[], key: string, fallback: string): string[] {
  const fromDb = fields
    .filter((f) => f.field_key === key)
    .map((f) => f.label)
    .filter(Boolean);
  return [...new Set([...fromDb, fallback])];
}

export type ParsedGoogleResponse = {
  external_response_id: string;
  full_name: string;
  email: string;
  phone: string;
  city: string;
  location_text: string;
  experience_years: number | null;
  current_title: string;
  cover_note: string;
  resume_url: string;
  answers_json: string | null;
};

export async function listGoogleFormResponses(
  formId: string,
  fields?: JobFormField[],
): Promise<ParsedGoogleResponse[]> {
  const token = await getAccessToken();
  const form = await googleFetch<{
    items?: Array<{
      title?: string;
      questionItem?: { question?: { questionId?: string } };
    }>;
  }>(`https://forms.googleapis.com/v1/forms/${formId}`, { token });

  const questionIdByTitle: Record<string, string> = {};
  for (const item of form.items || []) {
    const title = String(item.title || "").trim();
    const qid = String(item.questionItem?.question?.questionId || "").trim();
    if (title && qid) questionIdByTitle[title] = qid;
  }

  const fieldList = fields && fields.length ? fields : defaultFieldsForNewJob();
  const Q = SYSTEM_FIELD_LABELS;

  const listed = await googleFetch<{
    responses?: Array<{
      responseId?: string;
      answers?: Record<string, GoogleAnswerBag> | null;
    }>;
  }>(`https://forms.googleapis.com/v1/forms/${formId}/responses`, { token });

  const out: ParsedGoogleResponse[] = [];
  for (const r of listed.responses || []) {
    const id = String(r.responseId || "").trim();
    if (!id) continue;

    const full_name = answerText(r, questionIdByTitle, labelForKey(fieldList, "full_name", Q.full_name));
    const email = answerText(r, questionIdByTitle, labelForKey(fieldList, "email", Q.email));
    if (!full_name || !email) continue;

    const expRaw = answerText(
      r,
      questionIdByTitle,
      labelForKey(fieldList, "experience_years", Q.experience_years),
    );
    const expNum = Number(String(expRaw).replace(/[^\d.]/g, ""));

    const city = answerText(r, questionIdByTitle, labelForKey(fieldList, "city", Q.city));
    const location_text =
      answerText(
        r,
        questionIdByTitle,
        labelForKey(fieldList, "location_text", Q.location_text).concat(["Address"]),
      ) || city;

    const resume_url =
      answerFileUrl(r, questionIdByTitle, [
        "Resume / CV (PDF upload)",
        Q.resume,
        "Resume / CV",
      ]) ||
      answerText(r, questionIdByTitle, [
        Q.resume_link,
        ...labelForKey(fieldList, "resume", Q.resume_link),
      ]);

    const answers: Record<string, string> = {};
    for (const f of fieldList) {
      if (f.field_type === "file") continue;
      const val = answerText(r, questionIdByTitle, [f.label, googleLabelForField(f)]);
      if (val) answers[f.field_key] = val;
    }

    out.push({
      external_response_id: id,
      full_name,
      email,
      phone: answerText(r, questionIdByTitle, labelForKey(fieldList, "phone", Q.phone)),
      city,
      location_text,
      experience_years: Number.isFinite(expNum) ? expNum : null,
      current_title: answerText(
        r,
        questionIdByTitle,
        labelForKey(fieldList, "current_title", Q.current_title),
      ),
      cover_note: answerText(
        r,
        questionIdByTitle,
        labelForKey(fieldList, "cover_note", Q.cover_note),
      ),
      resume_url,
      answers_json: Object.keys(answers).length
        ? JSON.stringify(answers)
        : null,
    });
  }
  return out;
}
