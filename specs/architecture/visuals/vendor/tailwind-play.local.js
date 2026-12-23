/**
 * I-Wish 2.0 Local Offline Tailwind Play Runtime Shim (`tailwind-play.local.js`)
 * Upstream Watchlock: `vendor:tailwind-play.local.js` -> `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js`
 *
 * Lightweight, zero-network, zero-eval browser utility CSS compiler used to:
 * 1. Fulfill `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js` during offline Playwright `file://` verification.
 * 2. Provide optional local `vendor/tailwind-play.local.js` styling without forcing any font, color, or layout template.
 */
(function (global) {
  "use strict";

  global.tailwind = global.tailwind || { config: {} };

  var PALETTE = {
    transparent: "transparent",
    current: "currentColor",
    black: "#000000",
    white: "#ffffff",
    slate: { 50: "#f8fafc", 100: "#f1f5f9", 200: "#e2e8f0", 300: "#cbd5e1", 400: "#94a3b8", 500: "#64748b", 600: "#475569", 700: "#334155", 800: "#1e293b", 900: "#0f172a", 950: "#020617" },
    gray: { 50: "#f9fafb", 100: "#f3f4f6", 200: "#e5e7eb", 300: "#d1d5db", 400: "#9ca3af", 500: "#6b7280", 600: "#4b5563", 700: "#374151", 800: "#1f2937", 900: "#111827", 950: "#030712" },
    zinc: { 50: "#fafafa", 100: "#f4f4f5", 200: "#e4e4e7", 300: "#d4d4d8", 400: "#a1a1aa", 500: "#71717a", 600: "#52525b", 700: "#3f3f46", 800: "#27272a", 900: "#18181b", 950: "#09090b" },
    neutral: { 50: "#fafafa", 100: "#f5f5f5", 200: "#e5e5e5", 300: "#d4d4d4", 400: "#a3a3a3", 500: "#737373", 600: "#525252", 700: "#404040", 800: "#262626", 900: "#171717", 950: "#0a0a0a" },
    stone: { 50: "#fafaf9", 100: "#f5f5f4", 200: "#e7e5e4", 300: "#d6d3d1", 400: "#a8a29e", 500: "#78716c", 600: "#57534e", 700: "#44403c", 800: "#292524", 900: "#1c1917", 950: "#0c0a09" },
    red: { 50: "#fef2f2", 100: "#fee2e2", 200: "#fecaca", 300: "#fca5a5", 400: "#f87171", 500: "#ef4444", 600: "#dc2626", 700: "#b91c1c", 800: "#991b1b", 900: "#7f1d1d", 950: "#450a0a" },
    amber: { 50: "#fffbeb", 100: "#fef3c7", 200: "#fde68a", 300: "#fcd34d", 400: "#fbbf24", 500: "#f59e0b", 600: "#d97706", 700: "#b45309", 800: "#92400e", 900: "#78350f", 950: "#451a03" },
    emerald: { 50: "#ecfdf5", 100: "#d1fae5", 200: "#a7f3d0", 300: "#6ee7b7", 400: "#34d399", 500: "#10b981", 600: "#059669", 700: "#047857", 800: "#065f46", 900: "#064e3b", 950: "#022c22" },
    teal: { 50: "#f0fdfa", 100: "#ccfbf1", 200: "#99f6e4", 300: "#5eead4", 400: "#2dd4bf", 500: "#14b8a6", 600: "#0d9488", 700: "#0f766e", 800: "#115e59", 900: "#134e4a", 950: "#042f2e" },
    cyan: { 50: "#ecfeff", 100: "#cffafe", 200: "#a5f3fc", 300: "#67e8f9", 400: "#22d3ee", 500: "#06b6d4", 600: "#0891b2", 700: "#0e7490", 800: "#155e75", 900: "#164e63", 950: "#083344" },
    sky: { 50: "#f0f9ff", 100: "#e0f2fe", 200: "#bae6fd", 300: "#7dd3fc", 400: "#38bdf8", 500: "#0ea5e9", 600: "#0284c7", 700: "#0369a1", 800: "#075985", 900: "#0c4a6e", 950: "#082f49" },
    blue: { 50: "#eff6ff", 100: "#dbeafe", 200: "#bfdbfe", 300: "#93c5fd", 400: "#60a5fa", 500: "#3b82f6", 600: "#2563eb", 700: "#1d4ed8", 800: "#1e40af", 900: "#1e3a8a", 950: "#172554" },
    indigo: { 50: "#eef2ff", 100: "#e0e7ff", 200: "#c7d2fe", 300: "#a5b4fc", 400: "#818cf8", 500: "#6366f1", 600: "#4f46e5", 700: "#4338ca", 800: "#3730a3", 900: "#312e81", 950: "#1e1b4b" },
    violet: { 50: "#f5f3ff", 100: "#ede9fe", 200: "#ddd6fe", 300: "#c4b5fd", 400: "#a78bfa", 500: "#8b5cf6", 600: "#7c3aed", 700: "#6d28d9", 800: "#5b21b6", 900: "#4c1d95", 950: "#2e1065" },
    orange: { 50: "#fff7ed", 100: "#ffedd5", 200: "#fed7aa", 300: "#fdba74", 400: "#fb923c", 500: "#f97316", 600: "#ea580c", 700: "#c2410c", 800: "#9a3412", 900: "#7c2d12", 950: "#431407" }
  };

  var BREAKPOINTS = { sm: "640px", md: "768px", lg: "1024px", xl: "1280px", "2xl": "1536px" };
  var STATIC_RULES = {
    block: "display:block", "inline-block": "display:inline-block", inline: "display:inline",
    flex: "display:flex", "inline-flex": "display:inline-flex", grid: "display:grid", "inline-grid": "display:inline-grid",
    hidden: "display:none", contents: "display:contents", table: "display:table",
    "flex-row": "flex-direction:row", "flex-col": "flex-direction:column", "flex-wrap": "flex-wrap:wrap", "flex-nowrap": "flex-wrap:nowrap",
    "flex-1": "flex:1 1 0%", "flex-auto": "flex:1 1 auto", "flex-none": "flex:none", "shrink-0": "flex-shrink:0", grow: "flex-grow:1",
    "items-start": "align-items:flex-start", "items-center": "align-items:center", "items-end": "align-items:flex-end", "items-baseline": "align-items:baseline", "items-stretch": "align-items:stretch",
    "justify-start": "justify-content:flex-start", "justify-center": "justify-content:center", "justify-end": "justify-content:flex-end", "justify-between": "justify-content:space-between",
    relative: "position:relative", absolute: "position:absolute", fixed: "position:fixed", sticky: "position:sticky",
    "inset-0": "inset:0px", "top-0": "top:0px", "right-0": "right:0px", "bottom-0": "bottom:0px", "left-0": "left:0px",
    "w-full": "width:100%", "w-screen": "width:100vw", "w-auto": "width:auto", "min-w-0": "min-width:0px", "min-w-full": "min-width:100%",
    "h-full": "height:100%", "h-screen": "height:100vh", "min-h-screen": "min-height:100vh", "max-w-full": "max-width:100%",
    "max-w-3xl": "max-width:48rem", "max-w-4xl": "max-width:56rem", "max-w-5xl": "max-width:64rem", "max-w-6xl": "max-width:72rem", "max-w-7xl": "max-width:80rem", "max-w-none": "max-width:none",
    "mx-auto": "margin-left:auto;margin-right:auto",
    "overflow-auto": "overflow:auto", "overflow-hidden": "overflow:hidden", "overflow-x-auto": "overflow-x:auto", "overflow-y-auto": "overflow-y:auto",
    truncate: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap", "whitespace-nowrap": "white-space:nowrap", "break-words": "overflow-wrap:break-word",
    "text-left": "text-align:left", "text-center": "text-align:center", "text-right": "text-align:right",
    "text-xs": "font-size:0.75rem;line-height:1rem", "text-sm": "font-size:0.875rem;line-height:1.25rem", "text-base": "font-size:1rem;line-height:1.5rem",
    "text-lg": "font-size:1.125rem;line-height:1.75rem", "text-xl": "font-size:1.25rem;line-height:1.75rem", "text-2xl": "font-size:1.5rem;line-height:2rem", "text-3xl": "font-size:1.875rem;line-height:2.25rem", "text-4xl": "font-size:2.25rem;line-height:2.5rem",
    "font-normal": "font-weight:400", "font-medium": "font-weight:500", "font-semibold": "font-weight:600", "font-bold": "font-weight:700", "font-extrabold": "font-weight:800",
    "font-mono": "font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace",
    uppercase: "text-transform:uppercase", capitalize: "text-transform:capitalize", italic: "font-style:italic", underline: "text-decoration-line:underline",
    "tracking-tight": "letter-spacing:-0.025em", "tracking-wide": "letter-spacing:0.025em", "tracking-wider": "letter-spacing:0.05em", "tracking-widest": "letter-spacing:0.1em",
    "leading-none": "line-height:1", "leading-tight": "line-height:1.25", "leading-snug": "line-height:1.375", "leading-normal": "line-height:1.5", "leading-relaxed": "line-height:1.625",
    border: "border-width:1px;border-style:solid", "border-0": "border-width:0px", "border-2": "border-width:2px",
    "border-t": "border-top-width:1px;border-top-style:solid", "border-b": "border-bottom-width:1px;border-bottom-style:solid", "border-l": "border-left-width:1px;border-left-style:solid", "border-r": "border-right-width:1px;border-right-style:solid",
    rounded: "border-radius:0.25rem", "rounded-md": "border-radius:0.375rem", "rounded-lg": "border-radius:0.5rem", "rounded-xl": "border-radius:0.75rem", "rounded-2xl": "border-radius:1rem", "rounded-full": "border-radius:9999px",
    "shadow-sm": "box-shadow:0 1px 2px 0 rgba(0,0,0,0.05)", shadow: "box-shadow:0 1px 3px 0 rgba(0,0,0,0.1)", "shadow-md": "box-shadow:0 4px 6px -1px rgba(0,0,0,0.1)", "shadow-lg": "box-shadow:0 10px 15px -3px rgba(0,0,0,0.1)", "shadow-xl": "box-shadow:0 20px 25px -5px rgba(0,0,0,0.15)",
    "cursor-pointer": "cursor:pointer", "select-none": "user-select:none", "transition-all": "transition:all 150ms ease", "transition-colors": "transition:color 150ms ease,background-color 150ms ease,border-color 150ms ease",
    antialiased: "-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale"
  };

  function cssEscapeIdent(str) {
    return String(str).replace(/([^a-zA-Z0-9_-])/g, "\\$1");
  }

  function resolveSpacing(val) {
    if (val === "px") return "1px";
    if (val === "0") return "0px";
    if (val === "auto") return "auto";
    if (val.charAt(0) === "[" && val.charAt(val.length - 1) === "]") {
      return val.slice(1, -1).replace(/_/g, " ");
    }
    var n = parseFloat(val);
    if (!isNaN(n)) return (n * 0.25) + "rem";
    return null;
  }

  function resolveColor(token) {
    if (!token) return null;
    var alpha = null;
    var slashIdx = token.indexOf("/");
    if (slashIdx > 0) {
      alpha = parseFloat(token.slice(slashIdx + 1)) / 100;
      token = token.slice(0, slashIdx);
    }
    if (token.charAt(0) === "[" && token.charAt(token.length - 1) === "]") {
      return token.slice(1, -1).replace(/_/g, " ");
    }
    var custom = (((global.tailwind || {}).config || {}).theme || {}).extend || {};
    var customColors = custom.colors || {};
    if (typeof customColors[token] === "string") return customColors[token];
    if (typeof PALETTE[token] === "string") return PALETTE[token];
    var dash = token.lastIndexOf("-");
    if (dash > 0) {
      var fam = token.slice(0, dash);
      var shade = token.slice(dash + 1);
      var hex = (customColors[fam] && customColors[fam][shade]) || (PALETTE[fam] && PALETTE[fam][shade]);
      if (hex) {
        if (alpha !== null && !isNaN(alpha) && hex.charAt(0) === "#" && hex.length === 7) {
          var r = parseInt(hex.slice(1, 3), 16);
          var g = parseInt(hex.slice(3, 5), 16);
          var b = parseInt(hex.slice(5, 7), 16);
          return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
        }
        return hex;
      }
    }
    return null;
  }

  function resolveDeclaration(core) {
    if (STATIC_RULES[core]) return STATIC_RULES[core];
    var m;
    if ((m = /^grid-cols-(\d+|\[.+\])$/.exec(core))) {
      return "grid-template-columns:" + (m[1].charAt(0) === "[" ? m[1].slice(1, -1).replace(/_/g, " ") : "repeat(" + m[1] + ",minmax(0,1fr))");
    }
    if ((m = /^col-span-(\d+|full)$/.exec(core))) {
      return m[1] === "full" ? "grid-column:1 / -1" : "grid-column:span " + m[1] + " / span " + m[1];
    }
    if ((m = /^(p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y)-(.+)$/.exec(core))) {
      var sp = resolveSpacing(m[2]);
      if (!sp) return null;
      var k = m[1];
      if (k === "p") return "padding:" + sp;
      if (k === "px") return "padding-left:" + sp + ";padding-right:" + sp;
      if (k === "py") return "padding-top:" + sp + ";padding-bottom:" + sp;
      if (k === "pt") return "padding-top:" + sp;
      if (k === "pr") return "padding-right:" + sp;
      if (k === "pb") return "padding-bottom:" + sp;
      if (k === "pl") return "padding-left:" + sp;
      if (k === "m") return "margin:" + sp;
      if (k === "mx") return "margin-left:" + sp + ";margin-right:" + sp;
      if (k === "my") return "margin-top:" + sp + ";margin-bottom:" + sp;
      if (k === "mt") return "margin-top:" + sp;
      if (k === "mr") return "margin-right:" + sp;
      if (k === "mb") return "margin-bottom:" + sp;
      if (k === "ml") return "margin-left:" + sp;
      if (k === "gap") return "gap:" + sp;
      if (k === "gap-x") return "column-gap:" + sp;
      if (k === "gap-y") return "row-gap:" + sp;
    }
    if ((m = /^(w|h|min-w|max-w|min-h|max-h)-(.+)$/.exec(core))) {
      var sz = m[2] === "1/2" ? "50%" : m[2] === "1/3" ? "33.333333%" : m[2] === "2/3" ? "66.666667%" : resolveSpacing(m[2]);
      if (sz) {
        var prop = { w: "width", h: "height", "min-w": "min-width", "max-w": "max-width", "min-h": "min-height", "max-h": "max-height" }[m[1]];
        return prop + ":" + sz;
      }
    }
    if ((m = /^z-(\d+|\[.+\])$/.exec(core))) {
      return "z-index:" + (m[1].charAt(0) === "[" ? m[1].slice(1, -1) : m[1]);
    }
    if ((m = /^opacity-(\d+)$/.exec(core))) {
      return "opacity:" + (parseInt(m[1], 10) / 100);
    }
    if ((m = /^(bg|text|border)-(.+)$/.exec(core))) {
      var c = resolveColor(m[2]);
      if (c) {
        if (m[1] === "bg") return "background-color:" + c;
        if (m[1] === "text") return "color:" + c;
        if (m[1] === "border") return "border-color:" + c;
      }
    }
    return null;
  }

  var emitted = {};
  var styleEl = null;

  function ensureStyleTag() {
    if (styleEl || !global.document) return styleEl;
    styleEl = global.document.getElementById("iwish-tailwind-play-local");
    if (!styleEl) {
      styleEl = global.document.createElement("style");
      styleEl.id = "iwish-tailwind-play-local";
      styleEl.textContent = "*,::before,::after{box-sizing:border-box;border-color:currentColor}body{margin:0}\n";
      (global.document.head || global.document.documentElement).appendChild(styleEl);
    }
    return styleEl;
  }

  function compileClass(cls) {
    if (!cls || emitted[cls]) return "";
    emitted[cls] = true;
    var parts = [];
    var depth = 0;
    var buf = "";
    for (var i = 0; i < cls.length; i++) {
      var ch = cls.charAt(i);
      if (ch === "[") depth++;
      if (ch === "]") depth = Math.max(0, depth - 1);
      if (ch === ":" && depth === 0) {
        parts.push(buf);
        buf = "";
      } else {
        buf += ch;
      }
    }
    parts.push(buf);
    var core = parts.pop();
    var decl = resolveDeclaration(core);
    if (!decl) return "";

    var selector = "." + cssEscapeIdent(cls);
    var media = null;
    for (var j = 0; j < parts.length; j++) {
      var mod = parts[j];
      if (BREAKPOINTS[mod]) {
        media = "@media (min-width: " + BREAKPOINTS[mod] + ")";
      } else if (mod === "dark") {
        selector = ".dark " + selector;
      } else if (mod === "hover" || mod === "focus" || mod === "active") {
        selector = selector + ":" + mod;
      }
    }
    var rule = selector + "{" + decl + "}";
    return media ? media + "{" + rule + "}" : rule;
  }

  function scanDocument() {
    if (!global.document || !global.document.querySelectorAll) return;
    var tag = ensureStyleTag();
    if (!tag) return;
    var nodes = global.document.querySelectorAll("[class]");
    var cssChunk = "";
    for (var i = 0; i < nodes.length; i++) {
      var raw = nodes[i].getAttribute("class") || "";
      var tokens = raw.trim().split(/\s+/);
      for (var k = 0; k < tokens.length; k++) {
        var r = compileClass(tokens[k]);
        if (r) cssChunk += r + "\n";
      }
    }
    if (cssChunk) tag.textContent += cssChunk;
  }

  global.tailwind.refresh = scanDocument;

  if (global.document) {
    if (global.document.readyState === "loading") {
      global.document.addEventListener("DOMContentLoaded", scanDocument);
    } else {
      scanDocument();
    }
    if (typeof global.MutationObserver === "function" && global.document.documentElement) {
      var obs = new global.MutationObserver(scanDocument);
      obs.observe(global.document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
