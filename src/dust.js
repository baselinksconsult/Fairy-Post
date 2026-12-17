"use strict";
/* ---------- fairy dust ---------- */
const cv = document.querySelector("#fx"),
  cx = cv.getContext("2d");
let P = [];
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
const size = () => {
  cv.width = innerWidth * devicePixelRatio;
  cv.height = innerHeight * devicePixelRatio;
};
size();
addEventListener("resize", size);
const COLS = ["#C6A14E", "#E3B7C6", "#CDA6D6", "#fff3c4"];
function dust(x, y, n, sp) {
  if (calm) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28,
      v = (sp || 1) * (0.4 + Math.random() * 2.2);
    P.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - 1,
      l: 1,
      s: 1 + Math.random() * 2.6,
      c: COLS[i % 4],
    });
  }
  if (P.length === n) requestAnimationFrame(tick);
}
function tick() {
  const r = devicePixelRatio;
  cx.clearRect(0, 0, cv.width, cv.height);
  P = P.filter((p) => (p.l -= 0.018) > 0);
  for (const p of P) {
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.03;
    p.vx *= 0.98;
    cx.globalAlpha = p.l;
    cx.fillStyle = p.c;
    cx.beginPath();
    const s = p.s * r;
    cx.moveTo(p.x * r, p.y * r - s * 2);
    cx.lineTo(p.x * r + s * 0.5, p.y * r - s * 0.5);
    cx.lineTo(p.x * r + s * 2, p.y * r);
    cx.lineTo(p.x * r + s * 0.5, p.y * r + s * 0.5);
    cx.lineTo(p.x * r, p.y * r + s * 2);
    cx.lineTo(p.x * r - s * 0.5, p.y * r + s * 0.5);
    cx.lineTo(p.x * r - s * 2, p.y * r);
    cx.lineTo(p.x * r - s * 0.5, p.y * r - s * 0.5);
    cx.fill();
  }
  if (P.length) requestAnimationFrame(tick);
  else cx.clearRect(0, 0, cv.width, cv.height);
}
let lastT = 0;
addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || Date.now() - lastT < 40) return;
  lastT = Date.now();
  dust(e.clientX, e.clientY, 2, 0.3);
});
addEventListener("click", (e) => {
  if (e.target.closest(".btn,.seal")) dust(e.clientX, e.clientY, 26, 1.2);
});
