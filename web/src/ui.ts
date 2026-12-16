import { createElement, type IconNode } from "lucide";

export function icon(shape: IconNode): string {
  return createElement(shape, { width: 18, height: 18, "stroke-width": 1.8, "aria-hidden": "true" })
    .outerHTML;
}

export function esc(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

export function fmtRate(v: number): string {
  return v === 0 ? "0" : v.toFixed(v < 0.1 ? 2 : 1);
}

export function chart(canvas: HTMLCanvasElement, series: number[]): void {
  const ctx = canvas.getContext("2d")!;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  let max = 1;
  for (const v of series) max = Math.max(max, v);
  ctx.beginPath();
  series.forEach((v, i) =>
    ctx.lineTo((i * w) / Math.max(1, series.length - 1), h - 4 - (v / max) * (h - 9)),
  );
  ctx.strokeStyle = "#2451eb";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, "#2451eb50");
  gradient.addColorStop(1, "#2451eb05");
  ctx.fillStyle = gradient;
  ctx.fill();
}
