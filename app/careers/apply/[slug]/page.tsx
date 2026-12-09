"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import styles from "./apply.module.css";

type PublicJob = {
  id: number;
  slug: string;
  title: string;
  company: string;
  department?: string | null;
  location: string;
  employment_type: string;
  min_experience_years: number;
  description?: string | null;
  requirements?: string | null;
};

export default function PublicApplyPage() {
  const params = useParams();
  const slug = String(params?.slug || "").trim();
  const [job, setJob] = useState<PublicJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    phone: "",
    city: "",
    location_text: "",
    experience_years: "",
    current_title: "",
    cover_note: "",
  });
  const [resume, setResume] = useState<File | null>(null);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(
          `/api/recruitment/apply?slug=${encodeURIComponent(slug)}`,
          { cache: "no-store" },
        );
        const data = await res.json();
        if (cancelled) return;
        if (!data.success) {
          setError(data.error || "Job not found");
          setJob(null);
          return;
        }
        setJob(data.job);
      } catch {
        if (!cancelled) setError("Could not load job");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!job || busy) return;
    setBusy(true);
    setError("");
    setDone("");
    try {
      const fd = new FormData();
      fd.set("slug", job.slug);
      fd.set("full_name", form.full_name);
      fd.set("email", form.email);
      fd.set("phone", form.phone);
      fd.set("city", form.city);
      fd.set("location_text", form.location_text || form.city);
      fd.set("experience_years", form.experience_years);
      fd.set("current_title", form.current_title);
      fd.set("cover_note", form.cover_note);
      if (resume) fd.set("resume", resume);
      const res = await fetch("/api/recruitment/apply", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Submit failed");
        return;
      }
      setDone(data.message || "Application submitted.");
      setForm({
        full_name: "",
        email: "",
        phone: "",
        city: "",
        location_text: "",
        experience_years: "",
        current_title: "",
        cover_note: "",
      });
      setResume(null);
    } catch {
      setError("Network error — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Careers</p>
          <h1 className={styles.brand}>Interact Global</h1>
          <p className={styles.tagline}>
            Apply online — your details go to our hiring team.
          </p>
        </header>

        {loading ? <p className={styles.muted}>Loading role…</p> : null}
        {error ? <p className={styles.error}>{error}</p> : null}
        {done ? <p className={styles.success}>{done}</p> : null}

        {job && !done ? (
          <div className={styles.grid}>
            <section className={styles.jobCard}>
              <h2 className={styles.jobTitle}>{job.title}</h2>
              <p className={styles.meta}>
                {job.company}
                {job.department ? ` · ${job.department}` : ""} ·{" "}
                {job.employment_type}
              </p>
              <p className={styles.meta}>
                <b>Location:</b> {job.location}
              </p>
              <p className={styles.meta}>
                <b>Experience:</b> {job.min_experience_years}+ years
              </p>
              {job.description ? (
                <div className={styles.body}>
                  {job.description.split("\n").map((line, i) => (
                    <p key={i}>{line || "\u00A0"}</p>
                  ))}
                </div>
              ) : null}
              {job.requirements ? (
                <div className={styles.body}>
                  {job.requirements.split("\n").map((line, i) => (
                    <p key={`r-${i}`}>{line || "\u00A0"}</p>
                  ))}
                </div>
              ) : null}
            </section>

            <form className={styles.formCard} onSubmit={(e) => void submit(e)}>
              <h3 className={styles.formTitle}>Application form</h3>
              <label className={styles.label}>
                Full name *
                <input
                  className={styles.input}
                  required
                  value={form.full_name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, full_name: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Email *
                <input
                  className={styles.input}
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, email: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Phone
                <input
                  className={styles.input}
                  value={form.phone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, phone: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                City *
                <input
                  className={styles.input}
                  required
                  placeholder="e.g. Lahore"
                  value={form.city}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, city: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Current area / address (for location match) *
                <input
                  className={styles.input}
                  required
                  placeholder="e.g. WAPDA Town Phase 1, Lahore"
                  value={form.location_text}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, location_text: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Years of experience *
                <input
                  className={styles.input}
                  type="number"
                  min={0}
                  step={0.5}
                  required
                  value={form.experience_years}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      experience_years: e.target.value,
                    }))
                  }
                />
              </label>
              <label className={styles.label}>
                Current / last title
                <input
                  className={styles.input}
                  value={form.current_title}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, current_title: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Cover note
                <textarea
                  className={styles.textarea}
                  rows={4}
                  value={form.cover_note}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, cover_note: e.target.value }))
                  }
                />
              </label>
              <label className={styles.label}>
                Resume (PDF / DOC) *
                <input
                  className={styles.input}
                  type="file"
                  accept=".pdf,.doc,.docx,application/pdf"
                  required
                  onChange={(e) => setResume(e.target.files?.[0] || null)}
                />
              </label>
              <button
                type="submit"
                className={styles.submit}
                disabled={busy}
              >
                {busy ? "Submitting…" : "Submit application"}
              </button>
            </form>
          </div>
        ) : null}
      </div>
    </div>
  );
}
