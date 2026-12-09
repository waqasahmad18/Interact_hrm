import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { JobOpening } from "@/lib/recruitment";
import {
  defaultFieldsForNewJob,
  googleLabelForField,
  SYSTEM_FIELD_LABELS,
  type JobFormField,
} from "@/lib/recruitment-fields";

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
  });
  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error || `Google token failed (${res.status})`);
  }
  return data.access_token;
}

async function googleFetch<T>(
  url: string,
  init?: RequestInit & { token?: string },
): Promise<T> {
  const token = init?.token || (await getAccessToken());
  const { token: _t, ...rest } = init || {};
  const res = await fetch(url, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(rest.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data?.error?.message || `Google API ${res.status}`);
  }
  return data;
}

/** Create a public Google Form for a job from builder fields. */
export async function createGoogleFormForJob(
  job: JobOpening,
  fields?: JobFormField[],
): Promise<{
  formId: string;
  formUrl: string;
  editUrl: string;
}> {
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

  const description = [
    job.brand_tagline || "",
    `Location: ${job.location}`,
    `Experience: ${job.min_experience_years}+ years`,
    job.employment_type ? `Type: ${job.employment_type}` : "",
    "",
    String(job.description || "").slice(0, 1800),
    "",
    String(job.requirements || "").slice(0, 1200),
  ]
    .filter(Boolean)
    .join("\n");

  const textQ = (required = false, paragraph = false) => ({
    question: {
      required,
      textQuestion: paragraph ? { paragraph: true } : {},
    },
  });

  const fieldList =
    fields && fields.length > 0 ? fields : defaultFieldsForNewJob();

  await googleFetch(`https://forms.googleapis.com/v1/forms/${formId}:batchUpdate`, {
    method: "POST",
    token,
    body: JSON.stringify({
      requests: [
        {
          updateFormInfo: {
            info: { description },
            updateMask: "description",
          },
        },
        ...fieldList.map((f, index) => {
          const qTitle = googleLabelForField(f);
          const paragraph = f.field_type === "paragraph";
          return {
            createItem: {
              item: {
                title: qTitle,
                questionItem: textQ(Boolean(f.required), paragraph),
              },
              location: { index },
            },
          };
        }),
      ],
    }),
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
    // responder URI may still work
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

function answerText(
  response: {
    answers?: Record<
      string,
      {
        textAnswers?: { answers?: Array<{ value?: string | null }> | null } | null;
      }
    > | null;
  },
  questionIdByTitle: Record<string, string>,
  title: string,
): string {
  const qid = questionIdByTitle[title];
  if (!qid || !response.answers?.[qid]) return "";
  const vals = response.answers[qid].textAnswers?.answers || [];
  return vals
    .map((a) => String(a.value || "").trim())
    .filter(Boolean)
    .join(" ");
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
};

export async function listGoogleFormResponses(
  formId: string,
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

  const listed = await googleFetch<{
    responses?: Array<{
      responseId?: string;
      answers?: any;
    }>;
  }>(`https://forms.googleapis.com/v1/forms/${formId}/responses`, { token });

  const Q = SYSTEM_FIELD_LABELS;
  const out: ParsedGoogleResponse[] = [];
  for (const r of listed.responses || []) {
    const id = String(r.responseId || "").trim();
    if (!id) continue;
    const full_name = answerText(r, questionIdByTitle, Q.full_name);
    const email = answerText(r, questionIdByTitle, Q.email);
    if (!full_name || !email) continue;
    const expRaw = answerText(r, questionIdByTitle, Q.experience_years);
    const expNum = Number(String(expRaw).replace(/[^\d.]/g, ""));
    out.push({
      external_response_id: id,
      full_name,
      email,
      phone: answerText(r, questionIdByTitle, Q.phone),
      city: answerText(r, questionIdByTitle, Q.city),
      location_text:
        answerText(r, questionIdByTitle, Q.location_text) ||
        answerText(r, questionIdByTitle, Q.city),
      experience_years: Number.isFinite(expNum) ? expNum : null,
      current_title: answerText(r, questionIdByTitle, Q.current_title),
      cover_note: answerText(r, questionIdByTitle, Q.cover_note),
      resume_url:
        answerText(r, questionIdByTitle, Q.resume_link) ||
        answerText(r, questionIdByTitle, Q.resume),
    });
  }
  return out;
}
