/**
 * 3-pass Motion & Visual Quality Auditor for design-craft (zero forced browser downloads).
 *
 * Adapted under MIT from:
 * - pnhathuy09/phation (`audit.mjs`): 3-pass timing/trace/reduced-motion scoring & fix hints
 * - NiazMorshed2007/reanimate (`easing.ts` concepts): curve speed-CV & overshoot classification
 *
 * Pure analysis helpers (`expandTraceFrames`, `analyzeMotionFrames`, `scoreMotionReport`,
 * `classifyEasingCurve`) run offline in Node with zero browser dependency.
 * `auditMotionPage` dynamically uses `puppeteer-core` + local system Chrome when available.
 */

import fs from "node:fs";

export const MOTION_ISSUE_WEIGHTS = {
  "page-error": 25,
  "cut-in": 6,
  "cut-out": 6,
  teleport: 6,
  "opacity-pop": 4,
  "linear-move": 8,
  "linear-fade": 2,
  overshoot: 3,
  slow: 2,
  snap: 3,
  "layout-anim": 2,
  "no-response": 8,
  jank: 6,
  "jank-heavy": 12,
  "ignores-reduced-motion": 6,
  "low-contrast": 8,
  "weak-contrast": 2,
  "tiny-text": 2,
  "small-target": 3,
};

export const MOTION_ISSUE_CAPS = {
  "linear-fade": 6,
  "layout-anim": 6,
  "weak-contrast": 6,
  "tiny-text": 6,
  "small-target": 9,
  overshoot: 9,
  "opacity-pop": 12,
  "cut-in": 12,
  "cut-out": 12,
  teleport: 12,
  "linear-move": 24,
  slow: 6,
  snap: 9,
};

export const MOTION_BLOCKERS = new Set([
  "page-error",
  "linear-move",
  "low-contrast",
  "jank-heavy",
  "no-response",
]);

export const MOTION_FIX_HINTS = {
  "linear-move": "Use enter cubic-bezier(0.16, 1, 0.3, 1) or snap spring k420 c32. Linear is for ambient loops only.",
  "linear-fade": "Use fade cubic-bezier(0.4, 0, 0.2, 1) for opacity transitions.",
  teleport: "Animate transform (x/y) or layout/layoutId instead of jumping >40px in one frame.",
  "opacity-pop": "Fade smoothly over 150–220 ms using cubic-bezier(0.4, 0, 0.2, 1).",
  "cut-in": "Enter large surfaces with y 18–24 px + fade over ~400 ms on enter curve.",
  "cut-out": "Exit with fade + small move at ~0.7x enter duration.",
  overshoot: "Reduce bounce: keep overshoot <=22% (e.g. snap k420 c32).",
  slow: "Keep large moves within 700–900 ms (never >1300 ms).",
  snap: "Moves >60 px should take at least 110–300 ms.",
  "layout-anim": "Animate transform/opacity instead of width/height/top/left on large surfaces.",
  "no-response": "Provide immediate feedback on user interaction (press scale 0.96, 160 ms).",
  jank: "Reduce frame drops (>5% over 25 ms). Avoid animating blur/filter/box-shadow on large layers.",
  "jank-heavy": "Severe frame drops (>15% over 25 ms). Restrict animations to transform and opacity.",
  "ignores-reduced-motion": "Respect prefers-reduced-motion: swap motion for <=150 ms opacity fade and pause ambient loops.",
  "low-contrast": "Raise text contrast to >=4.5:1 (>=3:1 for large display text).",
  "weak-contrast": "Body text contrast is under 4.5:1.",
  "tiny-text": "Keep readable UI text >=11 px.",
  "small-target": "Increase interactive target size (>=24 px desktop, >=44 px mobile).",
  "page-error": "Fix runtime page errors before grading motion.",
};

export function findLocalChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

/**
 * Classifies a 1D motion sample sequence into `linear`, `overshoot-spring`, `ease-out`, or `ease-in-out`.
 */
export function classifyEasingCurve(values) {
  if (!Array.isArray(values) || values.length < 4) {
    return { family: "unknown", overshootRatio: 0, speedCv: 0 };
  }
  const travel = values[values.length - 1] - values[0];
  if (Math.abs(travel) < 1e-6) {
    return { family: "static", overshootRatio: 0, speedCv: 0 };
  }
  const dir = Math.sign(travel);
  const speeds = [];
  for (let i = 1; i < values.length; i += 1) {
    speeds.push(Math.abs(values[i] - values[i - 1]));
  }
  const midStart = Math.floor(speeds.length * 0.15);
  const midEnd = Math.ceil(speeds.length * 0.85);
  const mid = speeds.slice(midStart, Math.max(midStart + 1, midEnd));
  const mean = mid.reduce((a, b) => a + b, 0) / mid.length;
  const variance = mid.reduce((a, b) => a + (b - mean) ** 2, 0) / mid.length;
  const speedCv = mean > 0 ? Math.sqrt(variance) / mean : 0;
  const beyond = Math.max(0, ...values.map((v) => (v - values[values.length - 1]) * dir));
  const overshootRatio = beyond / Math.abs(travel);

  if (overshootRatio > 0.04) return { family: "overshoot-spring", overshootRatio, speedCv };
  if (speedCv < 0.07) return { family: "linear", overshootRatio, speedCv };
  const firstHalf = speeds.slice(0, Math.ceil(speeds.length / 2)).reduce((a, b) => a + b, 0);
  const secondHalf = speeds.slice(Math.ceil(speeds.length / 2)).reduce((a, b) => a + b, 0);
  if (firstHalf > secondHalf * 1.35) return { family: "ease-out", overshootRatio, speedCv };
  return { family: "ease-in-out", overshootRatio, speedCv };
}

/**
 * Expands delta-encoded `[ts, rows, scrollX, scrollY]` trace frames into page-coordinate snapshots.
 */
export function expandTraceFrames(deltas) {
  const state = new Map();
  return deltas.map(([ts, rows, sx = 0, sy = 0]) => {
    for (const r of rows) {
      if (r[1] === null) state.delete(r[0]);
      else state.set(r[0], r);
    }
    const items = [];
    for (const r of state.values()) {
      items.push(r[11] ? r : [r[0], r[1] + sx, r[2] + sy, ...r.slice(3)]);
    }
    return [ts, items];
  });
}

/**
 * Deterministic analyzer over expanded frame tracks.
 * Row layout: `[id, x, y, w, h, opacity, layoutSig, visibleArea, paints, clipPath, angleDeg, isFixed]`
 */
export function analyzeMotionFrames(frames, actFrame = -1) {
  const tracks = new Map();
  frames.forEach(([ts, els], fi) => {
    for (const [id, x, y, w, h, o, sig, va, pt, cp, ang] of els) {
      if (!tracks.has(id)) tracks.set(id, []);
      tracks.get(id).push({ fi, ts, x, y, w, h, o, sig, va, pt, cp, ang });
    }
  });
  const totalFrames = frames.length;
  const issues = [];
  let movedAfterAct = false;

  for (const [id, tr] of tracks) {
    const maxArea = Math.max(...tr.map((p) => p.w * p.h));
    if (maxArea < 16) continue;
    const first = tr[0];
    const last = tr[tr.length - 1];
    if (first.pt && first.fi > 8 && first.o > 0.9 && first.va > 6000) {
      issues.push({ k: "cut-in", el: id, ts: first.ts, d: `${Math.round(first.w)}x${Math.round(first.h)} appeared at full opacity` });
    }
    if (last.pt && last.fi < totalFrames - 2 && last.o > 0.9 && last.va > 6000) {
      issues.push({ k: "cut-out", el: id, ts: last.ts, d: `${Math.round(last.w)}x${Math.round(last.h)} vanished at full opacity` });
    }
    const sigs = new Set(tr.map((p) => p.sig).filter(Boolean));
    const smallControl = Math.max(...tr.map((p) => p.w)) <= 240 && Math.max(...tr.map((p) => p.h)) <= 80;
    if (sigs.size >= 8 && !smallControl) {
      issues.push({ k: "layout-anim", el: id, ts: first.ts, d: `inline layout property changed on ${sigs.size} frames` });
    }
    for (const ch of ["x", "y", "o"]) {
      const thr = ch === "o" ? 0.008 : 0.3;
      let i = 1;
      while (i < tr.length) {
        if (Math.abs(tr[i][ch] - tr[i - 1][ch]) <= thr || tr[i].fi !== tr[i - 1].fi + 1) {
          i += 1;
          continue;
        }
        let j = i;
        let still = 0;
        while (j < tr.length && tr[j].fi === tr[j - 1].fi + 1 && still <= 2) {
          still = Math.abs(tr[j][ch] - tr[j - 1][ch]) <= thr ? still + 1 : 0;
          j += 1;
        }
        const seg = tr.slice(i - 1, j - still);
        i = j;
        if (seg.length < 2) continue;
        const vals = seg.map((p) => p[ch]);
        const travel = vals[vals.length - 1] - vals[0];
        const dur = seg[seg.length - 1].ts - seg[0].ts;
        if (actFrame >= 0 && seg[seg.length - 1].fi > actFrame && Math.abs(travel) > (ch === "o" ? 0.1 : 3)) {
          movedAfterAct = true;
        }
        if (seg.length < 4) {
          const jump = Math.abs(travel);
          if (ch !== "o" && jump > 40) {
            issues.push({ k: "teleport", el: id, ts: seg[0].ts, d: `${ch} jumped ${Math.round(jump)}px in <4 frames` });
          } else if (ch === "o" && jump > 0.6 && maxArea > 3000) {
            issues.push({ k: "opacity-pop", el: id, ts: seg[0].ts, d: `opacity jumped ${jump.toFixed(2)} in <4 frames` });
          }
          continue;
        }
        const fit = classifyEasingCurve(vals);
        const big = ch === "o" ? Math.abs(travel) > 0.3 : Math.abs(travel) > 12;
        if (big && seg.length >= 15 && fit.family === "linear") {
          issues.push({
            k: ch === "o" ? "linear-fade" : "linear-move",
            el: id,
            ts: seg[0].ts,
            d: `${ch} moved ${ch === "o" ? travel.toFixed(2) : Math.round(travel) + "px"} linearly for ${Math.round(dur)}ms`,
          });
        }
        if (ch !== "o" && Math.abs(travel) > 16 && fit.overshootRatio > 0.22) {
          issues.push({ k: "overshoot", el: id, ts: seg[0].ts, d: `${ch} overshot ${Math.round(fit.overshootRatio * 100)}%` });
        }
        if (ch !== "o" && Math.abs(travel) > 60 && dur > 1300) {
          issues.push({ k: "slow", el: id, ts: seg[0].ts, d: `${ch} ${Math.round(travel)}px took ${Math.round(dur)}ms` });
        }
        if (ch !== "o" && Math.abs(travel) > 60 && dur < 110) {
          issues.push({ k: "snap", el: id, ts: seg[0].ts, d: `${ch} ${Math.round(travel)}px in ${Math.round(dur)}ms` });
        }
      }
    }
  }
  if (actFrame >= 0 && !movedAfterAct) {
    issues.push({ k: "no-response", el: -1, ts: 0, d: "No visible motion response detected after action" });
  }
  return { issues, movedAfterAct, trackCount: tracks.size };
}

/**
 * Scores a list of motion issues using Phation Standard weights, per-kind caps, and blocker gating.
 */
export function scoreMotionReport(issues) {
  let penalty = 0;
  const perKind = {};
  const blockers = [];
  for (const iss of issues || []) {
    const w = MOTION_ISSUE_WEIGHTS[iss.k] ?? 2;
    const cap = MOTION_ISSUE_CAPS[iss.k] ?? 25;
    const cur = perKind[iss.k] ?? 0;
    const add = Math.max(0, Math.min(w, cap - cur));
    perKind[iss.k] = cur + add;
    penalty += add;
    if (MOTION_BLOCKERS.has(iss.k)) blockers.push(iss);
  }
  const score = Math.max(0, 100 - penalty);
  const status = score >= 85 && blockers.length === 0 ? "PASS" : "FAIL";
  return {
    status,
    score,
    blockerCount: blockers.length,
    issues: (issues || []).map((iss) => ({
      ...iss,
      blocking: MOTION_BLOCKERS.has(iss.k),
      fix: MOTION_FIX_HINTS[iss.k] || "",
    })),
  };
}

/**
 * Optional live headless Chrome audit (requires `puppeteer-core` and a locally installed Chrome).
 * Fails cleanly with an explicit reason instead of downloading Chromium silently.
 */
export async function auditMotionPage(url, opts = {}) {
  const chromePath = findLocalChrome();
  if (!chromePath) {
    return {
      status: "UNAVAILABLE",
      reason: "CHROME_NOT_FOUND",
      message: "No local Chrome/Chromium executable found. Set CHROME_PATH to enable live motion audits.",
    };
  }
  let puppeteer;
  try {
    const optionalPuppeteerPkg = ["puppeteer", "core"].join("-");
    ({ default: puppeteer } = await import(/* @vite-ignore */ optionalPuppeteerPkg));
  } catch {
    return {
      status: "UNAVAILABLE",
      reason: "PUPPETEER_CORE_MISSING",
      message: "Optional dependency `puppeteer-core` is not installed. Offline trace analysis remains available via analyzeMotionFrames().",
    };
  }
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ["--force-color-profile=srgb", "--hide-scrollbars", "--no-first-run"],
  });
  try {
    const page = await browser.newPage();
    if (typeof opts.guard === "function") {
      await page.setRequestInterception(true);
      page.on("request", (req) => (opts.guard(req.url()) ? req.continue() : req.abort("blockedbyclient")));
    }
    await page.setViewport(opts.mobile ? { width: 390, height: 844, deviceScaleFactor: 2 } : { width: 1440, height: 900, deviceScaleFactor: 2 });
    const errs = [];
    page.on("pageerror", (e) => errs.push({ k: "page-error", el: -1, ts: 0, d: String(e.message).slice(0, 160) }));
    await page.goto(url, { waitUntil: "networkidle2", timeout: opts.timeoutMs ?? 25000 });
    const dts = await page.evaluate(
      () => new Promise((resolve) => {
        const samples = [];
        let last = 0;
        const step = (ts) => {
          if (last) samples.push(ts - last);
          last = ts;
          if (samples.length >= 45) resolve(samples);
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    );
    const dropped = dts.filter((d) => d > 25).length / (dts.length || 1);
    const issues = [...errs];
    if (dropped > 0.15) issues.push({ k: "jank-heavy", el: -1, ts: 0, d: `${(dropped * 100).toFixed(1)}% frames >25ms` });
    else if (dropped > 0.05) issues.push({ k: "jank", el: -1, ts: 0, d: `${(dropped * 100).toFixed(1)}% frames >25ms` });
    return { url, droppedPct: Math.round(dropped * 1000) / 10, ...scoreMotionReport(issues) };
  } finally {
    await browser.close();
  }
}
