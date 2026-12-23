"use client";
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  FaArrowRight,
  FaCalendarAlt,
  FaCalendarCheck,
  FaEye,
  FaEyeSlash,
  FaIdCard,
  FaMoneyBillWave,
  FaUser,
  FaUsers,
} from "react-icons/fa";
import { persistSavedLogin } from "@/lib/saved-login-client";
import {
  markAdminPortal,
  markEmployeePortal,
} from "@/lib/access-control/employee-shell";
import {
  employeeDisplayNameFromRecord,
  sanitizeEmployeeDisplayName,
} from "@/lib/employee-login-lookup";
import styles from "./login.module.css";
import { AuthLoginCarousel } from "./AuthLoginCarousel";

type CarouselSlideDto = { id: number; url: string };
type CarouselSettingsDto = {
  enabled: boolean;
  intervalMs: number;
  animation: "fade" | "fade-zoom" | "slide";
  includeBrandSlide: boolean;
};

export default function LoginPage() {
  const router = useRouter();
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [carouselImages, setCarouselImages] = useState<CarouselSlideDto[]>([]);
  const [carouselSettings, setCarouselSettings] = useState<CarouselSettingsDto>({
    enabled: true,
    intervalMs: 5000,
    animation: "fade",
    includeBrandSlide: true,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/login-carousel", { cache: "no-store" });
        const data = await res.json();
        if (cancelled || !data.success) return;
        if (data.settings) {
          setCarouselSettings({
            enabled: data.settings.enabled !== false,
            intervalMs: Number(data.settings.intervalMs) || 5000,
            animation: data.settings.animation || "fade",
            includeBrandSlide: data.settings.includeBrandSlide !== false,
          });
        }
        if (Array.isArray(data.slides)) {
          setCarouselImages(
            data.slides.map((s: { id: number; url: string }) => ({
              id: s.id,
              url: s.url,
            })),
          );
        }
      } catch {
        /* keep brand-only fallback */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistCredentials = useCallback(
    async (id: string, pass: string) => {
      if (!rememberMe) return;
      await persistSavedLogin(id, pass);
    },
    [rememberMe],
  );

  const performLogin = useCallback(
    async (rawLoginId: string, rawPassword: string) => {
      setError("");
      setNotice("");
      setLoading(true);
      const trimmedLoginId = rawLoginId.trim();
      const id = trimmedLoginId.toLowerCase();
      const isAdminId =
        id === "admin@interact.com" || id === "interactadmin" || id === "admin";

      if (isAdminId) {
        const adminRes = await fetch("/api/admin-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ loginId: trimmedLoginId, password: rawPassword }),
        });
        const adminData = await adminRes.json();
        if (adminData.success) {
          if (typeof window !== "undefined") {
            localStorage.setItem("loginId", trimmedLoginId);
            markAdminPortal();
            try {
              window.dispatchEvent(new Event("hrm-auth-changed"));
            } catch {
              /* ignore */
            }
          }
          await persistCredentials(trimmedLoginId, rawPassword);
          router.push("/dashboard");
          setLoading(false);
          return;
        }
        setError(adminData.error || "Invalid admin credentials.");
        setLoading(false);
        return;
      }

      try {
        const res = await fetch("/api/employee-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ loginId: trimmedLoginId, password: rawPassword }),
        });
        const data = await res.json();
        if (data.success) {
          if (typeof window !== "undefined") {
            localStorage.setItem("loginId", trimmedLoginId);
            localStorage.setItem("userRole", data.role || data.employee?.role || "Officer");
            const empId = String(data.employee?.id ?? data.employee?.employee_id ?? "").trim();
            const empName = sanitizeEmployeeDisplayName(
              data.display_name || employeeDisplayNameFromRecord(data.employee),
              "Employee",
            );
            markEmployeePortal(empId || undefined, empName);
            localStorage.setItem("employeeName", empName);
            if (empId && /^\d+$/.test(empId)) {
              localStorage.setItem("employeeId", empId);
            } else {
              localStorage.removeItem("employeeId");
            }
            try {
              window.dispatchEvent(new Event("hrm-auth-changed"));
            } catch {
              /* ignore */
            }
          }
          await persistCredentials(trimmedLoginId, rawPassword);
          router.push("/employee-dashboard");
        } else {
          setError(data.error || "Invalid credentials. Please try again.");
        }
      } catch {
        setError("Login failed. Please try again.");
      }
      setLoading(false);
    },
    [persistCredentials, router],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(loginId, password);
  };

  return (
    <div className={styles.splitWrap}>
      <section className={styles.leftPanel}>
        <a
          className={styles.topLogo}
          href="https://interactglobals.com/"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Image
            src="/interact-globe-logo.png"
            alt=""
            width={56}
            height={56}
            className={styles.topLogoImg}
            priority
          />
          <span className={styles.topLogoText}>
            <strong>INTERACT</strong>
            <em>GLOBAL</em>
          </span>
        </a>
        <AuthLoginCarousel
          images={carouselImages}
          includeBrandSlide={carouselSettings.includeBrandSlide}
          enabled={carouselSettings.enabled}
          intervalMs={carouselSettings.intervalMs}
          animation={carouselSettings.animation}
          brand={
            <>
              <div className={styles.brandLockup}>
                <span className={styles.kicker}>WELCOME TO</span>
                <h1 className={styles.brandTitle}>
                  INTERACT <span>GLOBAL</span>
                </h1>
                <h2 className={styles.brandSub}>HRM PLATFORM</h2>
              </div>

              <p className={styles.brandText}>
                Your day, your team, your records — in one calm workspace.
              </p>

              <div className={styles.wordStrip} aria-label="What you can manage">
                <span>
                  <FaCalendarCheck aria-hidden />
                  Attendance
                </span>
                <span>
                  <FaCalendarAlt aria-hidden />
                  Leave
                </span>
                <span>
                  <FaMoneyBillWave aria-hidden />
                  Payroll
                </span>
                <span>
                  <FaUsers aria-hidden />
                  My Team
                </span>
              </div>

              <p className={styles.heroFoot}>Sign in on the right to continue.</p>
            </>
          }
        />
      </section>

      <section className={styles.rightPanel}>
        <div className={styles.formWrap}>
          <div className={styles.loginCard}>
            <div className={styles.cardBrand}>
              <Image
                src="/interact-globe-logo.png"
                alt=""
                width={48}
                height={48}
                className={styles.cardBrandImg}
                priority
              />
              <span className={styles.cardBrandText}>
                <strong>INTERACT</strong>
                <em>GLOBAL</em>
              </span>
            </div>
            <h3 className={styles.formTitle}>Sign in to continue</h3>
            <p className={styles.formSubtitle}>
              Enter your credentials to access the HRM workspace
            </p>

            <div className={styles.formRow}>
              <form className={styles.form} onSubmit={handleSubmit} method="post" autoComplete="on">
                <label className={styles.fieldLabel} htmlFor="hrm-login-id">
                  Email, username, or employee ID
                </label>
                <div className={styles.inputWrap}>
                  <input
                    id="hrm-login-id"
                    type="text"
                    name="username"
                    autoComplete="username"
                    placeholder="Enter your login ID"
                    className={`${styles.input} ${styles.inputWithIcon}`}
                    value={loginId}
                    onChange={(e) => setLoginId(e.target.value)}
                    required
                  />
                  <span className={styles.inputIcon} aria-hidden>
                    <FaIdCard />
                  </span>
                </div>
                <div className={styles.passwordBlock}>
                  <label className={styles.fieldLabel} htmlFor="hrm-login-password">
                    Password
                  </label>
                  <div className={styles.passwordWrapper}>
                    <input
                      id="hrm-login-password"
                      type={showPassword ? "text" : "password"}
                      name="password"
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      className={styles.input}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className={styles.togglePasswordBtn}
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <FaEyeSlash /> : <FaEye />}
                    </button>
                  </div>
                </div>
                <div className={styles.rowBetween}>
                  <label className={styles.remember}>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    Remember me
                  </label>
                  <a
                    className={styles.linkBtn}
                    onClick={() => router.push("/auth/forgot-password")}
                  >
                    Forgot password?
                  </a>
                </div>
                <button type="submit" className={styles.button} disabled={loading}>
                  {loading ? (
                    "Logging in..."
                  ) : (
                    <>
                      Login to Workspace
                      <FaArrowRight aria-hidden />
                    </>
                  )}
                </button>
              </form>
            </div>

            <div className={styles.ssoRow}>
              <span>Sign in with Single Sign-On (SSO) or</span>
              <button
                type="button"
                className={styles.ssoBtn}
                aria-label="Sign in with Google"
                onClick={() => {
                  setError("");
                  setNotice("Single sign-on is not available yet. Please sign in with your login ID.");
                }}
              >
                G
              </button>
              <button
                type="button"
                className={styles.ssoBtn}
                aria-label="Sign in with SSO"
                onClick={() => {
                  setError("");
                  setNotice("Single sign-on is not available yet. Please sign in with your login ID.");
                }}
              >
                <FaUser aria-hidden />
              </button>
            </div>
            <p className={styles.assistLine}>
              Need assistance?{" "}
              <a href="https://interactglobals.com/" target="_blank" rel="noopener noreferrer">
                Contact HRM Support
              </a>
            </p>

            {error && <div className={styles.error}>{error}</div>}
            {notice && !error && <div className={styles.notice}>{notice}</div>}
          </div>
        </div>
      </section>
    </div>
  );
}
