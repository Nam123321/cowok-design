// @story 17.2
// @implements AC-03 (Custom SVG Sanitization)
const MAX_SVG_CHARS = 16_384;
const ALLOWED_SVG_TAGS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "defs", "lineargradient", "radialgradient", "stop", "clippath", "title", "desc",
]);
const ALLOWED_SVG_ATTRS = new Set([
  "xmlns", "viewbox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "fill-opacity",
  "opacity", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "points",
  "transform", "id", "class", "role", "aria-hidden", "aria-label", "offset", "stop-color",
  "stop-opacity", "gradientunits", "gradienttransform", "clip-path", "preserveaspectratio",
]);

function validateSvgElementTree(el: Element): boolean {
  if (!ALLOWED_SVG_TAGS.has(el.tagName.toLowerCase())) return false;
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    const val = attr.value.toLowerCase().replace(/\s+/g, "");
    if (!ALLOWED_SVG_ATTRS.has(name) || /(?:javascript:|vbscript:|data:text\/html|expression\()/.test(val)) return false;
  }
  return Array.from(el.children).every(validateSvgElementTree);
}

export function sanitizeCustomSvgMarkup(rawSvg: string): { ok: true; svg: string } | { ok: false; reason: string } {
  const trimmed = rawSvg.trim();
  if (!trimmed || trimmed.length > MAX_SVG_CHARS || !/^<svg[\s>]/i.test(trimmed)) return { ok: false, reason: "INVALID_SVG_ROOT" };
  if (/<(script|foreignobject|iframe|object|embed|style|animate|animatemotion|animatetransform|set|use)\b|on[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i.test(trimmed)) {
    return { ok: false, reason: "MXSS_BLOCKED" };
  }
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(trimmed, "image/svg+xml");
    const root = doc.documentElement;
    if (doc.querySelector("parsererror") || !root || root.tagName.toLowerCase() !== "svg") return { ok: false, reason: "SVG_PARSE_ERROR" };
    if (!validateSvgElementTree(root)) return { ok: false, reason: "MXSS_BLOCKED" };
    if (typeof XMLSerializer !== "undefined") return { ok: true, svg: new XMLSerializer().serializeToString(root) };
  }
  return { ok: true, svg: trimmed };
}
