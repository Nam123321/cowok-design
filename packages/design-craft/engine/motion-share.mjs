/**
 * Human-readable tuned motion parameter codec (MIT-adapted from pnhathuy09/phation share.mjs).
 * Encodes only deltas from defaults:
 *   spring -> s<stiffness>_<damping>_<mass>   (e.g. s420_32_1)
 *   curve  -> b<x1>_<y1>_<x2>_<y2>            (e.g. b0.16_1_0.3_1)
 *   number -> plain number                    (e.g. 450)
 */

const parseNum = (raw) => {
  const s = String(raw ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function encodeMotionValue(value) {
  if (Array.isArray(value)) return `b${value.join("_")}`;
  if (value && typeof value === "object") {
    return `s${value.stiffness}_${value.damping}_${value.mass ?? 1}`;
  }
  return String(value);
}

export function decodeMotionValue(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (s[0] === "s") {
    const parts = s.slice(1).split("_").map(parseNum);
    if (parts.length < 2 || parts[0] === null || parts[1] === null) return null;
    return { stiffness: parts[0], damping: parts[1], mass: parts[2] ?? 1 };
  }
  if (s[0] === "b") {
    const parts = s.slice(1).split("_").map(parseNum);
    return parts.length === 4 && parts.every((x) => x !== null) ? parts : null;
  }
  return parseNum(s);
}

export function encodeMotionValues(values, defaults = {}) {
  const q = new URLSearchParams();
  for (const [key, val] of Object.entries(values || {})) {
    if (!/^\w+$/.test(key)) continue;
    if (!isSame(val, defaults[key])) {
      q.set(key, encodeMotionValue(val));
    }
  }
  return q.toString().replace(/%2C/g, ",");
}

export function decodeMotionValues(input) {
  let q;
  if (input instanceof URLSearchParams) {
    q = input;
  } else {
    const s = String(input ?? "").trim();
    try {
      q = new URL(s).searchParams;
    } catch {
      q = new URLSearchParams(s.includes("?") ? s.slice(s.indexOf("?") + 1) : s);
    }
  }
  const out = {};
  for (const [key, raw] of q.entries()) {
    if (!/^\w+$/.test(key)) continue;
    const val = decodeMotionValue(raw);
    if (val !== null) out[key] = val;
  }
  return out;
}

function toMotionLiteral(value) {
  if (Array.isArray(value)) return `[${value.join(", ")}]`;
  if (value && typeof value === "object") {
    return `{ type: 'spring', stiffness: ${value.stiffness}, damping: ${value.damping}, mass: ${value.mass} }`;
  }
  return String(value);
}

/**
 * Updates single-line properties inside an `export const MOTION = { ... }` block.
 * Preserves trailing inline comments and reports applied vs skipped keys.
 */
export function applyMotionValues(code, values, note) {
  const start = code.search(/^export const MOTION = \{/m);
  if (start < 0) return { code, applied: [], skipped: Object.keys(values || {}) };
  const end = code.indexOf("\n}", start);
  if (end < 0) return { code, applied: [], skipped: Object.keys(values || {}) };
  let block = code.slice(start, end);
  const applied = [];
  const skipped = [];
  for (const [key, val] of Object.entries(values || {})) {
    if (!/^\w+$/.test(key)) {
      skipped.push(key);
      continue;
    }
    const re = new RegExp(`^(\\s+${key}: )(.+?)(,[ \\t]*(//.*)?)$`, "m");
    if (re.test(block)) {
      block = block.replace(re, (_, prefix, _prev, suffix) => prefix + toMotionLiteral(val) + suffix);
      applied.push(key);
    } else {
      skipped.push(key);
    }
  }
  const header = note && applied.length ? `// ${note}\n` : "";
  return {
    code: code.slice(0, start) + header + block + code.slice(end),
    applied,
    skipped,
  };
}
