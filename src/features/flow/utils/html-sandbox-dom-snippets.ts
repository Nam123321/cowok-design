// @story 04.5, 05.1, 16.1
// @implements AC-02, AC-03 (Sandbox DOM Sanitization, Motion Runtime Parity, Patch-by-FF-ID, Deck Nav & Skin Swap Snippets)
import { buildRender2DChartSnippet as buildChart2DRenderSnippet } from "./html-sandbox-chart-snippet";
import { safeInlineJson, type SandboxSubStateLabels } from "./html-sandbox-crypto";
import { SUBSTATE_TEXT_ALIASES } from "./app-shell-preview-dom";

const DEFAULT_SUBSTATE_LABELS: Required<SandboxSubStateLabels> = {
  loadingTitle: "Synchronizing screen state...",
  loadingBody: "Loading live fixture data from Rust SQLite WAL.",
  emptyTitle: "No data available (0 Records)",
  emptyBody: "Create a record or inject sample fixtures to preview this screen.",
  errorTitle: "Validation error (422 Unprocessable)",
  errorBody: "ERR_INSUFFICIENT_QUORUM: Additional signature or constraint check required.",
};

const BRIDGE_CSS_LINES = [
  `"[data-ff-hovered='true']{outline:2px solid var(--action-primary);outline-offset:2px}"`,
  `"body[data-ff-substate='LOADING'] [data-ff-id='sec-kpi']{opacity:0.55}"`,
  `"body[data-ff-substate='ERROR'] [data-ff-id='sec-kpi']{border-color:var(--state-danger)}"`,
  `"body[data-ff-substate='EMPTY'] [data-ff-id='sec-biometric']{display:none}"`,
  `"html,body{max-width:100%;overflow-x:hidden;box-sizing:border-box}"`,
  `"body[data-cowok-deck-protocol='1'] .slide,.slide[data-slide-uid]{width:100%!important;max-width:100%!important;box-sizing:border-box!important;height:auto!important;min-height:100%!important}"`,
  `"[data-cowok-nav]{cursor:pointer}"`,
  `"[data-cowok-motion='reveal'],[data-cowok-motion='reveal-up'],[data-cowok-motion='stagger']>*{opacity:0.01;transform:translateY(14px);transition:opacity var(--cowok-fx-speed,460ms) ease,transform var(--cowok-fx-speed,520ms) var(--cowok-fx-ease,cubic-bezier(.16,1,.3,1))}"`,
  `"[data-cowok-motion='reveal-left']{opacity:0.01;transform:translateX(-16px);transition:opacity var(--cowok-fx-speed,460ms) ease,transform var(--cowok-fx-speed,520ms) var(--cowok-fx-ease,cubic-bezier(.16,1,.3,1))}"`,
  `"[data-cowok-motion='reveal-right']{opacity:0.01;transform:translateX(16px);transition:opacity var(--cowok-fx-speed,460ms) ease,transform var(--cowok-fx-speed,520ms) var(--cowok-fx-ease,cubic-bezier(.16,1,.3,1))}"`,
  `"[data-cowok-motion='scale-in']{opacity:0.01;transform:scale(0.95);transition:opacity var(--cowok-fx-speed,460ms) ease,transform var(--cowok-fx-speed,520ms) var(--cowok-fx-ease,cubic-bezier(.16,1,.3,1))}"`,
  `"[data-cowok-motion='reveal'].cowok-in-view,[data-cowok-motion='reveal-up'].cowok-in-view,[data-cowok-motion='reveal-left'].cowok-in-view,[data-cowok-motion='reveal-right'].cowok-in-view,[data-cowok-motion='scale-in'].cowok-in-view,[data-cowok-motion='stagger'].cowok-in-view>*{opacity:1;transform:none}"`,
  `"[data-cowok-motion='tilt'],[data-cowok-motion='tilt-3d']{position:relative;transition:transform 200ms cubic-bezier(.16,1,.3,1);transform-style:preserve-3d;will-change:transform}"`,
  `"[data-cowok-motion='tilt-3d']::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(280px circle at var(--cowok-glare-x,50%) var(--cowok-glare-y,20%),color-mix(in srgb,var(--bg-surface) 22%,transparent),transparent 65%);opacity:0;transition:opacity 200ms ease}"`,
  `"[data-cowok-motion='tilt-3d']:hover::after{opacity:1}"`,
  `"[data-cowok-motion='spotlight']{background-image:radial-gradient(280px circle at var(--mx,var(--cowok-spot-x,50%)) var(--my,var(--cowok-spot-y,50%)),color-mix(in srgb,var(--action-primary) 12%,transparent),transparent 72%)}"`,
  `"[data-cowok-motion='beam']{animation:cowok-beam-pulse 3.2s ease-in-out infinite}"`,
  `"[data-cowok-motion='beam'] path,[data-cowok-motion='beam'] line{stroke-dasharray:8 6;animation:cowok-svg-beam-flow 2.4s linear infinite}"`,
  `"[data-cowok-motion='glow-border']{box-shadow:0 0 0 1px color-mix(in srgb,var(--action-primary) 25%,transparent),0 14px 36px -14px color-mix(in srgb,var(--action-primary) 20%,transparent);transition:box-shadow 240ms ease,transform 240ms cubic-bezier(.16,1,.3,1)}"`,
  `"[data-cowok-motion='glow-border']:hover{box-shadow:0 0 0 1px color-mix(in srgb,var(--action-primary) 52%,transparent),0 18px 42px -12px color-mix(in srgb,var(--action-agent) 26%,transparent);transform:translateY(-2px)}"`,
  `"[data-cowok-motion='magnetic']{transition:transform 180ms cubic-bezier(.16,1,.3,1);will-change:transform}"`,
  `"[data-cowok-motion='parallax']{will-change:transform;transition:transform 90ms linear}"`,
  `"[data-cowok-motion='scroll-progress']{position:fixed;top:0;left:0;right:0;height:3px;z-index:9998;transform-origin:0 50%;transform:scaleX(var(--cowok-scroll-progress,0));pointer-events:none;background:linear-gradient(90deg,var(--action-primary),var(--action-agent))}"`,
  `"[data-cowok-motion='marquee']{overflow:hidden}"`,
  `"[data-cowok-motion='marquee']>.cowok-marquee-track{display:flex;gap:14px;width:max-content;animation:cowok-marquee-slide 22s linear infinite}"`,
  `"[data-cowok-motion='marquee']:hover>.cowok-marquee-track{animation-play-state:paused}"`,
  `"[data-cowok-motion='hyperframes-scrubber']:focus-visible{outline:2px solid var(--action-primary);outline-offset:2px}"`,
  `"[data-cowok-motion='char-blur-reveal']:not(.cowok-in-view){opacity:0.01;filter:blur(var(--cowok-fx-blur,14px));transform:translateY(8px)}"`,
  `"[data-cowok-motion='char-blur-reveal'].cowok-in-view{opacity:1;filter:none;will-change:auto;transform:none;transition:opacity var(--cowok-fx-dur,650ms) ease,filter var(--cowok-fx-dur,650ms) ease,transform var(--cowok-fx-dur,650ms) cubic-bezier(.16,1,.3,1)}"`,
  `"[data-cowok-motion='mask-gradient-sweep']:not(.cowok-in-view){opacity:0.01;clip-path:inset(0 100% 0 0)}"`,
  `"[data-cowok-motion='mask-gradient-sweep'].cowok-in-view{opacity:1;clip-path:inset(0 0 0 0);transition:clip-path var(--cowok-fx-dur,700ms) cubic-bezier(.16,1,.3,1),opacity 320ms ease}"`,
  `"[data-cowok-motion='seeded-tile-dissolve']:not(.cowok-in-view){opacity:0.01;filter:contrast(1.08);transform:scale(0.985)}"`,
  `"[data-cowok-motion='seeded-tile-dissolve'].cowok-in-view{opacity:1;filter:none;transform:none;transition:opacity var(--cowok-fx-dur,900ms) ease,transform var(--cowok-fx-dur,900ms) cubic-bezier(.16,1,.3,1)}"`,
  `"[data-cowok-motion='canvas-destination-out-wipe']{position:relative;overflow:hidden;transition:opacity var(--cowok-fx-dur,1200ms) ease}"`,
  `"[data-cowok-motion='scroll-nav-theme-crossfade']{transition:background-color var(--cowok-fx-dur,240ms) ease,color var(--cowok-fx-dur,240ms) ease,border-color var(--cowok-fx-dur,240ms) ease}"`,
  `"[data-cowok-motion='sticky-scroll-progress-chapter']{position:sticky;top:var(--cowok-stack-top,48px);transition:transform var(--cowok-fx-dur,600ms) cubic-bezier(.16,1,.3,1)}"`,
  `"[data-cowok-motion='lens-refraction-card']{backdrop-filter:blur(var(--cowok-fx-blur,18px));box-shadow:inset 0 1px 0 color-mix(in srgb,var(--bg-surface) 35%,transparent)}"`,
  `"[data-cowok-motion='ascii-glyph-matrix']{font-variant-ligatures:none;letter-spacing:0.04em;opacity:var(--cowok-fx-intensity,0.85)}"`,
  `"[data-cowok-motion='kinetic-skew-velocity']{transition:transform var(--cowok-fx-dur,360ms) cubic-bezier(.16,1,.3,1);transform:skewY(calc(var(--cowok-scroll-vel,0) * 1deg))}"`,
  `"[data-cowok-motion='depth-relight-cursor']{background-image:radial-gradient(280px circle at var(--cowok-spot-x,50%) var(--cowok-spot-y,40%),color-mix(in srgb,var(--bg-surface) 14%,transparent),transparent 70%)}"`,
  `"[data-cowok-motion='viewport-capped-fluid-scale']{--cu:min(100vw,calc(100vh * (1440 / 820)));font-size:clamp(14px,calc(var(--cu,100vw) * 0.011),20px)}"`,
  `"[data-cowok-motion='svg-ring-arc-draw'] circle,[data-cowok-motion='svg-ring-arc-draw'] path{transition:stroke-dashoffset var(--cowok-fx-dur,850ms) cubic-bezier(.16,1,.3,1)}"`,
  `"[style*='--cowok-fx-scrub']{animation-delay:calc(-1 * var(--cowok-fx-scrub,0) * var(--cowok-fx-dur,650ms) / 100);transition-delay:0ms}"`,
  `"html[data-cowok-reduced-motion='true'] [data-cowok-motion],html[data-cowok-reduced-motion='true'] [data-cowok-motion] *{animation:none!important;transition:none!important;transform:none!important;filter:none!important;opacity:1!important}"`,
  `"[data-cowok-modal]:not([data-open='true']),[data-cowok-modal][data-open='false'],[data-cowok-modal][hidden]{display:none!important}"`,
  `"@keyframes cowok-beam-pulse{0%,100%{opacity:.78;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}"`,
  `"@keyframes cowok-svg-beam-flow{0%{stroke-dashoffset:28}100%{stroke-dashoffset:0}}"`,
  `"@keyframes cowok-marquee-slide{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}"`,
  `"@media (prefers-reduced-motion:reduce){[data-cowok-motion],[data-cowok-motion] *{animation:none!important;transition:none!important;transform:none!important;opacity:1!important}}"`,
  `"@media print{html [data-cowok-motion],html [data-cowok-motion]>*,html [data-cowok-motion] *,[data-hf-reveal]{opacity:1!important;transform:none!important;transition:none!important;animation:none!important}[data-cowok-modal]{display:none!important}}"`,
].join(",\n      ");

const SKETCH_ART_CSS_RULES: readonly string[] = [
  "html[data-stage-skin='sketch-paper'] {",
  "  --stage-sketch-bg: #FAF9F6;",
  "  --stage-sketch-card: #FFFDF8;",
  "  --stage-sketch-ink: #2E2D2B;",
  "  --stage-sketch-muted: #5C5850;",
  "  --stage-sketch-border: #3E3B35;",
  "  --stage-sketch-grid: rgba(44, 42, 38, 0.09);",
  "  --stage-sketch-shadow: rgba(44, 42, 38, 0.16);",
  "}",
  "html[data-stage-skin='sketch-paper'], html[data-stage-skin='sketch-paper'] body {",
  "  background-color: var(--stage-sketch-bg, #FAF9F6) !important;",
  "  background-image: radial-gradient(var(--stage-sketch-grid, rgba(44, 42, 38, 0.09)) 1.1px, transparent 1.1px) !important;",
  "  background-size: 14px 14px !important;",
  "  color: var(--stage-sketch-ink, #2E2D2B) !important;",
  "  font-family: 'Chalkboard SE', 'Noteworthy', 'Segoe Print', 'Bradley Hand', cursive !important;",
  "}",
  "html[data-stage-skin='sketch-paper'] * { font-family: inherit !important; }",
  "html[data-stage-skin='sketch-paper'] .cw-shell-root, html[data-stage-skin='sketch-paper'] .cw-shell-main { background: transparent !important; }",
  "html[data-stage-skin='sketch-paper'] header, html[data-stage-skin='sketch-paper'] aside, html[data-stage-skin='sketch-paper'] nav, html[data-stage-skin='sketch-paper'] .bar, html[data-stage-skin='sketch-paper'] .panel, html[data-stage-skin='sketch-paper'] .card, html[data-stage-skin='sketch-paper'] .side, html[data-stage-skin='sketch-paper'] .cw-modal-dialog, html[data-stage-skin='sketch-paper'] section {",
  "  background: var(--stage-sketch-card, #FFFDF8) !important; color: var(--stage-sketch-ink, #2E2D2B) !important;",
  "  border: 1.75px solid var(--stage-sketch-border, #3E3B35) !important;",
  "  border-radius: 255px 15px 225px 15px / 15px 225px 15px 255px !important;",
  "  box-shadow: 3px 3px 0px var(--stage-sketch-shadow, rgba(44, 42, 38, 0.16)) !important;",
  "}",
  "html[data-stage-skin='sketch-paper'] .cw-shell-topbar { background: var(--stage-sketch-card, #FFFDF8) !important; border: none !important; border-bottom: 1.75px solid var(--stage-sketch-border, #3E3B35) !important; border-radius: 0 !important; box-shadow: none !important; }",
  "html[data-stage-skin='sketch-paper'] input, html[data-stage-skin='sketch-paper'] select, html[data-stage-skin='sketch-paper'] textarea, html[data-stage-skin='sketch-paper'] table, html[data-stage-skin='sketch-paper'] th, html[data-stage-skin='sketch-paper'] td {",
  "  border-color: var(--stage-sketch-border, #3E3B35) !important; background: var(--stage-sketch-card, #FFFDF8) !important; color: var(--stage-sketch-ink, #2E2D2B) !important;",
  "}",
  "html[data-stage-skin='sketch-paper'] .kpi { background: transparent !important; border: 1.5px dashed var(--stage-sketch-border, #3E3B35) !important; border-radius: 14px 22px 16px 20px / 20px 14px 22px 14px !important; box-shadow: none !important; }",
  "html[data-stage-skin='sketch-paper'] .badge, html[data-stage-skin='sketch-paper'] .pill, html[data-stage-skin='sketch-paper'] .cw-shell-portal-pill { background: transparent !important; color: var(--stage-sketch-ink, #2E2D2B) !important; border: 1.25px dashed var(--stage-sketch-border, #3E3B35) !important; border-radius: 255px 12px 225px 12px / 12px 225px 12px 255px !important; }",
  "html[data-stage-skin='sketch-paper'] h1, html[data-stage-skin='sketch-paper'] h2, html[data-stage-skin='sketch-paper'] h3 { color: var(--stage-sketch-ink, #2E2D2B) !important; letter-spacing: 0.01em !important; text-decoration: underline wavy var(--stage-sketch-grid, rgba(44, 42, 38, 0.09)) 1px !important; text-underline-offset: 4px !important; }",
  "html[data-stage-skin='sketch-paper'] p, html[data-stage-skin='sketch-paper'] span, html[data-stage-skin='sketch-paper'] div { color: inherit !important; }",
  "html[data-stage-skin='sketch-paper'] [data-ff-id$='-label'], html[data-stage-skin='sketch-paper'] [data-ff-id='ff-slide-subtitle'], html[data-stage-skin='sketch-paper'] [data-ff-id='ff-action-hint'] { color: var(--stage-sketch-muted, #5C5850) !important; }",
  "html[data-stage-skin='sketch-paper'] button, html[data-stage-skin='sketch-paper'] .btn, html[data-stage-skin='sketch-paper'] .cta { background: transparent !important; color: var(--stage-sketch-ink, #2E2D2B) !important; border: 2px solid var(--stage-sketch-ink, #2E2D2B) !important; border-radius: 255px 18px 225px 18px / 18px 225px 18px 255px !important; box-shadow: 2.5px 2.5px 0px var(--stage-sketch-ink, #2E2D2B) !important; font-weight: 700 !important; }",
  "html[data-stage-skin='sketch-paper'] .btn.primary, html[data-stage-skin='sketch-paper'] button.primary, html[data-stage-skin='sketch-paper'] .cw-shell-nav-btn.is-active { background: repeating-linear-gradient(-45deg, rgba(46, 45, 43, 0.08), rgba(46, 45, 43, 0.08) 4px, transparent 4px, transparent 8px) !important; }",
  "html[data-stage-skin='sketch-paper'] .cw-shell-nav-btn { box-shadow: 1.5px 1.5px 0px var(--stage-sketch-shadow, rgba(44, 42, 38, 0.16)) !important; border-width: 1.5px !important; font-weight: 600 !important; }",
  "html[data-stage-skin='sketch-paper'] .cw-shell-sidebar { background: var(--stage-sketch-card, #FFFDF8) !important; border: none !important; border-right: 1.75px solid var(--stage-sketch-border, #3E3B35) !important; border-radius: 0 !important; box-shadow: 2px 0 0 var(--stage-sketch-shadow, rgba(44, 42, 38, 0.16)) !important; }",
];

export const SKETCH_ART_CSS_TEXT = SKETCH_ART_CSS_RULES.join("\n");
const SKETCH_ART_CSS_LINES = SKETCH_ART_CSS_RULES.map((line) => JSON.stringify(line)).join(",\n    ");

function buildUrlAndDomHashSnippet(): string {
  return `  function sanitizeCss(cssText, inlineMode) {
    if (!cssText || typeof cssText !== "string") return "";
    if (cssText.indexOf("\\u0000") !== -1 || cssText.indexOf("\\\\") !== -1) return "";
    var s = cssText, prev = "";
    while (prev !== s) {
      prev = s;
      s = s.replace(/\\/\\*[\\s\\S]*?\\*\\//g, " ");
    }
    if (s.indexOf("/*") !== -1 || s.indexOf("*/") !== -1) return "";
    if (inlineMode && (s.indexOf("{") !== -1 || s.indexOf("}") !== -1)) return "";
    var low = s.toLowerCase(), compact = low.replace(/\\s+/g, "");
    var banned = ["@import", "@charset", "@namespace", "@document", "url(", "image-set(", "expression(", "-moz-binding", "behavior:", "javascript:", "vbscript:", "data:", "</style", "<"];
    for (var i = 0; i < banned.length; i++) {
      if (low.indexOf(banned[i]) !== -1 || compact.indexOf(banned[i]) !== -1) return "";
    }
    return s;
  }
  function hasBadUrlScheme(v) {
    var s = String(v || "").replace(/[\\u0000-\\u0020\\u007f\\\\]+/g, "").toLowerCase();
    return s.indexOf("javascript:") === 0 || s.indexOf("vbscript:") === 0 || s.indexOf("data:text/html") === 0 || s.indexOf("data:image/svg+xml") === 0;
  }
  function sanitizeDomTreeAttrs(root, hoistedRules) {
    if (!root) return;
    var styleIdx = hoistedRules ? hoistedRules.length : 0;
    root.querySelectorAll("*").forEach(function(el){
      Array.from(el.attributes).forEach(function(attr){
        var n = attr.name.trim().toLowerCase();
        if (/^on/i.test(n) || n === "srcdoc") { el.removeAttribute(attr.name); return; }
        if (n === "style") {
          var cleanStyle = sanitizeCss(attr.value, true);
          el.removeAttribute("style");
          if (cleanStyle && cleanStyle.trim() && hoistedRules) {
            var sid = "a" + (styleIdx++);
            el.setAttribute("data-cowok-s", sid);
            hoistedRules.push('[data-cowok-s="' + sid + '"]{' + cleanStyle.trim() + "}");
          }
          return;
        }
        if (/^(href|src|xlink:href|action|formaction|poster|data)$/.test(n) && hasBadUrlScheme(attr.value)) el.removeAttribute(attr.name);
      });
    });
  }
  function hashElementDom(el) {
    var raw = String(el.tagName || "").toLowerCase() + "|" + String(el.className || "").trim().split(/\\s+/).filter(Boolean).sort().join(" ") + "|" + String(el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 200);
    var h = 2166136261;
    for (var i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, "0");
  }`;
}

function buildSanitizeAndMountStylesSnippet(): string {
  return `    parsed.querySelectorAll("meta,base,script,iframe,object,embed,foreignobject,math,link,applet,template,noscript").forEach(function(el){ el.remove(); });
    ["cowok-sketch-paper-art","cowok-reduced-motion-style","cowok-steering-chip-style","cowok-deck-blackout-layer"].forEach(function(rid){
      parsed.querySelectorAll('[id="' + rid + '"]').forEach(function(el){ el.remove(); });
    });
    parsed.querySelectorAll("style[data-cowok-applied],style[data-cowok-bridge-css],style[data-cowok-editplane-css]").forEach(function(el){ el.remove(); });
    parsed.querySelectorAll("svg").forEach(function(svgEl){
      svgEl.querySelectorAll("foreignobject,script,style,animate,animatemotion,animatetransform,set,use").forEach(function(bad){ bad.remove(); });
      svgEl.removeAttribute("href"); svgEl.removeAttribute("xlink:href");
      svgEl.querySelectorAll("*").forEach(function(n){ n.removeAttribute("href"); n.removeAttribute("xlink:href"); });
    });
    var extractedStyles = [], hoistedRules = [];
    parsed.querySelectorAll("style").forEach(function(styleEl){
      var clean = sanitizeCss(styleEl.textContent || "");
      if (clean) extractedStyles.push(clean);
      styleEl.remove();
    });
    if (parsed.head) sanitizeDomTreeAttrs(parsed.head, hoistedRules);
    if (parsed.body) sanitizeDomTreeAttrs(parsed.body, hoistedRules);
    var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || (document.querySelector("script[nonce]") && document.querySelector("script[nonce]").nonce) || "";
    if (document.head) {
      document.head.querySelectorAll("style[data-cowok-applied='1']").forEach(function(el){ el.remove(); });
      var mountApplied = function(cssTxt) {
        var stTag = document.createElement("style");
        stTag.setAttribute("data-cowok-applied", "1");
        if (activeNonce) { stTag.setAttribute("nonce", activeNonce); stTag.nonce = activeNonce; }
        stTag.textContent = cssTxt;
        document.head.appendChild(stTag);
      };
      for (var si = 0; si < extractedStyles.length; si++) mountApplied(extractedStyles[si]);
      if (hoistedRules.length > 0) mountApplied(hoistedRules.join("\\n"));
      if (parsed.body && parsed.body.querySelector && parsed.body.querySelector(".slide")) {
        mountApplied("html,body{max-width:100%!important;overflow-x:hidden!important} .slide{width:100%!important;max-width:100%!important;box-sizing:border-box!important;height:auto!important;min-height:100%!important;padding:clamp(20px,3.6vw,64px) clamp(24px,4vw,72px)!important} .deck-eyebrow{font-size:clamp(10px,1.05vw,var(--type-micro,16px))!important} .deck-headline{font-size:clamp(22px,3.3vw,var(--type-display,56px))!important;overflow-wrap:break-word!important} .deck-subtitle{font-size:clamp(12.5px,1.5vw,var(--type-body,22px))!important} .deck-card,.deck-flow,.deck-quote,.deck-table{font-size:clamp(13px,1.85vw,var(--type-heading,32px))!important}");
      }
    }`;
}

function buildApplySanitizedHtmlSnippet(): string {
  return `  function applySanitizedHtml(raw) {
    if (typeof raw !== "string" || !document.body || typeof DOMParser === "undefined") return;
    if (typeof cancelBridgeRafs === "function") cancelBridgeRafs();
    if (Array.isArray(window.__cowokCanvasResumeFns)) window.__cowokCanvasResumeFns.length = 0;
    var parsed = new DOMParser().parseFromString(raw, "text/html");
${buildSanitizeAndMountStylesSnippet()}
    if (parsed.body) {
      var nodes = Array.from(parsed.body.childNodes).map(function(n){ return document.importNode(n, true); });
      document.body.replaceChildren.apply(document.body, nodes);
    }
    if (typeof currentStageSkin === "string" && currentStageSkin === "sketch-paper") applyStageSkinSwap(currentStageSkin, currentStageSkinVars);
    if (typeof ensureAutoFfIds === "function") ensureAutoFfIds();
    if (typeof hydrateEmbeddedCharts === "function") hydrateEmbeddedCharts();
    if (typeof hydrateDeclarativeMotion === "function") hydrateDeclarativeMotion();
    var h = document.documentElement ? document.documentElement.scrollHeight : 0;
    if (bridgePort) bridgePort.postMessage({ type: "HEIGHT_CHANGED", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, height: h });
    publishElementRects();
    scheduleElementRectsPublish();
  }`;
}

function buildBridgeStyleAndStoryboardSnippet(): string {
  return `  function ensureFixtureAndHoverStyleTag() {
    if (!document.head || document.head.querySelector("style[data-cowok-bridge-css='1']")) return;
    var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || (document.querySelector("script[nonce]") && document.querySelector("script[nonce]").nonce) || "";
    var st = document.createElement("style");
    st.setAttribute("data-cowok-bridge-css", "1");
    if (activeNonce) st.setAttribute("nonce", activeNonce);
    st.textContent = [\n      ${BRIDGE_CSS_LINES}\n    ].join("\\n");
    document.head.appendChild(st);
  }
  function syncStoryboardProgress(stage, rawPct) {
    var host = stage || document;
    var pct = Math.max(0, Math.min(100, Math.round(Number(rawPct) || 0)));
    if (host.style && host.style.setProperty) host.style.setProperty("--cowok-hf-progress", (pct / 100).toFixed(3));
    if (host.setAttribute) host.setAttribute("data-cowok-progress", String(pct));
    host.querySelectorAll('[data-cowok-motion="hyperframes-scrubber"],[role="slider"]').forEach(function(sc) {
      sc.setAttribute("aria-valuenow", String(pct));
      if (sc.tagName === "INPUT") sc.value = String(pct);
    });
    var frames = host.querySelectorAll("[data-cowok-frame],[data-hf-frame],[data-cowok-scene]");
    if (frames.length > 0) {
      var activeIdx = 0;
      for (var fi = 0; fi < frames.length; fi++) {
        var fp = Number(frames[fi].getAttribute("data-cowok-frame") || frames[fi].getAttribute("data-hf-frame") || (frames.length > 1 ? Math.round((fi / (frames.length - 1)) * 100) : 0));
        if (pct >= fp) activeIdx = fi;
      }
      for (var fj = 0; fj < frames.length; fj++) {
        var isCur = fj === activeIdx;
        frames[fj].setAttribute("data-active", String(isCur));
        if (isCur) frames[fj].removeAttribute("hidden");
        else frames[fj].hidden = true;
      }
    }
  }
  var __cowokBridgeRafIds = [];
  function trackBridgeRaf(id) { if (id) __cowokBridgeRafIds.push(id); return id; }
  function cancelBridgeRafs() {
    if (typeof cancelAnimationFrame === "function") { while (__cowokBridgeRafIds.length > 0) cancelAnimationFrame(__cowokBridgeRafIds.pop()); }
    else { __cowokBridgeRafIds.length = 0; }
  }`;
}

function buildHyperframesPlayAndLifecycleSnippet(): string {
  return `  function toggleHyperframesPlay(btn) {
    var stage = (btn.closest && btn.closest("[data-cowok-storyboard],[data-hf-stage]")) || document;
    var rm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (rm) { syncStoryboardProgress(stage, 100); btn.setAttribute("data-playing", "false"); btn.setAttribute("aria-pressed", "false"); return; }
    if (btn.getAttribute("data-playing") === "true") { btn.setAttribute("data-playing", "false"); btn.setAttribute("aria-pressed", "false"); cancelBridgeRafs(); return; }
    btn.setAttribute("data-playing", "true"); btn.setAttribute("aria-pressed", "true");
    var startTs = typeof performance !== "undefined" ? performance.now() : Date.now(), dur = 1200;
    var stepPlay = function(nowTs) {
      if (btn.getAttribute("data-playing") !== "true" || document.hidden || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
        cancelBridgeRafs(); btn.setAttribute("data-playing", "false"); btn.setAttribute("aria-pressed", "false"); return;
      }
      var p = Math.min(1, ((nowTs || Date.now()) - startTs) / dur);
      syncStoryboardProgress(stage, Math.round(p * 100));
      if (p < 1 && typeof requestAnimationFrame === "function") trackBridgeRaf(requestAnimationFrame(stepPlay));
      else { btn.setAttribute("data-playing", "false"); btn.setAttribute("aria-pressed", "false"); }
    };
    syncStoryboardProgress(stage, 0);
    if (typeof requestAnimationFrame === "function") trackBridgeRaf(requestAnimationFrame(stepPlay));
    else { syncStoryboardProgress(stage, 100); btn.setAttribute("data-playing", "false"); btn.setAttribute("aria-pressed", "false"); }
  }
  if (!window.__cowokMotionLifecycleBound) {
    window.__cowokMotionLifecycleBound = true;
    window.addEventListener("beforeprint", function() {
      document.querySelectorAll("[data-cowok-motion],[data-hf-reveal]").forEach(function(el) {
        el.classList.add("cowok-in-view"); el.style.opacity = "1"; el.style.transform = "none";
      });
    });
    document.addEventListener("visibilitychange", function() {
      if (document.hidden) { cancelBridgeRafs(); }
      else if (Array.isArray(window.__cowokCanvasResumeFns)) {
        var fns = window.__cowokCanvasResumeFns.slice();
        for (var rIdx = 0; rIdx < fns.length; rIdx++) { if (typeof fns[rIdx] === "function") fns[rIdx](); }
      }
    });
    if (typeof window.matchMedia === "function") {
      var rmMedia = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (rmMedia && typeof rmMedia.addEventListener === "function") rmMedia.addEventListener("change", function(ev) { if (ev && ev.matches) cancelBridgeRafs(); });
    }
  }`;
}

function buildMotionRevealAndPointerSnippet(): string {
  return `  function hydrateRevealAndPointerMotion(el, kind, reduced) {
    if ((kind === "reveal" || kind === "reveal-up" || kind === "reveal-left" || kind === "reveal-right" || kind === "scale-in" || kind === "stagger" || kind === "char-blur-reveal" || kind === "mask-gradient-sweep" || kind === "seeded-tile-dissolve" || kind === "canvas-destination-out-wipe") && !el.classList.contains("cowok-in-view") && el.getAttribute("data-cowok-replaying") !== "1") {
      if (kind === "stagger") {
        var children = el.children || [];
        for (var sIdx = 0; sIdx < children.length; sIdx++) children[sIdx].style.transitionDelay = Math.min(sIdx * 65, 520) + "ms";
      } else {
        var explicitDelay = Number(el.getAttribute("data-cowok-delay") || el.getAttribute("data-delay") || "0");
        if (Number.isFinite(explicitDelay) && explicitDelay > 0) el.style.transitionDelay = Math.min(explicitDelay, 800) + "ms";
      }
      if (reduced || typeof IntersectionObserver !== "function") { el.classList.add("cowok-in-view"); }
      else {
        try {
          var io = new IntersectionObserver(function(entries) {
            for (var i = 0; i < entries.length; i++) { if (entries[i].isIntersecting) { el.classList.add("cowok-in-view"); io.disconnect(); } }
          }, { threshold: 0.05 });
          io.observe(el);
          setTimeout(function() { el.classList.add("cowok-in-view"); }, 450);
        } catch (_) { el.classList.add("cowok-in-view"); }
      }
    }
    if (!reduced && (kind === "tilt" || kind === "tilt-3d" || kind === "spotlight" || kind === "magnetic" || kind === "depth-relight-cursor" || kind === "lens-refraction-card") && !el.getAttribute("data-cowok-bound")) {
      el.setAttribute("data-cowok-bound", "1");
      el.addEventListener("pointermove", function(ev) {
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!r || !r.width || !r.height) return;
        var rx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), ry = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
        if (kind === "spotlight" || kind === "depth-relight-cursor" || kind === "lens-refraction-card") {
          el.style.setProperty("--cowok-spot-x", Math.round(rx * 100) + "%"); el.style.setProperty("--cowok-spot-y", Math.round(ry * 100) + "%");
          el.style.setProperty("--mx", Math.round(ev.clientX - r.left) + "px"); el.style.setProperty("--my", Math.round(ev.clientY - r.top) + "px");
        } else if (kind === "magnetic") {
          el.style.transform = "translate3d(" + ((rx - 0.5) * 10).toFixed(1) + "px," + ((ry - 0.5) * 10).toFixed(1) + "px,0)";
        } else {
          var maxTilt = kind === "tilt-3d" ? 11 : 12;
          el.style.setProperty("--cowok-glare-x", Math.round(rx * 100) + "%"); el.style.setProperty("--cowok-glare-y", Math.round(ry * 100) + "%");
          el.style.transform = "perspective(1100px) rotateX(" + ((0.5 - ry) * maxTilt).toFixed(2) + "deg) rotateY(" + ((rx - 0.5) * maxTilt).toFixed(2) + "deg)";
        }
      });
      el.addEventListener("pointerleave", function() { if (kind === "tilt" || kind === "tilt-3d" || kind === "magnetic") el.style.transform = ""; });
    }
  }`;
}

function buildMotionMarqueeCounterScrubberSnippet(): string {
  return `  function hydrateMarqueeCounterScrubber(el, kind, reduced) {
    if (kind === "marquee" && !el.getAttribute("data-cowok-marquee-cloned") && el.children && el.children.length > 0) {
      el.setAttribute("data-cowok-marquee-cloned", "1");
      var track = document.createElement("div");
      track.className = "cowok-marquee-track";
      var origChildren = Array.prototype.slice.call(el.children);
      for (var mIdx = 0; mIdx < origChildren.length; mIdx++) track.appendChild(origChildren[mIdx]);
      for (var cIdx = 0; cIdx < origChildren.length; cIdx++) {
        var clone = origChildren[cIdx].cloneNode(true);
        if (clone && clone.setAttribute) clone.setAttribute("aria-hidden", "true");
        track.appendChild(clone);
      }
      el.appendChild(track);
    }
    if (kind === "counter" && !el.getAttribute("data-cowok-counted")) {
      el.setAttribute("data-cowok-counted", "1");
      var origTxt = String(el.textContent || ""), rawAttr = el.getAttribute("data-cowok-target") || el.getAttribute("data-target") || origTxt;
      var numMatch = String(rawAttr).match(/-?\\d+(?:\\.\\d+)?/), rawTarget = numMatch ? Number(numMatch[0]) : NaN;
      if (Number.isFinite(rawTarget) && !reduced && rawTarget > 0) {
        var decimals = numMatch[0].indexOf(".") >= 0 ? numMatch[0].split(".")[1].length : 0;
        var templateTxt = origTxt.trim() && /\\d/.test(origTxt) ? origTxt : String(rawAttr);
        var startTs = typeof performance !== "undefined" ? performance.now() : Date.now(), animDur = 900;
        var stepCounter = function(nowTs) {
          var p = Math.max(0, Math.min(1, ((nowTs || Date.now()) - startTs) / animDur));
          el.textContent = templateTxt.replace(/-?\\d+(?:\\.\\d+)?/, (rawTarget * (1 - Math.pow(1 - p, 3))).toFixed(decimals));
          if (p < 1 && typeof requestAnimationFrame === "function") requestAnimationFrame(stepCounter);
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(stepCounter);
      }
    }
    if (kind === "hyperframes-scrubber" && el.tagName !== "INPUT") {
      if (!el.getAttribute("role")) el.setAttribute("role", "slider");
      if (!el.getAttribute("tabindex")) el.setAttribute("tabindex", "0");
      if (!el.getAttribute("aria-valuemin")) el.setAttribute("aria-valuemin", "0");
      if (!el.getAttribute("aria-valuemax")) el.setAttribute("aria-valuemax", "100");
      if (!el.getAttribute("aria-valuenow")) el.setAttribute("aria-valuenow", "0");
    }
  }`;
}

function buildMotionCanvasAndScrollSnippet(): string {
  return `  function hydrateCanvasMotion(el, kind, reduced) {
    if (String(el.tagName || "").toUpperCase() !== "CANVAS" || (kind !== "constellation" && kind !== "particles" && kind !== "aurora") || el.getAttribute("data-cowok-canvas-bound")) return;
    el.setAttribute("data-cowok-canvas-bound", "1");
    try {
      var ctx = el.getContext && el.getContext("2d");
      if (!ctx) return;
      var cw = el.width || el.clientWidth || 960, ch = el.height || el.clientHeight || 320;
      if (!el.width) el.width = cw;
      if (!el.height) el.height = ch;
      var ptr = { x: cw * 0.5, y: ch * 0.5, active: false }, nodes = [], phase = 0, canvasPausedByHidden = false;
      el.addEventListener("pointermove", function(ev) {
        var rc = el.getBoundingClientRect();
        if (!rc.width || !rc.height) return;
        ptr.x = ((ev.clientX - rc.left) / rc.width) * cw; ptr.y = ((ev.clientY - rc.top) / rc.height) * ch; ptr.active = true;
      });
      el.addEventListener("pointerleave", function() { ptr.active = false; });
      for (var nIdx = 0; nIdx < 32; nIdx++) nodes.push({ x: (nIdx * 137) % Math.max(120, cw), y: (nIdx * 83) % Math.max(80, ch), vx: ((nIdx % 5) - 2) * 0.35 + 0.18, vy: ((nIdx % 3) - 1) * 0.32 + 0.14, r: (nIdx % 3) + 1.6 });
      var rootStyle = typeof getComputedStyle === "function" && document.documentElement ? getComputedStyle(document.documentElement) : null;
      var primaryCol = (rootStyle && (rootStyle.getPropertyValue("--action-primary").trim() || rootStyle.getPropertyValue("--human-accent").trim())) || "currentColor";
      var agentCol = (rootStyle && (rootStyle.getPropertyValue("--action-agent").trim() || rootStyle.getPropertyValue("--agent-accent").trim())) || primaryCol;
      var renderCanvasFrame = function() {
        if (!el.isConnected) return;
        if (document.hidden) { canvasPausedByHidden = true; cancelBridgeRafs(); return; }
        canvasPausedByHidden = false; phase += 0.018; ctx.clearRect(0, 0, cw, ch);
        if (kind === "aurora") {
          ctx.save();
          ctx.globalAlpha = 0.22;
          var g1 = ctx.createRadialGradient(cw * (0.35 + Math.sin(phase) * 0.14), ch * 0.45, 20, cw * 0.4, ch * 0.5, cw * 0.55);
          g1.addColorStop(0, primaryCol); g1.addColorStop(1, "transparent"); ctx.fillStyle = g1; ctx.fillRect(0, 0, cw, ch);
          ctx.globalAlpha = 0.18;
          var g2 = ctx.createRadialGradient(cw * (0.68 + Math.cos(phase * 0.8) * 0.12), ch * 0.52, 16, cw * 0.65, ch * 0.5, cw * 0.5);
          g2.addColorStop(0, agentCol); g2.addColorStop(1, "transparent"); ctx.fillStyle = g2; ctx.fillRect(0, 0, cw, ch);
          ctx.restore();
        }
        for (var a = 0; a < nodes.length; a++) {
          var nd = nodes[a];
          if (!reduced) { nd.x = (nd.x + nd.vx + cw) % cw; nd.y = (nd.y + nd.vy + ch) % ch; if (ptr.active) { nd.x += (ptr.x - nd.x) * 0.008; nd.y += (ptr.y - nd.y) * 0.008; } }
          ctx.save(); ctx.globalAlpha = a % 4 === 0 ? 0.9 : 0.88;
          ctx.fillStyle = a % 4 === 0 ? agentCol : primaryCol; ctx.beginPath(); ctx.arc(nd.x, nd.y, Math.max(nd.r, 2.4), 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          for (var b = a + 1; b < nodes.length; b++) {
            var nb = nodes[b], dx = nd.x - nb.x, dy = nd.y - nb.y, distSq = dx * dx + dy * dy;
            if (distSq < 18500) { ctx.save(); ctx.globalAlpha = (1 - distSq / 18500) * 0.36; ctx.strokeStyle = primaryCol; ctx.lineWidth = 1.15; ctx.beginPath(); ctx.moveTo(nd.x, nd.y); ctx.lineTo(nb.x, nb.y); ctx.stroke(); ctx.restore(); }
          }
        }
        if (!reduced && typeof requestAnimationFrame === "function") trackBridgeRaf(requestAnimationFrame(renderCanvasFrame));
      };
      window.__cowokCanvasResumeFns.push(function() { if (canvasPausedByHidden && !document.hidden && !reduced && el.isConnected) renderCanvasFrame(); });
      renderCanvasFrame();
    } catch (_) {}
  }`;
}

function buildHydrateDeclarativeMotionSnippet(): string {
  return `  function hydrateDeclarativeMotion() {
    var reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!Array.isArray(window.__cowokCanvasResumeFns)) window.__cowokCanvasResumeFns = [];
    document.querySelectorAll("[data-cowok-motion]").forEach(function(el) {
      var kind = String(el.getAttribute("data-cowok-motion") || "").toLowerCase();
      hydrateRevealAndPointerMotion(el, kind, reduced);
      hydrateMarqueeCounterScrubber(el, kind, reduced);
      hydrateCanvasMotion(el, kind, reduced);
    });
    if (!window.__cowokUpdateScrollMotion) {
      window.__cowokUpdateScrollMotion = function() {
        var rmNow = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        var docH = Math.max(1, (document.documentElement.scrollHeight || 1) - (window.innerHeight || 0));
        document.documentElement.style.setProperty("--cowok-scroll-progress", Math.max(0, Math.min(1, (window.scrollY || 0) / docH)).toFixed(4));
        if (rmNow) return;
        var liveParallax = document.querySelectorAll("[data-cowok-motion='parallax']");
        for (var pIdx = 0; pIdx < liveParallax.length; pIdx++) {
          var pEl = liveParallax[pIdx], speed = Number(pEl.getAttribute("data-cowok-speed") || "0.14");
          if (Number.isFinite(speed)) {
            var offset = Math.round(((window.scrollY || 0) * speed * 10)) / 10;
            pEl.style.transform = "translate3d(0," + (-Math.min(48, Math.max(-48, offset * 0.15))) + "px,0)";
          }
        }
      };
    }
    if (!window.__cowokScrollMotionBound && (document.querySelector("[data-cowok-motion='parallax']") || document.querySelector("[data-cowok-motion='scroll-progress']"))) {
      window.__cowokScrollMotionBound = true;
      window.addEventListener("scroll", window.__cowokUpdateScrollMotion, { passive: true });
    }
    if (document.querySelector("[data-cowok-motion='parallax']") || document.querySelector("[data-cowok-motion='scroll-progress']")) window.__cowokUpdateScrollMotion();
  }`;
}

function buildFixtureHydrationSnippet(labels?: SandboxSubStateLabels): string {
  const merged = { ...DEFAULT_SUBSTATE_LABELS, ...labels };
  const labelMapJson = safeInlineJson({
    LOADING: [merged.loadingTitle, merged.loadingBody],
    EMPTY: [merged.emptyTitle, merged.emptyBody],
    ERROR: [merged.errorTitle, merged.errorBody],
  });
  return `  var SUBSTATE_TEXT = (typeof RUNTIME_SUBSTATE_TEXT !== "undefined" && RUNTIME_SUBSTATE_TEXT) ? RUNTIME_SUBSTATE_TEXT : ${labelMapJson};
  function applyHeaderSubState(hdr, norm, parsedRows) {
    if (!hdr) return;
    var h2 = hdr.querySelector("h2"), p = hdr.querySelector("p");
    if (h2 && !h2.getAttribute("data-orig")) h2.setAttribute("data-orig", h2.textContent || "");
    if (p && !p.getAttribute("data-orig")) p.setAttribute("data-orig", p.textContent || "");
    var copy = SUBSTATE_TEXT[norm];
    if (copy && h2 && p) { h2.textContent = copy[0]; p.textContent = copy[1]; }
    else if (h2 && p) { h2.textContent = h2.getAttribute("data-orig") || h2.textContent; p.textContent = p.getAttribute("data-orig") || p.textContent; }
    if (parsedRows.length > 0 && h2 && p) {
      var r0 = parsedRows[0] || {}, r1 = parsedRows[1] || r0;
      if (r0.value) h2.textContent = String(r0.key ? (r0.key + ": " + r0.value) : r0.value);
      if (r1.value && r1 !== r0) p.textContent = String(r1.key ? (r1.key + ": " + r1.value) : r1.value);
    }
  }
  function syncSubstateTabPanels(norm) {
    if (!document.querySelectorAll) return;
    var targetTok = String(norm || "DEFAULT").trim().toLowerCase();
    var aliases = ${safeInlineJson(SUBSTATE_TEXT_ALIASES)};
    var panelEls = Array.prototype.slice.call(document.querySelectorAll("[data-cowok-tab-panel],[data-cowok-panel]"));
    if (panelEls.length === 0) return;
    var groups = [];
    function normPanelTok(raw) { var k = String(raw || "").trim().toLowerCase(); return k ? (aliases[k] || "") : ""; }
    function getBucket(root) {
      for (var i = 0; i < groups.length; i++) { if (groups[i].root === root) return groups[i]; }
      var b = { root: root, items: [], toks: Object.create(null), tokCount: 0 };
      groups.push(b);
      return b;
    }
    panelEls.forEach(function(p) {
      var raw = p.getAttribute("data-cowok-tab-panel") || p.getAttribute("data-cowok-panel") || "";
      var tok = normPanelTok(raw);
      if (!tok) return;
      var root = (p.closest && p.closest('[data-cowok-motion="tabs"]')) || document;
      var b = getBucket(root);
      b.items.push({ el: p, tok: tok });
      if (!b.toks[tok]) { b.toks[tok] = true; b.tokCount += 1; }
    });
    groups.forEach(function(b) {
      if (b.tokCount < 3 || !b.toks[targetTok]) return;
      b.items.forEach(function(entry) {
        var show = entry.tok === targetTok;
        entry.el.hidden = !show;
        entry.el.setAttribute("aria-hidden", String(!show));
        if (entry.el.classList) { entry.el.classList.toggle("active", show); entry.el.classList.toggle("is-active", show); }
      });
      b.root.querySelectorAll("[data-cowok-tab]").forEach(function(tb) {
        var tok = normPanelTok(tb.getAttribute("data-cowok-tab")) || normPanelTok(tb.textContent);
        if (!tok) return;
        var act = tok === targetTok;
        tb.setAttribute("aria-selected", String(act));
        if (tb.classList) { tb.classList.toggle("active", act); tb.classList.toggle("is-active", act); }
      });
    });
  }
  function applyFixtureHydration(variant, fixtureJson) {
    if (!document.body) return;
    ensureFixtureAndHoverStyleTag();
    var norm = String(variant || "DEFAULT").toUpperCase();
    document.body.setAttribute("data-ff-substate", norm);
    document.querySelectorAll("[data-ff-fixture-slot]").forEach(function(el){ el.textContent = norm; });
    syncSubstateTabPanels(norm);
    var parsedRows = [];
    try {
      var rawObj = fixtureJson ? JSON.parse(String(fixtureJson)) : null;
      if (rawObj && Array.isArray(rawObj.rows)) parsedRows = rawObj.rows;
      else if (rawObj && typeof rawObj === "object") parsedRows = Object.keys(rawObj).map(function(k){ return { key: k, value: String(rawObj[k]) }; });
    } catch (_) {}
    applyHeaderSubState(document.querySelector('[data-ff-id="sec-header"]'), norm, parsedRows);
    publishElementRects();
  }`;
}

function buildCtaHoverAndTelemetrySnippet(): string {
  return `  function applyCtaHoverSync(ffId, hovered) {
    if (!ffId || !document.querySelectorAll) return;
    try {
      ensureFixtureAndHoverStyleTag();
      var target = document.querySelector('[data-ff-id="' + CSS.escape(ffId) + '"]');
      if (!target) return;
      if (hovered) target.setAttribute("data-ff-hovered", "true");
      else target.removeAttribute("data-ff-hovered");
    } catch (_) {}
  }
  var pendingRectsRaf = 0;
  function scheduleElementRectsPublish() {
    if (typeof requestAnimationFrame !== "function") { publishElementRects(); return; }
    if (pendingRectsRaf) return;
    pendingRectsRaf = requestAnimationFrame(function() { pendingRectsRaf = 0; publishElementRects(); });
  }
  var lastOverflowBySlide = {};
  function emitOverflowTelemetry(slideEl, ffId) {
    if (!bridgePort || !slideEl || !slideEl.clientHeight) return;
    var sh = Math.round(slideEl.scrollHeight || 0), ch = Math.round(slideEl.clientHeight || 0);
    if (ch <= 0) return;
    var overflowPx = Math.max(0, sh - ch), uid = slideEl.getAttribute ? slideEl.getAttribute("data-slide-uid") : null;
    var slides = document.querySelectorAll(".slide"), idx = 0;
    for (var i = 0; i < slides.length; i++) { if (slides[i] === slideEl) { idx = i; break; } }
    var slideKey = uid || String(idx), prevOverflow = lastOverflowBySlide[slideKey] || 0;
    lastOverflowBySlide[slideKey] = overflowPx;
    if (overflowPx > 0 || prevOverflow > 0) {
      bridgePort.postMessage({ type: "SLIDE_OVERFLOW_WARN", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, slideIndex: idx, slideUid: uid || undefined, ffId: ffId || undefined, scrollHeight: sh, clientHeight: ch, overflowPx: overflowPx });
    }
  }
  function isSafeClientUrl(u) {
    var t = String(u || "").trim();
    if (!t || t.indexOf("..") !== -1) return false;
    var low = t.replace(/\\s+/g, "").toLowerCase();
    if (low.indexOf("javascript:") === 0 || low.indexOf("vbscript:") === 0 || low.indexOf("data:") === 0 || low.indexOf("//") === 0) return false;
    return low.indexOf("https://") === 0 || low.indexOf("/assets/") === 0 || low.indexOf("assets/") === 0 || low.indexOf("presentations/") === 0 || low.indexOf("slides/") === 0;
  }`;
}

function buildPatchByFfIdSnippet(): string {
  return `  function resolvePatchTarget(slideUid, ffId) {
    var escFf = CSS.escape(ffId);
    if (slideUid) {
      var scoped = document.querySelector('section[data-slide-uid="' + CSS.escape(String(slideUid)) + '"] [data-ff-id="' + escFf + '"]');
      if (scoped) return scoped;
      if (document.querySelectorAll("section[data-slide-uid]").length > 0) return null;
    }
    var exact = document.querySelector('[data-ff-id="' + escFf + '"]');
    if (exact || document.querySelectorAll("section[data-slide-uid]").length > 0) return exact;
    if (/-headline$/.test(ffId)) return document.querySelector('[data-ff-id="ff-slide-headline"]');
    if (/-body$/.test(ffId)) return document.querySelector('[data-ff-id="ff-slide-subtitle"]');
    if (/-eyebrow$/.test(ffId)) return document.querySelector('[data-ff-id="ff-slide-eyebrow"]');
    if (!slideUid && document.querySelectorAll("section[data-slide-uid]").length === 0) {
      return document.querySelector("[data-ff-id]");
    }
    return null;
  }
  function applyPatchByFfId(frame) {
    var ffId = frame && frame.ffId ? String(frame.ffId) : "";
    if (!ffId || !/^[a-zA-Z0-9_-]{1,64}$/.test(ffId) || !document.querySelector) return;
    try {
      var target = resolvePatchTarget(frame.slideUid, ffId);
      if (!target) return;
      if (frame.slotKind === "bullet" && Array.isArray(frame.bulletItems)) {
        while (target.firstChild) target.removeChild(target.firstChild);
        for (var bi = 0; bi < Math.min(frame.bulletItems.length, 24); bi++) { var li = document.createElement("li"); li.textContent = String(frame.bulletItems[bi] || ""); target.appendChild(li); }
      } else if (frame.slotKind === "image" && typeof frame.textContent === "string") {
        if (isSafeClientUrl(frame.textContent)) target.setAttribute("src", frame.textContent.trim());
      } else if (frame.slotKind === "color" && typeof frame.textContent === "string") {
        var cVal = frame.textContent.trim(), cLow = cVal.toLowerCase();
        if (cVal && cLow.indexOf("\\\\") === -1 && cLow.indexOf("url(") === -1 && cLow.indexOf("expression(") === -1) target.style.color = cVal;
      } else if (frame.slotKind === "chart_json") {
        var cJson = typeof frame.chartsJson === "string" ? frame.chartsJson : (typeof frame.textContent === "string" ? frame.textContent : "");
        if (cJson && cJson.length <= 65536) target.setAttribute("data-charts-json", cJson);
      } else if (typeof frame.textContent === "string") { target.textContent = frame.textContent; }
      if (typeof frame.chartsJson === "string" && frame.chartsJson.length <= 65536) { target.setAttribute("data-charts-json", frame.chartsJson); if (typeof hydrateEmbeddedCharts === "function") hydrateEmbeddedCharts(); }
      else if (frame.slotKind === "chart_json" && typeof hydrateEmbeddedCharts === "function") hydrateEmbeddedCharts();
      if (frame.safeStyles && typeof frame.safeStyles === "object") {
        var ALLOWED_STYLES = ["color", "backgroundColor", "fontSize", "fontWeight", "fontFamily", "lineHeight", "letterSpacing", "textAlign", "borderColor", "padding", "margin", "gap", "borderRadius", "opacity", "display"];
        for (var k in frame.safeStyles) {
          var val = ALLOWED_STYLES.indexOf(k) !== -1 ? String(frame.safeStyles[k] || "") : "", lowerVal = val.toLowerCase();
          if (val && lowerVal.indexOf("\\\\") === -1 && lowerVal.indexOf("url(") === -1 && lowerVal.indexOf("@import") === -1 && lowerVal.indexOf("javascript:") === -1 && lowerVal.indexOf("expression(") === -1) target.style[k] = val;
        }
      }
      if (typeof applyEditPlaneExtendedPatch === "function") applyEditPlaneExtendedPatch(target, frame);
      emitOverflowTelemetry(target.closest ? (target.closest(".slide") || document.querySelector(".slide.active")) : document.querySelector(".slide.active"), ffId);
      scheduleElementRectsPublish();
      if (bridgePort) bridgePort.postMessage({ type: "PATCH_ACK", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, slideUid: frame.slideUid || undefined, ffId: ffId, appliedAtMs: Date.now() });
    } catch (_) {}
  }`;
}

function buildDeckNavAndRectsSnippet(): string {
  return `  function applyDeckKeyNav(direction, targetIndex) {
    var slides = document.querySelectorAll(".slide");
    if (!slides || slides.length === 0 || !bridgePort) return;
    var activeIdx = 0;
    for (var i = 0; i < slides.length; i++) { if (slides[i].classList && slides[i].classList.contains("active")) { activeIdx = i; break; } }
    var nextIdx = activeIdx;
    if (direction === "next") nextIdx = Math.min(slides.length - 1, activeIdx + 1);
    else if (direction === "prev") nextIdx = Math.max(0, activeIdx - 1);
    else if (direction === "goto" && typeof targetIndex === "number") nextIdx = Math.max(0, Math.min(slides.length - 1, targetIndex));
    for (var j = 0; j < slides.length; j++) { if (slides[j].classList) slides[j].classList.toggle("active", j === nextIdx); }
    var activeSlideEl = slides[nextIdx], uid = activeSlideEl && activeSlideEl.getAttribute ? activeSlideEl.getAttribute("data-slide-uid") : null;
    bridgePort.postMessage({ type: "SLIDE_CHANGE", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, slideIndex: nextIdx, slideUid: uid || undefined });
    if (activeSlideEl && activeSlideEl.clientHeight > 0 && activeSlideEl.scrollHeight > activeSlideEl.clientHeight) {
      bridgePort.postMessage({ type: "SLIDE_OVERFLOW_WARN", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, slideIndex: nextIdx, scrollHeight: activeSlideEl.scrollHeight, clientHeight: activeSlideEl.clientHeight });
    }
    publishElementRects();
  }
  var __cowokAutoFfCounter = 0;
  function ensureAutoFfIds() {
    if (!document.body || !document.querySelectorAll) return;
    var used = Object.create(null);
    document.querySelectorAll("[data-ff-id]").forEach(function(n) {
      var id = String(n.getAttribute("data-ff-id") || "").trim();
      if (id) used[id] = true;
    });
    var candidates = document.querySelectorAll("h1,h2,h3,h4,h5,h6,p,button,a,label,li,th,td,blockquote,figcaption,section,article,header,footer,nav,main,aside,[role='button'],.card,.kpi,.badge,span,div");
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (!el || el.hasAttribute("data-ff-id") || el.getAttribute("data-cowok-ignore") === "1") continue;
      if (el.closest && el.closest("svg")) continue;
      var tag = String(el.tagName || "div").toLowerCase();
      if (tag === "div" || tag === "span") {
        var cls = String(el.className || "");
        var isComponentRole = /card|kpi|badge|pill|btn|chip|stat|metric|header|hero/i.test(cls) || el.getAttribute("role") === "button";
        var isLeafText = el.children && el.children.length === 0 && String(el.textContent || "").trim().length > 0 && String(el.textContent || "").trim().length <= 400;
        if (!isComponentRole && !isLeafText) continue;
      } else {
        var isContainer = tag === "section" || tag === "article" || tag === "header" || tag === "footer" || tag === "nav" || tag === "main" || tag === "aside";
        var txtLen = String(el.textContent || "").trim().length;
        if (!isContainer && txtLen === 0) continue;
      }
      var nextId = "";
      do { nextId = "ff-auto-" + tag + "-" + (++__cowokAutoFfCounter); } while (used[nextId]);
      used[nextId] = true;
      el.setAttribute("data-ff-id", nextId);
    }
  }
  function publishElementRects() {
    if (!bridgePort || !document.querySelectorAll) return;
    ensureAutoFfIds();
    var rects = Object.create(null), nodes = document.querySelectorAll("[data-ff-id]"), count = Math.min(nodes.length, 256);
    for (var i = 0; i < count; i++) {
      var el = nodes[i], id = String(el.getAttribute("data-ff-id") || "").slice(0, 200), lowId = id.toLowerCase();
      if (!id || lowId === "__proto__" || lowId === "constructor" || lowId === "prototype" || !el.getBoundingClientRect) continue;
      var r = el.getBoundingClientRect();
      var txt = String(el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 300);
      var tag = String(el.tagName || "div").toLowerCase().slice(0, 64);
      rects[id] = { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), text: txt || undefined, tagName: tag };
    }
    bridgePort.postMessage({ type: "ELEMENT_RECTS", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, rects: rects });
  }`;
}

function buildSkinSwapSnippet(): string {
  return `  var currentStageSkin = "brand-color", currentStageSkinVars = null;
  var SKETCH_ART_CSS = [\n    ${SKETCH_ART_CSS_LINES}\n  ].join("\\n");
  function syncSketchArtStyleTag(enabled) {
    if (!document.head) return;
    var allExisting = document.querySelectorAll("#cowok-sketch-paper-art");
    if (!enabled) {
      allExisting.forEach(function(n) { if (n && n.parentNode) n.parentNode.removeChild(n); });
      return;
    }
    var existing = allExisting.length > 0 ? allExisting[0] : null;
    for (var di = 1; di < allExisting.length; di++) {
      if (allExisting[di] && allExisting[di].parentNode) allExisting[di].parentNode.removeChild(allExisting[di]);
    }
    if (!existing) {
      existing = document.createElement("style"); existing.id = "cowok-sketch-paper-art";
      var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || (document.querySelector("script[nonce]") && document.querySelector("script[nonce]").nonce) || "";
      if (activeNonce) { existing.setAttribute("nonce", activeNonce); existing.nonce = activeNonce; }
      existing.textContent = SKETCH_ART_CSS;
    }
    document.head.appendChild(existing);
  }
  function applyStageCssVars(root, cssVars) {
    if (!cssVars || typeof cssVars !== "object") return;
    var keys = Object.keys(cssVars);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k && k.indexOf("--") === 0 && /^--[a-zA-Z0-9_-]{1,64}$/.test(k)) {
        var v = String(cssVars[k] || "").trim();
        if (v && v.length <= 128 && sanitizeCss(v)) root.style.setProperty(k, v);
      }
    }
  }
  function applyStageSkinSwap(skin, cssVars) {
    try {
      var root = document.documentElement;
      if (!root) return;
      var safeSkin = skin === "sketch-paper" ? "sketch-paper" : "brand-color";
      currentStageSkin = safeSkin; currentStageSkinVars = cssVars && typeof cssVars === "object" ? cssVars : null;
      root.setAttribute("data-stage-skin", safeSkin);
      if (safeSkin === "sketch-paper") { applyStageCssVars(root, cssVars); syncSketchArtStyleTag(true); }
      else {
        syncSketchArtStyleTag(false);
        var clearKeys = ["--stage-sketch-bg", "--stage-sketch-card", "--stage-sketch-ink", "--stage-sketch-muted", "--stage-sketch-border", "--stage-sketch-grid", "--stage-sketch-shadow"];
        for (var ci = 0; ci < clearKeys.length; ci++) root.style.removeProperty(clearKeys[ci]);
        if (document.body) { document.body.style.removeProperty("background-color"); document.body.style.removeProperty("color"); }
        applyStageCssVars(root, cssVars);
      }
      scheduleElementRectsPublish();
    } catch (_) {}
  }
  function applyReducedMotion(enabled) {
    try {
      var root = document.documentElement;
      if (!root) return;
      var active = Boolean(enabled);
      root.setAttribute("data-cowok-reduced-motion", active ? "true" : "false");
      if (active) cancelBridgeRafs();
      var existing = document.getElementById("cowok-reduced-motion-style");
      if (!active) { if (existing) existing.remove(); return; }
      if (!existing && document.head) {
        existing = document.createElement("style");
        existing.id = "cowok-reduced-motion-style";
        var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || (document.querySelector("script[nonce]") && document.querySelector("script[nonce]").nonce) || "";
        if (activeNonce) { existing.setAttribute("nonce", activeNonce); existing.nonce = activeNonce; }
        existing.textContent = "[data-cowok-motion],[data-cowok-motion] *,[data-cowok-micro],[data-cowok-micro] *{animation:none!important;transition:none!important;transform:none!important;filter:none!important;opacity:1!important}";
        document.head.appendChild(existing);
      }
    } catch (_) {}
  }
  function applySteeringChip(chipId) {
    try {
      var root = document.documentElement;
      if (!root || !document.head) return;
      var clean = typeof chipId === "string" ? chipId.trim() : "";
      var existing = document.getElementById("cowok-steering-chip-style");
      if (!clean) {
        root.removeAttribute("data-cowok-steering-chip");
        if (existing) existing.remove();
        scheduleElementRectsPublish();
        return;
      }
      var STEERING_CSS = {
        "more-whitespace": "body{padding:26px!important;gap:20px!important} .card,section,article{padding:20px!important;gap:14px!important} .kpi-grid,[style*='grid']{gap:16px!important}",
        "denser-layout": "body{padding:10px!important;gap:6px!important} .card,section,article{padding:8px 10px!important;gap:6px!important} .kpi{padding:6px 8px!important}",
        "softer-corners": ".card,section,article,.kpi,button,.cta,input,select{border-radius:16px!important}",
        "sharper-corners": ".card,section,article,.kpi,button,.cta,input,select{border-radius:2px!important}",
        "stronger-type": "h1,h2,h3,[data-ff-id*='headline']{font-weight:800!important;letter-spacing:-0.02em!important;font-size:1.22em!important} .cta,button{font-weight:700!important;letter-spacing:0.01em!important}"
      };
      var cssText = STEERING_CSS[clean];
      if (!cssText) return;
      root.setAttribute("data-cowok-steering-chip", clean);
      if (!existing) {
        existing = document.createElement("style");
        existing.id = "cowok-steering-chip-style";
        var activeNonce = SCRIPT_NONCE || (document.currentScript && document.currentScript.nonce) || (document.querySelector("script[nonce]") && document.querySelector("script[nonce]").nonce) || "";
        if (activeNonce) { existing.setAttribute("nonce", activeNonce); existing.nonce = activeNonce; }
        document.head.appendChild(existing);
      }
      existing.textContent = cssText;
      scheduleElementRectsPublish();
    } catch (_) {}
  }`;
}

function buildFastHitSnippet(): string {
  return `  window["__jevFast"] = Object.freeze({
    hitAtPoint: function(x, y) {
      if (!document.elementFromPoint) return null;
      var el = document.elementFromPoint(Number(x) || 0, Number(y) || 0), anchor = el && el.closest ? el.closest("[data-ff-id]") : null;
      if (!anchor) return null;
      var r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      return { ffId: String(anchor.getAttribute("data-ff-id") || ""), rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } };
    },
    measureAll: function() { publishElementRects(); }
  });`;
}

function buildChartArcAndBlackoutSnippet(): string {
  return `  function chartRound1(n) { return Math.round(n * 10) / 10; }
  function chartPolar(cx, cy, r, deg) { var rad = deg * Math.PI / 180; return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }; }
  function chartArcD(cx, cy, outerR, innerR, startDeg, endDeg) {
    var span = Math.min(359.99, Math.max(0.1, endDeg - startDeg)), large = span > 180 ? 1 : 0;
    var p1 = chartPolar(cx, cy, outerR, startDeg), p2 = chartPolar(cx, cy, outerR, startDeg + span);
    if (innerR <= 0) return "M " + cx + " " + cy + " L " + chartRound1(p1.x) + " " + chartRound1(p1.y) + " A " + outerR + " " + outerR + " 0 " + large + " 1 " + chartRound1(p2.x) + " " + chartRound1(p2.y) + " Z";
    var p3 = chartPolar(cx, cy, innerR, startDeg + span), p4 = chartPolar(cx, cy, innerR, startDeg);
    return "M " + chartRound1(p1.x) + " " + chartRound1(p1.y) + " A " + outerR + " " + outerR + " 0 " + large + " 1 " + chartRound1(p2.x) + " " + chartRound1(p2.y) + " L " + chartRound1(p3.x) + " " + chartRound1(p3.y) + " A " + innerR + " " + innerR + " 0 " + large + " 0 " + chartRound1(p4.x) + " " + chartRound1(p4.y) + " Z";
  }
  function applyDeckBlackout(mode) {
    if (!document.body) return;
    var existing = document.getElementById("cowok-deck-blackout-layer");
    if (mode !== "black" && mode !== "white") { if (existing) existing.remove(); document.body.removeAttribute("data-cowok-blackout"); return; }
    document.body.setAttribute("data-cowok-blackout", mode);
    if (!existing) {
      existing = document.createElement("div"); existing.id = "cowok-deck-blackout-layer"; existing.setAttribute("aria-hidden", "true");
      existing.style.position = "fixed"; existing.style.inset = "0"; existing.style.zIndex = "2147483647"; existing.style.pointerEvents = "none";
      document.body.appendChild(existing);
    }
    existing.style.backgroundColor = mode === "white" ? "white" : "black";
  }`;
}

export function buildDomAndPatchSnippets(labels?: SandboxSubStateLabels): string {
  return [
    buildUrlAndDomHashSnippet(),
    buildApplySanitizedHtmlSnippet(),
    buildBridgeStyleAndStoryboardSnippet(),
    buildHyperframesPlayAndLifecycleSnippet(),
    buildMotionRevealAndPointerSnippet(),
    buildMotionMarqueeCounterScrubberSnippet(),
    buildMotionCanvasAndScrollSnippet(),
    buildHydrateDeclarativeMotionSnippet(),
    buildFixtureHydrationSnippet(labels),
    buildCtaHoverAndTelemetrySnippet(),
    buildPatchByFfIdSnippet(),
    buildChart2DRenderSnippet(buildChartArcAndBlackoutSnippet()),
    buildDeckNavAndRectsSnippet(),
    buildSkinSwapSnippet(),
    buildFastHitSnippet(),
  ].join("\n");
}
