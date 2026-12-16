"use client";

import { FormEvent, useState, type CSSProperties } from "react";

const POSITIONS = [
  "Sales Specialists",
  "Sales Closer",
  "IT",
  "Business Development",
  "HR",
  "Finance",
  "Operations",
  "Graphic Designer",
  "Digital Marketing",
  "Social Media Manager",
  "Other",
];

export default function ApplyPage() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const form = e.currentTarget;
      const fd = new FormData(form);
      const res = await fetch("/api/apply", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Submit failed");
      }
      setMsg(data.message || "Application received.");
      form.reset();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  }

  const company =
    process.env.NEXT_PUBLIC_COMPANY_NAME || "Interact Global";

  return (
    <main
      style={{
        maxWidth: 720,
        margin: "0 auto",
        padding: "32px 16px 64px",
      }}
    >
      <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>
        {company} — Careers
      </h1>
      <p style={{ margin: "0 0 24px", color: "#475569" }}>
        Open positions apply form. Your CV goes securely to our HR team.
      </p>

      <form
        onSubmit={onSubmit}
        style={{
          display: "grid",
          gap: 14,
          background: "#fff",
          padding: 20,
          borderRadius: 12,
          boxShadow: "0 8px 24px rgba(15,23,42,0.06)",
        }}
      >
        <label>
          Full name *
          <input name="full_name" required maxLength={150} style={inputStyle} />
        </label>
        <label>
          Email *
          <input
            name="email"
            type="email"
            required
            maxLength={191}
            style={inputStyle}
          />
        </label>
        <label>
          Phone *
          <input name="phone" required maxLength={40} style={inputStyle} />
        </label>
        <label>
          CNIC *
          <input
            name="cnic"
            required
            placeholder="12345-1234567-1"
            maxLength={40}
            style={inputStyle}
          />
        </label>
        <label>
          Experience *
          <select name="experience" required defaultValue="1-3 Years" style={inputStyle}>
            <option>0-1 Year</option>
            <option>1-3 Years</option>
            <option>3-5 Years</option>
            <option>5+ Years</option>
          </select>
        </label>
        <label>
          Position applying for *
          <select name="position" required defaultValue={POSITIONS[0]} style={inputStyle}>
            {POSITIONS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Notice period *
          <select name="notice" required defaultValue="Immediate" style={inputStyle}>
            <option>Immediate</option>
            <option>15 Days</option>
            <option>1 Month</option>
          </select>
        </label>
        <label>
          LinkedIn (optional)
          <input name="linkedin" type="url" style={inputStyle} />
        </label>
        <label>
          Portfolio (optional)
          <input name="portfolio" type="url" style={inputStyle} />
        </label>
        <label>
          Resume (PDF/DOC/DOCX) *
          <input
            name="resume"
            type="file"
            required
            accept=".pdf,.doc,.docx,application/pdf"
            style={inputStyle}
          />
        </label>

        <button
          type="submit"
          disabled={busy}
          style={{
            marginTop: 8,
            padding: "12px 16px",
            border: 0,
            borderRadius: 8,
            background: busy ? "#94a3b8" : "#0ea5e9",
            color: "#fff",
            fontWeight: 700,
            cursor: busy ? "wait" : "pointer",
          }}
        >
          {busy ? "Submitting…" : "Submit application"}
        </button>

        {msg ? (
          <p style={{ color: "#047857", margin: 0 }}>{msg}</p>
        ) : null}
        {err ? (
          <p style={{ color: "#b91c1c", margin: 0 }}>{err}</p>
        ) : null}
      </form>
    </main>
  );
}

const inputStyle: CSSProperties = {
  display: "block",
  width: "100%",
  marginTop: 6,
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  boxSizing: "border-box",
};
