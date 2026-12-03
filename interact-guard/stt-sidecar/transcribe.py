#!/usr/bin/env python3
"""
Interact Guard — offline speech-to-text sidecar (faster-whisper).

Office audio is EN / Urdu / Hindi. Output is always English text
(Whisper task=translate). Default model is small (fast CPU). Anti-loop
decode + phrase collapse keep hi/ur→en clean without a huge model download.

Usage:
  python transcribe.py --wav path/to/clip.wav [--model small] [--device cpu]

Stdout (JSON only):
  {"ok": true, "text": "...", "language": "en", "source_language": "hi", ...}
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import Counter

ALLOWED_LANGS = ("en", "ur", "hi")
HALLUCINATION_RE = re.compile(
    r"(please subscribe|thanks for watching|thank you for watching|"
    r"like and subscribe|click the bell|subtitles by|www\.|http)",
    re.I,
)
SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")


def emit(payload: dict) -> None:
    """Write JSON to stdout as UTF-8. Windows cp1252 consoles break on Urdu/Hindi."""
    line = json.dumps(payload, ensure_ascii=False) + "\n"
    try:
        sys.stdout.buffer.write(line.encode("utf-8"))
        sys.stdout.buffer.flush()
    except Exception:
        sys.stdout.write(json.dumps(payload, ensure_ascii=True) + "\n")
        sys.stdout.flush()


def normalize_phrase(s: str) -> str:
    s = re.sub(r"[^a-z0-9\s]+", "", (s or "").lower())
    return re.sub(r"\s+", " ", s).strip()


def collapse_repeated_text(text: str) -> str:
    """
    Whisper often loops one short sentence. Collapse consecutive duplicate
    sentences and repeated mid-string phrases.
    """
    text = re.sub(r"\s+", " ", (text or "").strip())
    if not text:
        return text

    sentences = [p.strip() for p in SENTENCE_SPLIT_RE.split(text) if p and p.strip()]
    kept: list[str] = []
    for sent in sentences:
        n = normalize_phrase(sent)
        if not n:
            continue
        skip = False
        for j in range(max(0, len(kept) - 3), len(kept)):
            pn = normalize_phrase(kept[j])
            if not pn:
                continue
            if n == pn:
                skip = True
                break
            # Short loop of a longer earlier sentence.
            if len(n.split()) >= 4 and (n in pn or pn.endswith(n) or pn in n):
                if len(n) <= len(pn):
                    skip = True
                    break
                kept[j] = sent
                skip = True
                break
        if skip:
            continue
        kept.append(sent)

    joined = " ".join(kept).strip()
    if not joined:
        return text

    words = joined.split()
    if len(words) >= 12:
        for win in range(min(12, len(words) // 3), 3, -1):
            i = 0
            out_words: list[str] = []
            while i < len(words):
                chunk = words[i : i + win]
                if len(chunk) < win:
                    out_words.extend(words[i:])
                    break
                reps = 1
                while words[i + reps * win : i + (reps + 1) * win] == chunk:
                    reps += 1
                out_words.extend(chunk)
                i += reps * win
            if len(out_words) < len(words):
                words = out_words
                break
        joined = " ".join(words)

    return joined.strip()


def language_probs(model, wav: str) -> dict[str, float]:
    try:
        from faster_whisper.audio import decode_audio

        audio = decode_audio(wav, sampling_rate=16000)
        detected = model.detect_language(audio)
        probs: dict[str, float] = {}
        if isinstance(detected, tuple) and len(detected) >= 3 and detected[2]:
            for item in detected[2]:
                if isinstance(item, (list, tuple)) and len(item) >= 2:
                    probs[str(item[0])] = float(item[1])
        return probs
    except Exception:
        return {}


def candidate_source_langs(probs: dict[str, float]) -> list[str]:
    """
    Pick source languages for translate→English.
    Wrong source lang (e.g. en on Hindi speech) causes broken / looped English.
    Prefer ur/hi for office South-Asian speech; always try near-ties.
    """
    scored = [(code, float(probs.get(code, 0.0) or 0.0)) for code in ALLOWED_LANGS]
    scored.sort(key=lambda x: x[1], reverse=True)
    top_code, top_p = scored[0]
    cands: list[str] = [top_code]

    # Near-ties among allowed langs
    for code, p in scored[1:]:
        if p >= max(0.12, top_p - 0.10) and code not in cands:
            cands.append(code)

    ur_p = float(probs.get("ur", 0.0) or 0.0)
    hi_p = float(probs.get("hi", 0.0) or 0.0)
    en_p = float(probs.get("en", 0.0) or 0.0)

    # Office clips: if either South-Asian looks plausible, try both.
    if ur_p >= 0.15 or hi_p >= 0.15:
        for code in ("ur", "hi"):
            if float(probs.get(code, 0.0) or 0.0) >= 0.12 and code not in cands:
                cands.append(code)

    # Low-confidence English top → still try ur/hi (common mis-detect).
    if top_code == "en" and en_p < 0.55:
        for code in ("ur", "hi"):
            if code not in cands:
                cands.append(code)

    # Cap at 3 runs (cost); keep best-first order.
    out: list[str] = []
    for c in cands:
        if c not in out:
            out.append(c)
        if len(out) >= 3:
            break
    return out or ["en"]


def score_transcript(text: str, avg_logprobs: list[float]) -> float:
    text = (text or "").strip()
    if not text:
        return -99.0
    words = text.lower().split()
    n = max(1, len(words))
    uniq = len(set(words)) / n
    rep_pen = 0.0
    if n >= 8:
        common = Counter(words).most_common(1)[0][1] / n
        if common > 0.30:
            rep_pen -= 2.5
    sents = [normalize_phrase(p) for p in SENTENCE_SPLIT_RE.split(text) if p.strip()]
    if len(sents) >= 2:
        dup = sum(1 for i in range(1, len(sents)) if sents[i] and sents[i] == sents[i - 1])
        if dup:
            rep_pen -= 2.5 * dup
        # Same short sentence appearing non-consecutively
        counts = Counter(s for s in sents if len(s.split()) >= 4)
        for _, c in counts.most_common(2):
            if c >= 2:
                rep_pen -= 2.0 * (c - 1)
    hall = -4.0 if HALLUCINATION_RE.search(text) else 0.0
    lp = sum(avg_logprobs) / len(avg_logprobs) if avg_logprobs else -1.0
    # Prefer real content, not endless loops
    len_bonus = min(2.0, n / 16.0) if uniq >= 0.45 else min(0.5, n / 40.0)
    return lp + (uniq * 2.0) + hall + len_bonus + rep_pen


def transcribe_english(model, wav: str, source_lang: str, task: str):
    segments, info = model.transcribe(
        wav,
        language=source_lang,
        task=task,
        vad_filter=True,
        vad_parameters={
            "min_silence_duration_ms": 400,
            "speech_pad_ms": 280,
        },
        beam_size=8,
        best_of=5,
        patience=1.2,
        temperature=0.0,
        # Default True makes Whisper loop one short phrase forever.
        condition_on_previous_text=False,
        compression_ratio_threshold=2.0,
        log_prob_threshold=-0.9,
        no_speech_threshold=0.55,
        without_timestamps=True,
        initial_prompt=(
            "Clear English translation of office speech. "
            "Write each sentence only once. Do not invent words."
        ),
    )
    parts: list[str] = []
    lps: list[float] = []
    prev_norm = ""
    for seg in segments:
        t = (seg.text or "").strip()
        if not t:
            continue
        # Drop no-speech / very low-confidence segments
        try:
            if seg.no_speech_prob is not None and float(seg.no_speech_prob) > 0.75:
                continue
        except Exception:
            pass
        n = normalize_phrase(t)
        if n and n == prev_norm:
            continue
        parts.append(t)
        prev_norm = n
        try:
            if seg.avg_logprob is not None:
                lps.append(float(seg.avg_logprob))
        except Exception:
            pass
    text = collapse_repeated_text(" ".join(parts))
    return text, info, score_transcript(text, lps)


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
        sys.stderr.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass

    parser = argparse.ArgumentParser(description="Offline Whisper STT for Interact Guard")
    parser.add_argument("--wav", required=True, help="Path to WAV / audio file")
    parser.add_argument(
        "--model",
        default="small",
        help="Whisper model size (default: small — fast; use medium only if pre-cached)",
    )
    parser.add_argument("--device", default="cpu", choices=("cpu", "cuda"), help="Inference device")
    parser.add_argument(
        "--compute-type",
        default="int8",
        help="faster-whisper compute type (cpu: int8, cuda: float16)",
    )
    parser.add_argument(
        "--task",
        default="translate",
        choices=("translate", "transcribe"),
        help="translate=always English text (default); transcribe=source script",
    )
    args = parser.parse_args()

    wav = args.wav
    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001
        emit({"ok": False, "error": f"faster-whisper import failed: {exc}"})
        return 2

    t0 = time.time()
    try:
        model = WhisperModel(
            args.model,
            device=args.device,
            compute_type=args.compute_type if args.device == "cpu" else "float16",
        )
        probs = language_probs(model, wav)
        candidates = candidate_source_langs(probs)

        best_text = ""
        best_source = candidates[0]
        best_score = -999.0
        best_info = None
        for lang in candidates:
            text, info, score = transcribe_english(model, wav, lang, args.task)
            if score > best_score:
                best_score = score
                best_text = text
                best_source = lang
                best_info = info

        best_text = collapse_repeated_text(best_text)

        out_lang = "en" if args.task == "translate" else (
            getattr(best_info, "language", None) if best_info else best_source
        ) or best_source
        out = {
            "ok": True,
            "text": best_text,
            "language": out_lang,
            "source_language": best_source,
            "source_language_probability": round(float(probs.get(best_source, 0.0) or 0.0), 4),
            "language_probability": getattr(best_info, "language_probability", None) if best_info else None,
            "duration_sec": round(time.time() - t0, 2),
            "model": args.model,
            "task": args.task,
            "candidates": candidates,
            "score": round(best_score, 3),
        }
        emit(out)
        return 0
    except Exception as exc:  # noqa: BLE001
        emit({"ok": False, "error": str(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
