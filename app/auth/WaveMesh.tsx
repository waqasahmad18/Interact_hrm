"use client";

import React, { useEffect, useRef } from "react";
import styles from "./login.module.css";

const FRAME_MS = 1000 / 30;
const COLS = 72;
const ROWS = 20;

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

type Ribbon = {
  cols: number;
  rows: number;
  xs: Float32Array;
  ys: Float32Array;
  depth: Float32Array;
  fold: Float32Array;
};

function makeRibbon(cols: number, rows: number): Ribbon {
  const n = cols * rows;
  return {
    cols,
    rows,
    xs: new Float32Array(n),
    ys: new Float32Array(n),
    depth: new Float32Array(n),
    fold: new Float32Array(n),
  };
}

function paintBackground(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = "#03060d";
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(
    width * 0.58,
    height * 0.5,
    30,
    width * 0.55,
    height * 0.52,
    width * 0.48,
  );
  glow.addColorStop(0, "rgba(48, 110, 168, 0.2)");
  glow.addColorStop(1, "rgba(3, 6, 13, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < 64; i += 1) {
    const x = (((i * 149) % 997) / 997) * width;
    const y = (((i * 89) % 991) / 991) * height;
    const size = i % 8 === 0 ? 1.5 : 0.8;
    ctx.fillStyle = `rgba(186, 214, 236, ${0.1 + (i % 5) * 0.045})`;
    ctx.fillRect(x, y, size, size);
  }
}

function spineY(
  u: number,
  time: number,
  mouseX: number,
  mouseY: number,
  energy: number,
  yLift = 0,
) {
  const sweep =
    0.68
    + 0.08 * Math.sin(u * Math.PI * 1.45 + 0.1)
    + 0.04 * smoothstep(0.04, 0.26, u)
    - 0.12 * smoothstep(0.28, 0.48, u)
    - 0.34 * smoothstep(0.46, 0.78, u)
    - 0.06 * smoothstep(0.78, 1, u)
    + yLift;
  const idle = Math.sin(u * 4.2 + time * 0.34) * 0.008;
  const pull = Math.exp(-Math.pow((u - mouseX) * 3.2, 2));
  return (
    sweep
    + idle
    + pull * (mouseY - sweep) * 0.12
    + Math.sin((u - mouseX) * 12 - time * 1.8) * pull * (0.006 + energy * 0.024)
  );
}

function twistAt(u: number, time: number) {
  return (
    0.05
    + 0.18 * smoothstep(0.2, 0.4, u)
    + 1.15 * smoothstep(0.4, 0.64, u)
    - 0.22 * smoothstep(0.78, 1, u)
    + Math.sin(time * 0.2 + u * 1.5) * 0.02
  );
}

function halfWidthAt(u: number) {
  return 0.125 + 0.02 * smoothstep(0, 0.35, u) + 0.045 * smoothstep(0.55, 1, u);
}

function buildRibbon(
  ribbon: Ribbon,
  width: number,
  height: number,
  time: number,
  mouseX: number,
  mouseY: number,
  energy: number,
  yLift = 0,
  twistBoost = 0,
  widthScale = 1,
) {
  const { cols, rows, xs, ys, depth, fold } = ribbon;

  for (let c = 0; c < cols; c += 1) {
    const u = c / (cols - 1);
    const x = (-0.08 + u * 1.16) * width;
    const y = spineY(u, time, mouseX, mouseY, energy, yLift) * height;
    const yNext = spineY(Math.min(1, u + 0.012), time, mouseX, mouseY, energy, yLift) * height;
    const slope = (yNext - y) / Math.max(width * 0.012, 1);
    const twist = twistAt(u, time) + twistBoost;
    const half = halfWidthAt(u) * height * widthScale;
    const nx = -slope;
    const ny = 1;
    const nLen = Math.hypot(nx, ny) || 1;
    const baseX = nx / nLen;
    const baseY = ny / nLen;
    const dirX = baseX * Math.cos(twist) - baseY * Math.sin(twist);
    const dirY = baseX * Math.sin(twist) + baseY * Math.cos(twist);
    const foldAmt = smoothstep(0.48, 0.72, u) * (1 - smoothstep(0.86, 1, u));

    for (let r = 0; r < rows; r += 1) {
      const v = (r / (rows - 1)) * 2 - 1;
      const lip = foldAmt * Math.max(0, v) * height * 0.035;
      const i = r * cols + c;
      xs[i] = x + dirX * v * half + foldAmt * v * 10;
      ys[i] = y + dirY * v * half - lip;
      depth[i] = Math.abs(v);
      fold[i] = foldAmt * (0.45 + Math.max(0, v) * 0.55);
    }
  }
}

function drawRibbon(ctx: CanvasRenderingContext2D, ribbon: Ribbon) {
  const { cols, rows, xs, ys, depth, fold } = ribbon;

  ctx.beginPath();
  for (let c = 0; c < cols; c += 1) {
    if (c === 0) ctx.moveTo(xs[c], ys[c]);
    else ctx.lineTo(xs[c], ys[c]);
  }
  for (let c = cols - 1; c >= 0; c -= 1) {
    const i = (rows - 1) * cols + c;
    ctx.lineTo(xs[i], ys[i]);
  }
  ctx.closePath();
  ctx.fillStyle = "rgba(7, 16, 32, 0.72)";
  ctx.fill();

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.beginPath();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = "rgba(150, 196, 226, 0.42)";
  for (let c = 0; c < cols; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      const i = r * cols + c;
      if (r === 0) ctx.moveTo(xs[i], ys[i]);
      else ctx.lineTo(xs[i], ys[i]);
    }
  }
  ctx.stroke();

  ctx.beginPath();
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = "rgba(168, 210, 234, 0.5)";
  for (let r = 1; r < rows - 1; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      if (c === 0) ctx.moveTo(xs[i], ys[i]);
      else ctx.lineTo(xs[i], ys[i]);
    }
  }
  ctx.stroke();

  for (let r = 0; r < rows; r += 1) {
    let drawing = false;
    ctx.beginPath();
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      const hot = fold[i] > 0.55 || r === 0 || r === rows - 1;
      if (!hot) {
        drawing = false;
        continue;
      }
      if (!drawing) ctx.moveTo(xs[i], ys[i]);
      else ctx.lineTo(xs[i], ys[i]);
      drawing = true;
    }
    ctx.lineWidth = r === 0 || r === rows - 1 ? 1.8 : 1.35;
    ctx.strokeStyle = "rgba(226, 244, 255, 0.9)";
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = "rgba(150, 206, 236, 0.16)";
  let glow = false;
  for (let c = 0; c < cols; c += 1) {
    let best = 0;
    let bestFold = -1;
    for (let r = 0; r < rows; r += 1) {
      const i = r * cols + c;
      if (fold[i] > bestFold) {
        bestFold = fold[i];
        best = i;
      }
    }
    if (bestFold < 0.45) {
      glow = false;
      continue;
    }
    if (!glow) ctx.moveTo(xs[best], ys[best]);
    else ctx.lineTo(xs[best], ys[best]);
    glow = true;
  }
  ctx.stroke();

  void depth;
}

export function WaveMesh() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) return;

    const background = document.createElement("canvas");
    const bg = background.getContext("2d", { alpha: false });
    if (!bg) return;

    const ribbon = makeRibbon(COLS, ROWS);
    const foldRibbon = makeRibbon(COLS, ROWS);

    let frame = 0;
    let lastDraw = 0;
    let width = 0;
    let height = 0;
    let mouseX = 0.62;
    let mouseY = 0.5;
    let targetX = mouseX;
    let targetY = mouseY;
    let energy = 0;
    let lastX = mouseX;
    let lastY = mouseY;
    let running = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      background.width = width;
      background.height = height;
      paintBackground(bg, width, height);
    };

    const onMove = (event: PointerEvent) => {
      targetX = event.clientX / Math.max(window.innerWidth, 1);
      targetY = event.clientY / Math.max(window.innerHeight, 1);
      energy = clamp(energy + Math.hypot(targetX - lastX, targetY - lastY) * 6, 0, 1.3);
      lastX = targetX;
      lastY = targetY;
    };

    const slideHidden = () =>
      canvas.parentElement?.closest("[aria-hidden='true']") != null;

    const draw = (now: number) => {
      if (!running) return;
      frame = window.requestAnimationFrame(draw);
      if (document.hidden || slideHidden()) return;
      if (!reduce && now - lastDraw < FRAME_MS) return;
      lastDraw = now;

      mouseX += (targetX - mouseX) * 0.12;
      mouseY += (targetY - mouseY) * 0.12;
      energy *= 0.9;

      ctx.drawImage(background, 0, 0);
      const time = reduce ? 0.8 : now * 0.001;
      buildRibbon(foldRibbon, width, height, time, mouseX, mouseY, energy, -0.11, 0.55, 0.78);
      buildRibbon(ribbon, width, height, time, mouseX, mouseY, energy);
      drawRibbon(ctx, foldRibbon);
      drawRibbon(ctx, ribbon);

      if (reduce) {
        running = false;
        window.cancelAnimationFrame(frame);
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !reduce && running) lastDraw = 0;
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    frame = window.requestAnimationFrame(draw);

    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={canvasRef} className={styles.waveCanvas} aria-hidden />;
}
