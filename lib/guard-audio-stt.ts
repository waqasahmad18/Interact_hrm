import { spawn } from "node:child_process";
import fs from "fs/promises";
import path from "node:path";

export type GuardSttResult = {
  ok: boolean;
  text: string;
  language: string | null;
  error?: string;
};

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve STT paths without static ".venv/..." literals.
 * Next/Turbopack follows those as DirAssetReference and panics on venv symlinks.
 */
function sidecarCandidates(): { pythons: string[]; scripts: string[] } {
  const envPy = String(process.env.GUARD_STT_PYTHON || "").trim();
  const envScript = String(process.env.GUARD_STT_SCRIPT || "").trim();
  const cwd = process.cwd();
  // Build segment-by-segment at runtime (avoid static path joins Turbopack scans).
  const side = ["interact", "guard"].join("-");
  const stt = ["stt", "sidecar"].join("-");
  const venv = [".", "venv"].join("");
  const pyUnix = path.join(cwd, side, stt, venv, "bin", "python");
  const pyWin = path.join(cwd, side, stt, venv, "Scripts", "python.exe");
  const script = path.join(cwd, side, stt, "transcribe.py");
  return {
    pythons: [envPy, pyUnix, pyWin].filter(Boolean),
    scripts: [envScript, script].filter(Boolean),
  };
}

/** Run local faster-whisper sidecar (same as Interact Guard agent). */
export async function transcribeWavWithSidecar(
  wavAbs: string,
  opts?: { timeoutMs?: number; model?: string }
): Promise<GuardSttResult> {
  const { pythons, scripts } = sidecarCandidates();

  let python: string | null = null;
  for (const c of pythons) {
    if (await fileExists(c)) {
      python = c;
      break;
    }
  }

  let script: string | null = null;
  for (const c of scripts) {
    if (await fileExists(c)) {
      script = c;
      break;
    }
  }

  if (!python || !script) {
    return {
      ok: false,
      text: "",
      language: null,
      error: "STT sidecar not available on this host",
    };
  }
  if (!(await fileExists(wavAbs))) {
    return { ok: false, text: "", language: null, error: "wav not found" };
  }

  // small = already cached / fast on CPU. Quality comes from decode flags in transcribe.py.
  const model =
    String(opts?.model || process.env.GUARD_STT_MODEL || "small").trim() ||
    "small";
  const timeoutMs = Math.max(30_000, opts?.timeoutMs ?? 240_000);

  return new Promise((resolve) => {
    const child = spawn(
      python!,
      [
        script!,
        "--wav",
        wavAbs,
        "--model",
        model,
        "--device",
        "cpu",
        "--compute-type",
        "int8",
      ],
      {
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: "utf-8",
          PYTHONUTF8: "1",
        },
      }
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      resolve({
        ok: false,
        text: "",
        language: null,
        error: "STT timed out",
      });
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        text: "",
        language: null,
        error: err.message,
      });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const line =
        stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.startsWith("{"))
          .pop() || "";
      if (!line) {
        resolve({
          ok: false,
          text: "",
          language: null,
          error: (stderr || "empty STT output").slice(0, 240),
        });
        return;
      }
      try {
        const parsed = JSON.parse(line) as {
          ok?: boolean;
          text?: string;
          language?: string;
          error?: string;
        };
        resolve({
          ok: !!parsed.ok,
          text: String(parsed.text || "").trim(),
          language: parsed.language ? String(parsed.language) : null,
          error: parsed.ok
            ? undefined
            : String(parsed.error || stderr || "STT failed").slice(0, 240),
        });
      } catch (err) {
        resolve({
          ok: false,
          text: "",
          language: null,
          error: err instanceof Error ? err.message : "STT JSON parse failed",
        });
      }
    });
  });
}
