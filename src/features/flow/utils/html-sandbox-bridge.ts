// @story 04.5, 05.1, 17.2
// @implements AC-01, AC-02, AC-03, AC-04 (128-bit CSPRNG bootSecret, Multi-FX 5-Channel & 24 MIT Micro-Interactions Runtime Bridge)
import {
  NONCE_SAFE_RE,
  computeArtifactSha256,
  computeArtifactSha256Sync,
  generateBootSecret,
  generateEpochNonce,
  safeInlineJson,
  type BridgeScriptOptions,
  type SandboxSubStateLabels,
} from "./html-sandbox-crypto";
import { buildDomAndPatchSnippets } from "./html-sandbox-dom-snippets";
import { buildBridgeListenersSnippet } from "./html-sandbox-listeners";
import { SUBSTATE_TEXT_ALIASES } from "./app-shell-preview-dom";

export {
  computeArtifactSha256,
  computeArtifactSha256Sync,
  generateBootSecret,
  generateEpochNonce,
  type BridgeScriptOptions,
  type SandboxSubStateLabels,
};

const EDIT_PLANE_EXTENSION_CSS: readonly string[] = [
  "[data-cowok-fx-composed='1']{background-image:var(--fx-bg-layer,none);box-shadow:var(--fx-ring-shadow,0 0 0 0 transparent),var(--fx-elev-shadow,0 0 0 0 transparent);animation:var(--fx-anim,none);transition-duration:var(--cowok-fx-speed,480ms);transition-timing-function:var(--cowok-fx-ease,cubic-bezier(.16,1,.3,1));transition-delay:var(--cowok-fx-delay,0ms)}",
  "[data-cowok-fx-composed='1'][data-cowok-fx-has-transform='1']{transform:var(--fx-transform)}",
  "[data-cowok-flow='carousel-x']{display:flex!important;overflow-x:auto!important;scroll-snap-type:x mandatory;gap:12px}",
  "[data-cowok-flow='carousel-x']>*{scroll-snap-align:start;flex:0 0 auto}",
  "[data-cowok-flow='marquee-x']{overflow:hidden!important}",
  "[data-cowok-flow='marquee-x']:focus-within,[data-cowok-flow='marquee-x'][data-cowok-editing='true']{animation-play-state:paused!important}",
  "[data-cowok-flow='sticky-stack-y']>*{position:sticky;top:16px}",
  "[data-cowok-micro]{transition:transform 220ms cubic-bezier(.16,1,.3,1),box-shadow 220ms ease,opacity 220ms ease}",
  "[data-cowok-micro='tactile-press']:active{transform:scale(var(--cowok-press-scale,0.97))}",
  "[data-cowok-micro='validation-shake'][data-micro-active='true']{animation:cowok-micro-shake 320ms ease}",
  "[data-cowok-micro='delta-flash-up'],[data-cowok-micro='delta-flash-down']{animation:cowok-micro-pulse 1.8s ease-in-out infinite}",
  "[data-cowok-micro='text-shimmer']{background-size:200% 100%;animation:cowok-micro-shimmer 2.2s linear infinite}",
  "[data-cowok-icon-anim='arrow-nudge']:hover svg{transform:translateX(3px);transition:transform 180ms ease}",
  "[data-cowok-icon-anim='sparkle-pop']:hover svg{transform:scale(1.12);transition:transform 180ms cubic-bezier(.34,1.56,.64,1)}",
  "[data-cowok-icon-anim='bell-ring']:hover svg{animation:cowok-micro-shake 340ms ease}",
  "[data-cowok-icon-anim='refresh-spin']:hover svg{transform:rotate(180deg);transition:transform 460ms ease}",
  "[data-cowok-icon-anim='heart-pulse']:hover svg{animation:cowok-micro-pulse 380ms ease}",
  "@keyframes cowok-micro-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}",
  "@keyframes cowok-micro-pulse{0%,100%{opacity:1}50%{opacity:.72}}",
  "@keyframes cowok-micro-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}",
  "@keyframes cowok-border-beam-kf{0%,100%{box-shadow:0 0 0 1px color-mix(in srgb,var(--action-primary,#3b82f6) 35%,transparent)}50%{box-shadow:0 0 0 2px var(--action-primary,#3b82f6),0 0 18px color-mix(in srgb,var(--action-primary,#3b82f6) 35%,transparent)}}",
  "@keyframes cowok-aurora-drift{0%,100%{background-position:0% 50%}50%{background-position:100% 50%}}",
  "@keyframes cowok-orbital-spin{from{box-shadow:0 0 0 1px var(--action-primary,#3b82f6),4px 0 12px color-mix(in srgb,var(--action-primary,#3b82f6) 28%,transparent)}to{box-shadow:0 0 0 1px var(--action-primary,#3b82f6),-4px 0 12px color-mix(in srgb,var(--action-primary,#3b82f6) 28%,transparent)}}",
  "[data-cowok-fx-ids~='hover-lift']{transition:transform 200ms cubic-bezier(.16,1,.3,1),box-shadow 200ms ease}",
  "[data-cowok-fx-ids~='hover-lift']:hover{transform:translateY(-4px);box-shadow:0 12px 24px -8px rgba(0,0,0,.22)}",
  "[data-cowok-fx-ids~='card-dock-zoom']{transition:transform 200ms cubic-bezier(.16,1,.3,1)}",
  "[data-cowok-fx-ids~='card-dock-zoom']:hover{transform:scale(1.03)}",
  "[data-cowok-fx-ids~='underline-slide']:hover{text-decoration:underline;text-underline-offset:4px}",
  "[data-cowok-fx-ids~='border-beam']{animation:cowok-border-beam-kf var(--cowok-beam-dur,3.2s) ease-in-out infinite}",
  "[data-cowok-fx-ids~='shimmer-sweep']{background-image:linear-gradient(110deg,transparent 25%,color-mix(in srgb,var(--action-primary,#3b82f6) 14%,transparent) 50%,transparent 75%);background-size:200% 100%;animation:cowok-micro-shimmer var(--cowok-shimmer-dur,2.4s) linear infinite}",
  "[data-cowok-fx-ids~='focus-ring-pulse']:focus-visible,[data-cowok-fx-ids~='focus-ring-pulse']:hover{outline:2px solid var(--action-primary,#3b82f6);outline-offset:2px}",
  "[data-cowok-fx-ids~='glass-refract']{backdrop-filter:blur(var(--cowok-glass-blur,12px));box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 8px 24px -10px rgba(0,0,0,.2)}",
  "[data-cowok-fx-ids~='blur-fade-in']{animation:cowok-micro-pulse var(--cowok-fx-dur,520ms) ease-out 1}",
  "[data-cowok-fx-ids~='clip-wipe-x']{animation:cowok-micro-pulse var(--cowok-fx-dur,560ms) ease-out 1}",
  "[data-cowok-fx-ids~='aurora'],[data-cowok-fx-ids~='mesh-gradient-drift']{background-image:radial-gradient(circle at 20% 20%,color-mix(in srgb,var(--action-primary,#3b82f6) 20%,transparent),transparent 55%),radial-gradient(circle at 80% 70%,color-mix(in srgb,var(--agent-accent,#f97316) 18%,transparent),transparent 55%);background-size:160% 160%;animation:cowok-aurora-drift 8s ease infinite}",
  "[data-cowok-fx-ids~='dot-grid-pulse']{background-image:radial-gradient(color-mix(in srgb,var(--action-primary,#3b82f6) 28%,transparent) 1px,transparent 1px);background-size:16px 16px}",
  "[data-cowok-fx-ids~='orbital-ring'],[data-cowok-fx-ids~='radar-sweep']{animation:cowok-orbital-spin 3.6s ease-in-out infinite alternate}",
  "[data-cowok-fx-ids~='particles'],[data-cowok-fx-ids~='constellation']{background-image:radial-gradient(color-mix(in srgb,var(--action-primary,#3b82f6) 34%,transparent) 1.5px,transparent 1.5px),radial-gradient(color-mix(in srgb,var(--agent-accent,#f97316) 28%,transparent) 1px,transparent 1px);background-size:24px 24px,18px 18px;background-position:0 0,9px 9px}",
  "[data-cowok-fx-ids~='micro-ripple-confirm']:active{box-shadow:0 0 0 6px color-mix(in srgb,var(--action-primary,#3b82f6) 28%,transparent)}",
  "[data-cowok-fx-ids~='micro-odometer-number-roll'],[data-cowok-fx-ids~='micro-progress-bar-spring']{font-variant-numeric:tabular-nums;transition:transform 260ms cubic-bezier(.16,1,.3,1),box-shadow 260ms ease}",
  "[data-cowok-fx-ids~='micro-toast-stack-glide'],[data-cowok-fx-ids~='micro-badge-status-ping'],[data-cowok-fx-ids~='micro-loading-dots-wave']{animation:cowok-micro-pulse 1.8s ease-in-out infinite}",
  "[data-cowok-fx-ids~='micro-spring-switch'],[data-cowok-fx-ids~='micro-segmented-pill'],[data-cowok-fx-ids~='micro-magnetic-cta']{transition:transform 220ms cubic-bezier(.34,1.56,.64,1),background-color 200ms ease}",
  "[data-cowok-fx-ids~='micro-magnetic-cta']:hover,[data-cowok-fx-ids~='micro-like-burst']:active{transform:scale(1.03)}",
  "[data-cowok-fx-ids~='micro-focus-glow-input']:focus-within,[data-cowok-fx-ids~='micro-focus-glow-input']:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--action-primary,#3b82f6) 28%,transparent);outline:none}",
  "[data-cowok-fx-ids~='micro-confetti-burst']:active,[data-cowok-fx-ids~='micro-copy-tooltip-snap']:active{box-shadow:0 0 0 5px color-mix(in srgb,var(--state-success,#10b981) 30%,transparent)}",
  "@media (prefers-reduced-motion:reduce){[data-cowok-fx-composed],[data-cowok-micro],[data-cowok-icon-anim],[data-cowok-flow]{animation:none!important;transition:none!important;transform:none!important}}",
  "@media print{[data-cowok-flow='sticky-stack-y']>*{position:static!important}[data-cowok-flow='marquee-x']{overflow:visible!important}}",
];

function buildEditPlaneStyleSnippet(): string {
  const cssLiteral = safeInlineJson(EDIT_PLANE_EXTENSION_CSS.join("\n"));
  return `  function ensureEditPlaneStyleTag() {
    if (!document.head || document.head.querySelector("style[data-cowok-editplane-css='1']")) return;
    var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || "";
    var st = document.createElement("style");
    st.setAttribute("data-cowok-editplane-css", "1");
    if (activeNonce) { st.setAttribute("nonce", activeNonce); st.nonce = activeNonce; }
    st.textContent = ${cssLiteral};
    document.head.appendChild(st);
  }`;
}

function buildApplyStylePatchSnippet(): string {
  return `  function applyStylePatchToTarget(target, stylePatch) {
    if (!stylePatch || typeof stylePatch !== "object") return;
    Object.keys(stylePatch).forEach(function(key) {
      var val = String(stylePatch[key] || "").trim();
      if (!val || val.length > 160 || !sanitizeCss(val, true)) return;
      if (key.indexOf("--") === 0 && /^--[a-zA-Z0-9_-]{1,64}$/.test(key)) target.style.setProperty(key, val);
      else if (/^[a-zA-Z]{2,32}$/.test(key)) target.style[key] = val;
    });
  }`;
}

function buildReplayFxAnimationSnippet(): string {
  return `  function replayFxRevealIfNeeded(target, frame) {
    var ENTRANCE_REVEAL_KINDS = { "reveal": 1, "reveal-up": 1, "reveal-left": 1, "reveal-right": 1, "scale-in": 1, "stagger": 1, "char-blur-reveal": 1, "mask-gradient-sweep": 1, "seeded-tile-dissolve": 1, "canvas-destination-out-wipe": 1 };
    if (!Array.isArray(frame.fxStack)) return;
    var activeKind = target.getAttribute("data-cowok-motion") || "";
    if (!ENTRANCE_REVEAL_KINDS[activeKind] || !target.classList) return;
    var reduced = (document.documentElement && document.documentElement.getAttribute("data-cowok-reduced-motion") === "true") || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (reduced) { target.removeAttribute("data-cowok-replaying"); target.classList.add("cowok-in-view"); return; }
    target.setAttribute("data-cowok-replaying", "1");
    target.classList.remove("cowok-in-view");
    void target.offsetWidth;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(function() { requestAnimationFrame(function() { target.removeAttribute("data-cowok-replaying"); target.classList.add("cowok-in-view"); }); });
    } else {
      setTimeout(function() { target.removeAttribute("data-cowok-replaying"); target.classList.add("cowok-in-view"); }, 32);
    }
  }`;
}

function buildApplyFxStackSnippet(): string {
  return `  function applyFxStackToTarget(target, frame) {
    if (Array.isArray(frame.fxStack)) {
      target.setAttribute("data-cowok-fx-composed", frame.fxStack.length > 0 ? "1" : "0");
      var fxIds = [], motions = [], micros = [], iconAnims = [], hasTransform = false;
      frame.fxStack.forEach(function(item) {
        if (!item || typeof item !== "object") return;
        if (item.fxId) fxIds.push(String(item.fxId));
        if (item.motionAttr) motions.push(String(item.motionAttr));
        if (item.microAttr) micros.push(String(item.microAttr));
        if (item.iconAnimAttr) iconAnims.push(String(item.iconAnimAttr));
        if (item.cssVars && typeof item.cssVars === "object") {
          Object.keys(item.cssVars).forEach(function(vk) {
            var vv = String(item.cssVars[vk] || "").trim();
            if (vk === "--fx-transform" && vv && vv.toLowerCase() !== "none") hasTransform = true;
            if (/^--(?:fx|cowok)-[a-zA-Z0-9_-]{1,48}$/.test(vk) && vv && sanitizeCss(vv)) target.style.setProperty(vk, vv);
          });
        }
      });
      if (fxIds.length) target.setAttribute("data-cowok-fx-ids", fxIds.join(" ")); else target.removeAttribute("data-cowok-fx-ids");
      if (hasTransform) target.setAttribute("data-cowok-fx-has-transform", "1"); else target.removeAttribute("data-cowok-fx-has-transform");
      if (motions.length) target.setAttribute("data-cowok-motion", motions[0]); else target.removeAttribute("data-cowok-motion");
      if (micros.length) target.setAttribute("data-cowok-micro", micros[0]); else target.removeAttribute("data-cowok-micro");
      if (iconAnims.length) target.setAttribute("data-cowok-icon-anim", iconAnims[0]); else target.removeAttribute("data-cowok-icon-anim");
    }
    if (typeof frame.speedMs === "number") target.style.setProperty("--cowok-fx-speed", Math.max(80, Math.min(1200, frame.speedMs)) + "ms");
    if (typeof frame.staggerDelayMs === "number") { target.setAttribute("data-cowok-delay", String(frame.staggerDelayMs)); target.style.setProperty("--cowok-fx-delay", Math.max(0, Math.min(800, frame.staggerDelayMs)) + "ms"); }
    if (typeof frame.easingPreset === "string") {
      var easeMap = { snappy: "cubic-bezier(.2,0,0,1)", spring: "cubic-bezier(.34,1.56,.64,1)", cinematic: "cubic-bezier(.16,1,.3,1)" };
      target.style.setProperty("--cowok-fx-ease", easeMap[frame.easingPreset] || easeMap.cinematic);
    }
    replayFxRevealIfNeeded(target, frame);
  }`;
}

function buildStyleAndFxHelpersSnippet(): string {
  return [
    buildApplyStylePatchSnippet(),
    buildReplayFxAnimationSnippet(),
    buildApplyFxStackSnippet(),
  ].join("\n");
}

function buildIconPatchHelperSnippet(): string {
  return `  function applyIconPatchToTarget(target, iconPatch) {
    if (!iconPatch || typeof iconPatch !== "object") return;
    if (typeof iconPatch.name === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(iconPatch.name)) {
      target.setAttribute("data-cowok-icon", iconPatch.name);
      var useEl = target.querySelector ? target.querySelector("svg use") : null;
      if (useEl) useEl.setAttribute("href", "#icon-" + iconPatch.name);
    }
    if (typeof iconPatch.brandAssetSlot === "string" && /^(light|dark|monochrome)$/.test(iconPatch.brandAssetSlot)) target.setAttribute("data-cowok-brand-slot", iconPatch.brandAssetSlot);
    if (typeof iconPatch.colorToken === "string" && sanitizeCss(iconPatch.colorToken, true)) target.style.color = iconPatch.colorToken;
    if (typeof iconPatch.customSvg === "string" && typeof DOMParser === "function") {
      var rawSvg = iconPatch.customSvg.trim();
      if (rawSvg.length > 0 && rawSvg.length <= 16384 && /^<svg[\\s>]/i.test(rawSvg) && !/<(script|foreignobject|iframe|object|embed|style|use|animate|set|feimage)\\b|on[a-z]+\\s*=|javascript:/i.test(rawSvg)) {
        var doc = new DOMParser().parseFromString(rawSvg, "image/svg+xml");
        if (!doc.querySelector("parsererror") && doc.documentElement && doc.documentElement.tagName.toLowerCase() === "svg") {
          var imported = document.importNode(doc.documentElement, true);
          var SAFE_SVG_TAGS = /^(svg|g|path|circle|ellipse|rect|line|polyline|polygon|defs|clippath|lineargradient|radialgradient|stop|title|desc)$/i;
          var svgAll = [imported].concat(Array.from(imported.querySelectorAll("*")));
          svgAll.forEach(function(node) {
            if (!SAFE_SVG_TAGS.test(node.tagName || "")) { if (node !== imported && node.parentNode) node.parentNode.removeChild(node); return; }
            Array.from(node.attributes).forEach(function(a) {
              var an = a.name.trim().toLowerCase();
              if (/^on/i.test(an) || an === "href" || an === "xlink:href" || an === "style" || an === "srcdoc" || hasBadUrlScheme(a.value)) node.removeAttribute(a.name);
            });
          });
          if (typeof sanitizeDomTreeAttrs === "function") sanitizeDomTreeAttrs(imported, null);
          if (typeof iconPatch.size === "number") { var px = Math.max(12, Math.min(96, Math.round(iconPatch.size))); imported.setAttribute("width", String(px)); imported.setAttribute("height", String(px)); }
          var existingSvg = target.tagName && target.tagName.toLowerCase() === "svg" ? target : (target.querySelector ? target.querySelector("svg") : null);
          if (existingSvg && existingSvg !== target && existingSvg.parentNode) existingSvg.parentNode.replaceChild(imported, existingSvg);
          else if (target.tagName && target.tagName.toLowerCase() === "svg" && target.parentNode) target.parentNode.replaceChild(imported, target);
          else target.prepend ? target.prepend(imported) : target.appendChild(imported);
        }
      }
    } else if (typeof iconPatch.size === "number") {
      var svgEl = target.tagName && target.tagName.toLowerCase() === "svg" ? target : (target.querySelector ? target.querySelector("svg") : null);
      if (svgEl) { var sPx = Math.max(12, Math.min(96, Math.round(iconPatch.size))); svgEl.setAttribute("width", String(sPx)); svgEl.setAttribute("height", String(sPx)); }
    }
  }`;
}

function buildTableAndBlockHelperSnippet(): string {
  return `  function applyTableSpecToTarget(target, tableSpec) {
    if (!tableSpec || !Array.isArray(tableSpec.columns)) return;
    var tbl = document.createElement("table");
    tbl.style.width = "100%"; tbl.style.borderCollapse = "collapse"; tbl.style.fontVariantNumeric = "tabular-nums";
    var aligns = Array.isArray(tableSpec.alignments) ? tableSpec.alignments : [];
    var hlSet = Array.isArray(tableSpec.highlightRowIndices) ? tableSpec.highlightRowIndices : [];
    var thead = document.createElement("thead"), trH = document.createElement("tr");
    tableSpec.columns.forEach(function(col, ci) { var th = document.createElement("th"); th.textContent = String(col || ""); if (aligns[ci]) th.style.textAlign = String(aligns[ci]); trH.appendChild(th); });
    thead.appendChild(trH); tbl.appendChild(thead);
    var tbody = document.createElement("tbody");
    (tableSpec.rows || []).forEach(function(row, ri) {
      var tr = document.createElement("tr");
      if (hlSet.indexOf(ri) !== -1) tr.setAttribute("data-highlighted", "true");
      (Array.isArray(row) ? row : []).forEach(function(cell, ci) { var td = document.createElement("td"); td.textContent = String(cell === undefined || cell === null ? "" : cell); if (aligns[ci]) td.style.textAlign = String(aligns[ci]); tr.appendChild(td); });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody); target.replaceChildren(tbl);
  }
  function applyBlockOpToTarget(target, frame) {
    var op = frame.blockOp;
    if (!op) return;
    if (op === "hide") target.hidden = !target.hidden;
    else if ((op === "duplicate" || op === "addBlock") && target.parentNode) { var copy = target.cloneNode(true); if (copy && copy.setAttribute) copy.setAttribute("data-ff-id", String(frame.ffId) + "-copy-" + Date.now()); target.parentNode.insertBefore(copy, target.nextSibling); }
    else if (op === "moveUp" && target.previousElementSibling && target.parentNode) target.parentNode.insertBefore(target, target.previousElementSibling);
    else if (op === "moveDown" && target.nextElementSibling && target.parentNode) target.parentNode.insertBefore(target.nextElementSibling, target);
    else if (op === "removeBlock" && target.parentNode) target.parentNode.removeChild(target);
    else if (op === "flipSplit") target.style.flexDirection = target.style.flexDirection === "row-reverse" ? "row" : "row-reverse";
    else if (op === "gridCols2" || op === "gridCols3" || op === "gridCols4") { var host = target.parentElement || target; var n = op === "gridCols2" ? 2 : op === "gridCols4" ? 4 : 3; host.style.display = "grid"; host.style.gridTemplateColumns = "repeat(" + n + ", minmax(0, 1fr))"; }
    else if (op === "syncGroupStyle" && target.parentElement) { Array.from(target.parentElement.children).forEach(function(sib) { if (sib !== target && sib.style) { sib.style.color = target.style.color; sib.style.backgroundColor = target.style.backgroundColor; sib.style.borderColor = target.style.borderColor; sib.style.borderRadius = target.style.borderRadius; } }); }
  }
  function applyEditPlaneExtendedPatch(target, frame) {
    if (typeof ensureFixtureAndHoverStyleTag === "function") ensureFixtureAndHoverStyleTag();
    ensureEditPlaneStyleTag();
    applyStylePatchToTarget(target, frame.stylePatch);
    applyFxStackToTarget(target, frame);
    applyIconPatchToTarget(target, frame.iconPatch);
    applyTableSpecToTarget(target, frame.tableSpec);
    applyBlockOpToTarget(target, frame);
    if (typeof frame.collectionFlowMode === "string") target.setAttribute("data-cowok-flow", frame.collectionFlowMode);
    if (typeof frame.navTarget === "string") { if (frame.navTarget) target.setAttribute("data-cowok-nav", frame.navTarget); else target.removeAttribute("data-cowok-nav"); }
    if (typeof frame.locked === "boolean") { if (frame.locked) target.setAttribute("data-cowok-locked", "true"); else target.removeAttribute("data-cowok-locked"); }
    if (frame.localOverride === true) target.setAttribute("data-cowok-local-override", "true");
    if (typeof frame.densityScale === "number") applyDensityScale(frame.densityScale);
    if (typeof hydrateDeclarativeMotion === "function") hydrateDeclarativeMotion();
  }`;
}

function buildLiveStateChipsHelperSnippet(): string {
  return `  function applyDensityScale(scale) {
    var num = Number(scale);
    if (!isFinite(num) || num < 0.6 || num > 1.5 || !document.documentElement) return;
    var str = String(num);
    document.documentElement.style.setProperty("--cowok-space-scale", str);
    document.documentElement.style.setProperty("--cowok-type-scale", str);
    document.documentElement.setAttribute("data-cowok-density", str);
    scheduleElementRectsPublish();
  }
  function publishLiveStateChips() {
    if (!bridgePort || !document.querySelectorAll) return;
    var chips = [], seen = Object.create(null);
    function pushChip(kind, id, label, selector, active) {
      var cleanId = String(id || "").trim().slice(0, 80);
      if (!cleanId || chips.length >= 24) return;
      var key = kind + ":" + cleanId;
      if (seen[key]) return;
      seen[key] = true;
      chips.push({ id: cleanId, kind: kind, label: String(label || cleanId).trim().slice(0, 48), selector: selector, active: Boolean(active) });
    }
    document.querySelectorAll("[data-cowok-modal]").forEach(function(m) {
      var mid = m.getAttribute("data-cowok-modal") || m.id || "";
      pushChip("modal", mid, m.getAttribute("data-cowok-label") || mid, '[data-cowok-modal="' + mid + '"]', m.getAttribute("data-open") === "true" && !m.hidden);
    });
    var tabEls = Array.prototype.slice.call(document.querySelectorAll("[data-cowok-tab]"));
    var SUBSTATE_ALIASES = ${safeInlineJson(SUBSTATE_TEXT_ALIASES)};
    var tabGroups = [];
    function normSubTok(raw) { var k = String(raw || "").trim().toLowerCase(); return k ? (SUBSTATE_ALIASES[k] || "") : ""; }
    function getGroupBucket(root) {
      for (var i = 0; i < tabGroups.length; i++) { if (tabGroups[i].root === root) return tabGroups[i]; }
      var b = { root: root, els: [], toks: Object.create(null), tokCount: 0 };
      tabGroups.push(b);
      return b;
    }
    tabEls.forEach(function(tb) {
      var root = (tb.closest && tb.closest('[data-cowok-motion="tabs"]')) || document;
      var bucket = getGroupBucket(root);
      var tok = normSubTok(tb.getAttribute("data-cowok-tab")) || normSubTok(tb.textContent);
      bucket.els.push({ el: tb, tok: tok });
      if (tok && !bucket.toks[tok]) { bucket.toks[tok] = true; bucket.tokCount += 1; }
    });
    tabGroups.forEach(function(bucket) {
      var isSubstateGroup = bucket.tokCount >= 3;
      bucket.els.forEach(function(entry) {
        if (isSubstateGroup && entry.tok) return;
        var tb = entry.el;
        var tid = tb.getAttribute("data-cowok-tab") || "";
        var isAct = tb.getAttribute("aria-selected") === "true" || (tb.classList && (tb.classList.contains("active") || tb.classList.contains("is-active")));
        pushChip("tab", tid, (tb.textContent || tid).trim(), '[data-cowok-tab="' + tid + '"]', isAct);
      });
    });
    document.querySelectorAll("[data-cowok-billing]").forEach(function(bb) {
      var bid = bb.getAttribute("data-cowok-billing") || "";
      var isOn = bb.getAttribute("aria-pressed") === "true" || (bb.classList && (bb.classList.contains("active") || bb.classList.contains("is-active")));
      pushChip("billing", bid, (bb.textContent || bid).trim(), '[data-cowok-billing="' + bid + '"]', isOn);
    });
    bridgePort.postMessage({ type: "LIVE_STATE_CHIPS", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, chips: chips });
  }`;
}

function buildActivateLiveStateHelperSnippet(): string {
  return `  function applyActivateLiveState(kind, targetId) {
    var tid = String(targetId || "").trim();
    if (!tid || !document.querySelectorAll) return;
    if (kind === "modal") {
      document.querySelectorAll("[data-cowok-modal]").forEach(function(m) {
        var match = (m.getAttribute("data-cowok-modal") || m.id) === tid;
        var nextOpen = match ? (m.getAttribute("data-open") !== "true" || m.hidden) : false;
        m.setAttribute("data-open", String(nextOpen)); m.setAttribute("aria-hidden", String(!nextOpen)); m.hidden = !nextOpen;
      });
    } else if (kind === "tab") {
      var tabBtn = document.querySelector('[data-cowok-tab="' + CSS.escape(tid) + '"]');
      var group = (tabBtn && tabBtn.closest && tabBtn.closest('[data-cowok-motion="tabs"]')) || document;
      group.querySelectorAll("[data-cowok-tab]").forEach(function(b) {
        var act = b.getAttribute("data-cowok-tab") === tid;
        b.setAttribute("aria-selected", String(act));
        if (b.classList) { b.classList.toggle("active", act); b.classList.toggle("is-active", act); }
      });
      group.querySelectorAll("[data-cowok-tab-panel],[data-cowok-panel]").forEach(function(p) {
        var show = (p.getAttribute("data-cowok-tab-panel") || p.getAttribute("data-cowok-panel")) === tid;
        p.hidden = !show; if (p.classList) { p.classList.toggle("active", show); p.classList.toggle("is-active", show); }
      });
    } else if (kind === "billing") {
      var annual = tid === "annual";
      document.querySelectorAll("[data-cowok-billing]").forEach(function(b) {
        var on = (b.getAttribute("data-cowok-billing") === "annual") === annual;
        b.setAttribute("aria-pressed", String(on));
        if (b.classList) { b.classList.toggle("active", on); b.classList.toggle("is-active", on); }
      });
      document.querySelectorAll("[data-cowok-price-annual],[data-cowok-price-monthly],[data-annual],[data-monthly]").forEach(function(p) {
        if (p.hasAttribute("data-cowok-billing")) return;
        var val = p.getAttribute(annual ? "data-cowok-price-annual" : "data-cowok-price-monthly") || p.getAttribute(annual ? "data-annual" : "data-monthly");
        if (val !== null) p.textContent = val;
      });
    }
    publishLiveStateChips();
    scheduleElementRectsPublish();
  }`;
}

function escapeMetaAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const DEFAULT_SKETCH_BOOTSTRAP_VARS = {
  "--stage-sketch-bg": "#FAF9F6",
  "--stage-sketch-card": "#FFFDF8",
  "--stage-sketch-ink": "#2E2D2B",
  "--stage-sketch-muted": "#5C5850",
  "--stage-sketch-border": "#3E3B35",
  "--stage-sketch-grid": "rgba(44, 42, 38, 0.09)",
  "--stage-sketch-shadow": "rgba(44, 42, 38, 0.16)",
};

export function isTauriParentOrigin(origin?: string): boolean {
  if (typeof origin !== "string") return false;
  const trimmed = origin.trim();
  return /^tauri:\/\//i.test(trimmed) || /^https?:\/\/tauri\.localhost$/i.test(trimmed);
}

function buildBridgeRuntimeBody(subStateLabels?: SandboxSubStateLabels): string {
  const defaultSketchJson = safeInlineJson(DEFAULT_SKETCH_BOOTSTRAP_VARS);
  return `  if (typeof MessagePort !== "undefined" && MessagePort.prototype) Object.freeze(MessagePort.prototype);
  window.addEventListener("submit", function(e) { e.preventDefault(); e.stopImmediatePropagation(); }, true);
${buildEditPlaneStyleSnippet()}
${buildStyleAndFxHelpersSnippet()}
${buildIconPatchHelperSnippet()}
${buildTableAndBlockHelperSnippet()}
${buildLiveStateChipsHelperSnippet()}
${buildActivateLiveStateHelperSnippet()}
${buildDomAndPatchSnippets(subStateLabels)}
${buildBridgeListenersSnippet()}
  function cowokSyncInitialBridgeState() {
    ensureFixtureAndHoverStyleTag();
    ensureEditPlaneStyleTag();
    if (INITIAL_STAGE_SKIN === "sketch-paper" && typeof applyStageSkinSwap === "function") {
      if (document.readyState !== "loading" || !document.getElementById("cowok-sketch-paper-art")) {
        applyStageSkinSwap("sketch-paper", ${defaultSketchJson});
      } else if (document.documentElement) {
        currentStageSkin = "sketch-paper";
        currentStageSkinVars = ${defaultSketchJson};
        document.documentElement.setAttribute("data-stage-skin", "sketch-paper");
      }
    }
    if (typeof hydrateDeclarativeMotion === "function") hydrateDeclarativeMotion();
    if (typeof ensureAutoFfIds === "function") ensureAutoFfIds();
    if (typeof publishElementRects === "function") publishElementRects();
    if (bridgePort && document.documentElement) {
      bridgePort.postMessage({ type: "HEIGHT_CHANGED", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, height: document.documentElement.scrollHeight || 0 });
    }
  }
  cowokSyncInitialBridgeState();
  if (document.readyState === "loading" && typeof document.addEventListener === "function") {
    document.addEventListener("DOMContentLoaded", cowokSyncInitialBridgeState, { once: true });
  }`;
}

export function buildStaticExternalBridgeScriptSource(): string {
  return `/* Auto-generated by scripts/generate-sandbox-bridge.mjs — do not edit manually */
(function(){
  "use strict";
  var cfgMeta = document.querySelector ? document.querySelector('meta[name="cowok-bridge-config"]') : null;
  var cfgRaw = cfgMeta ? (cfgMeta.getAttribute("content") || "") : "";
  if (cfgMeta && cfgMeta.parentNode) cfgMeta.parentNode.removeChild(cfgMeta);
  var cfg = {};
  try { cfg = cfgRaw ? JSON.parse(cfgRaw) : {}; } catch (_) { return; }
  var EPOCH = Number(cfg.epoch);
  if (!Number.isInteger(EPOCH) || EPOCH < 1) return;
  var CURRENT_NONCE = (document.currentScript && (document.currentScript.nonce || document.currentScript.getAttribute("nonce"))) || "";
  var SCRIPT_NONCE = typeof cfg.scriptNonce === "string" && cfg.scriptNonce ? cfg.scriptNonce : CURRENT_NONCE;
  var BOOT_SECRET = typeof cfg.bootSecret === "string" ? cfg.bootSecret : "";
  if (!BOOT_SECRET) return;
  var CHANNEL_SECRET = BOOT_SECRET;
  var ARTIFACT_SHA256 = typeof cfg.artifactSha256 === "string" ? cfg.artifactSha256 : "";
  var DOM_ANCHOR_HASH = typeof cfg.domAnchorHash === "string" ? cfg.domAnchorHash : "";
  var EXPECTED_PARENT_ORIGIN = typeof cfg.parentOrigin === "string" && cfg.parentOrigin && cfg.parentOrigin !== "null" ? cfg.parentOrigin : null;
  var ZOOM_GESTURES_ENABLED = cfg.enableZoomGestures !== false;
  var INITIAL_STAGE_SKIN = cfg.initialStageSkin === "sketch-paper" ? "sketch-paper" : "brand-color";
  var RUNTIME_SUBSTATE_TEXT = cfg.subStateMap && typeof cfg.subStateMap === "object" ? cfg.subStateMap : null;
  var channelBound = false;
  var bridgePort = null;
  var lastAcceptedSeq = 0;
  var localSeq = 0;
${buildBridgeRuntimeBody()}
})();
`;
}

export function buildByteZeroBridgeScript(opts: BridgeScriptOptions): string {
  const safeEpoch = Number.isInteger(opts.epoch) && opts.epoch >= 1 ? opts.epoch : 1;
  const cleanOrigin =
    typeof opts.parentOrigin === "string" &&
    opts.parentOrigin.trim().length > 0 &&
    opts.parentOrigin !== "null"
      ? opts.parentOrigin.trim().replace(/\/+$/, "")
      : undefined;
  const cleanNonce = opts.scriptNonce && NONCE_SAFE_RE.test(opts.scriptNonce) ? opts.scriptNonce : "";
  const nonceAttr = cleanNonce ? ` nonce="${cleanNonce}"` : "";

  const externalSrc =
    opts.externalBridgeScriptUrl ??
    (cleanOrigin && isTauriParentOrigin(cleanOrigin) ? `${cleanOrigin}/cowok-sandbox-bridge.js` : undefined);
  if (externalSrc) {
    const labels = opts.subStateLabels ?? {};
    const subStateMap = {
      LOADING: [labels.loadingTitle || "Synchronizing screen state...", labels.loadingBody || "Loading live fixture data from Rust SQLite WAL."],
      EMPTY: [labels.emptyTitle || "No data available (0 Records)", labels.emptyBody || "Create a record or inject sample fixtures to preview this screen."],
      ERROR: [labels.errorTitle || "Validation error (422 Unprocessable)", labels.errorBody || "ERR_INSUFFICIENT_QUORUM: Additional signature or constraint check required."],
    };
    const metaConfigJson = safeInlineJson({
      epoch: safeEpoch,
      scriptNonce: cleanNonce,
      bootSecret: opts.bootSecret,
      artifactSha256: opts.artifactSha256,
      domAnchorHash: opts.domAnchorHash,
      parentOrigin: cleanOrigin ?? null,
      enableZoomGestures: opts.enableZoomGestures !== false,
      initialStageSkin: opts.initialStageSkin === "sketch-paper" ? "sketch-paper" : "brand-color",
      subStateMap,
    });
    return `<meta name="cowok-bridge-config" content="${escapeMetaAttr(metaConfigJson)}"><script data-cowok-sandbox-bridge="v1"${nonceAttr} src="${escapeMetaAttr(externalSrc)}"></script>`;
  }

  const safeOrigin = cleanOrigin ? safeInlineJson(cleanOrigin) : "null";
  const initialSkin = opts.initialStageSkin === "sketch-paper" ? "sketch-paper" : "brand-color";

  return `<script data-cowok-sandbox-bridge="v1"${nonceAttr}>(function(){
  "use strict";
  var EPOCH = ${safeEpoch};
  var SCRIPT_NONCE = ${safeInlineJson(cleanNonce)};
  var BOOT_SECRET = ${safeInlineJson(opts.bootSecret)};
  var CHANNEL_SECRET = BOOT_SECRET;
  var ARTIFACT_SHA256 = ${safeInlineJson(opts.artifactSha256)};
  var DOM_ANCHOR_HASH = ${safeInlineJson(opts.domAnchorHash)};
  var EXPECTED_PARENT_ORIGIN = ${safeOrigin};
  var ZOOM_GESTURES_ENABLED = ${opts.enableZoomGestures !== false ? "true" : "false"};
  var INITIAL_STAGE_SKIN = ${safeInlineJson(initialSkin)};
  var RUNTIME_SUBSTATE_TEXT = null;
  var channelBound = false;
  var bridgePort = null;
  var lastAcceptedSeq = 0;
  var localSeq = 0;
${buildBridgeRuntimeBody(opts.subStateLabels)}
  ${initialSkin === "sketch-paper" ? `if (typeof applyStageSkinSwap === "function") applyStageSkinSwap("sketch-paper", ${safeInlineJson(DEFAULT_SKETCH_BOOTSTRAP_VARS)});` : ""}
})();</script>`;
}
