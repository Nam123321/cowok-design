// @story 15.2
// @implements AC-02, AC-07
// Cowok Design — Figma Dev Importer Plugin (consumes .cowok-figma.json v2)

const MAX_LABEL_LEN = 120;
const HEX_RADIX = 16;
const RGB_CHANNEL_MAX = 255;
const HEX_R_END = 2;
const HEX_G_END = 4;
const HEX_B_END = 6;
const DEFAULT_TEXT_W = 100;
const DEFAULT_TEXT_H = 24;
const DEFAULT_VIEWPORT_W = 1440;
const DEFAULT_VIEWPORT_H = 900;
const UI_WIDTH_PX = 420;
const UI_HEIGHT_PX = 320;
const HEX_RE = /^[0-9a-fA-F]{6}$/;

function sanitizeLabel(raw = "Layer") {
  const cleaned = String(raw)
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL_LEN);
  return cleaned || "Layer";
}

function hexToRgb01(hex) {
  if (typeof hex !== "string") return null;
  const clean = hex.replace(/^#/, "").trim();
  if (!HEX_RE.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, HEX_R_END), HEX_RADIX) / RGB_CHANNEL_MAX,
    g: parseInt(clean.slice(HEX_R_END, HEX_G_END), HEX_RADIX) / RGB_CHANNEL_MAX,
    b: parseInt(clean.slice(HEX_G_END, HEX_B_END), HEX_RADIX) / RGB_CHANNEL_MAX,
  };
}

function collectFontSpecs(fontsRequired = []) {
  const dedup = new Map([["inter::regular", { family: "Inter", style: "Regular" }]]);
  for (const spec of fontsRequired) {
    if (!spec || !spec.family || !spec.style) continue;
    const key = `${String(spec.family).toLowerCase()}::${String(spec.style).toLowerCase()}`;
    dedup.set(key, { family: spec.family, style: spec.style });
  }
  return Array.from(dedup.values());
}

async function loadRequiredFonts(fontsRequired = []) {
  const missing = [];
  for (const spec of collectFontSpecs(fontsRequired)) {
    try {
      await figma.loadFontAsync({ family: spec.family, style: spec.style });
    } catch (err) {
      missing.push(`${spec.family} (${spec.style}): ${err ? err.message : "unavailable"}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`FIGMA_FONT_LOAD_FAILED: Missing fonts -> ${missing.join("; ")}`);
  }
}

async function getLocalCollections(vars) {
  if (typeof vars.getLocalVariableCollectionsAsync === "function") {
    return vars.getLocalVariableCollectionsAsync();
  }
  return typeof vars.getLocalVariableCollections === "function" ? vars.getLocalVariableCollections() : [];
}

async function lookupVariableById(vars, varId) {
  if (typeof vars.getVariableByIdAsync === "function") return vars.getVariableByIdAsync(varId);
  return typeof vars.getVariableById === "function" ? vars.getVariableById(varId) : null;
}

async function getOrCreateVariable(collection, safeName, resolvedType) {
  const vars = figma.variables;
  const ids = Array.isArray(collection.variableIds) ? collection.variableIds : [];
  for (const varId of ids) {
    const existing = await lookupVariableById(vars, varId);
    if (existing && existing.name === safeName && existing.resolvedType === resolvedType) {
      return existing;
    }
  }
  return vars.createVariable(safeName, collection, resolvedType);
}

const VARIABLE_RESOLVERS = {
  COLOR(value) {
    const rgb = hexToRgb01(value);
    return rgb ? { type: "COLOR", value: { ...rgb, a: 1 } } : null;
  },
  FLOAT(value) {
    const num = parseFloat(String(value).replace(/px$/i, ""));
    return Number.isFinite(num) ? { type: "FLOAT", value: num } : null;
  },
};

async function applyDesignVariables(variables = []) {
  if (!Array.isArray(variables) || variables.length === 0 || !figma.variables) return null;
  const existing = await getLocalCollections(figma.variables);
  const found = existing.find((col) => col && col.name === "Cowok Design Tokens");
  const collection = found || figma.variables.createVariableCollection("Cowok Design Tokens");
  const modeId = collection.modes[0].modeId;
  for (const tok of variables) {
    const resolver = VARIABLE_RESOLVERS[tok.kind];
    const resolved = resolver ? resolver(tok.value) : { type: "STRING", value: sanitizeLabel(tok.value) };
    if (!resolved) continue;
    const variable = await getOrCreateVariable(collection, sanitizeLabel(tok.name), resolved.type);
    variable.setValueForMode(modeId, resolved.value);
  }
  return collection;
}

function applyFillsAndStrokes(node, { fillHex, strokeHex, strokeWidthPx = 0, cornerRadiusPx = 0, opacity } = {}) {
  const fillRgb = hexToRgb01(fillHex);
  node.fills = fillRgb ? [{ type: "SOLID", color: fillRgb }] : [];
  const strokeRgb = hexToRgb01(strokeHex);
  if (strokeRgb && strokeWidthPx > 0) {
    node.strokes = [{ type: "SOLID", color: strokeRgb }];
    node.strokeWeight = strokeWidthPx;
  }
  if ("cornerRadius" in node && cornerRadiusPx > 0) node.cornerRadius = cornerRadiusPx;
  if (typeof opacity === "number") node.opacity = Math.max(0, Math.min(1, opacity));
}

function createTextNode(
  { fontLoadSpec, text, fontSizePx = 0, colorHex, x = 0, y = 0, width = DEFAULT_TEXT_W, height = DEFAULT_TEXT_H },
  name,
  applyBounds
) {
  const textNode = figma.createText();
  textNode.name = name;
  if (fontLoadSpec) textNode.fontName = { family: fontLoadSpec.family, style: fontLoadSpec.style };
  textNode.characters = sanitizeLabel(text);
  if (fontSizePx > 0) textNode.fontSize = fontSizePx;
  const textRgb = hexToRgb01(colorHex);
  if (textRgb) textNode.fills = [{ type: "SOLID", color: textRgb }];
  if (applyBounds) {
    textNode.x = x;
    textNode.y = y;
    textNode.resize(Math.max(1, width), Math.max(1, height));
  }
  return textNode;
}

function applyFrameAutoLayout(frame, { layoutMode = "NONE", itemSpacingPx = 0, padding } = {}) {
  if (layoutMode !== "HORIZONTAL" && layoutMode !== "VERTICAL") {
    frame.layoutMode = "NONE";
    return;
  }
  frame.layoutMode = layoutMode;
  frame.itemSpacing = Math.max(0, itemSpacingPx);
  if (!padding) return;
  const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
  frame.paddingTop = Math.max(0, top);
  frame.paddingRight = Math.max(0, right);
  frame.paddingBottom = Math.max(0, bottom);
  frame.paddingLeft = Math.max(0, left);
}

function buildFigmaNode(item = {}) {
  const { children = [], text, name, componentName, id, x = 0, y = 0, width = DEFAULT_VIEWPORT_W, height = DEFAULT_VIEWPORT_H } = item;
  if (text && children.length === 0) {
    return createTextNode(item, sanitizeLabel(name || id), true);
  }
  const frame = figma.createFrame();
  frame.name = sanitizeLabel(componentName || name || id);
  frame.x = x;
  frame.y = y;
  frame.resize(Math.max(1, width), Math.max(1, height));
  applyFillsAndStrokes(frame, item);
  applyFrameAutoLayout(frame, item);
  if (text) frame.appendChild(createTextNode(item, `${sanitizeLabel(name)}_text`, false));
  for (const child of children) frame.appendChild(buildFigmaNode(child));
  return frame;
}

async function importCowokSceneGraphV2(scene = {}) {
  if (scene.schemaVersion !== "2.0") {
    throw new Error("Unsupported .cowok-figma.json schemaVersion (expected 2.0)");
  }
  const { fontsRequired = [], variables = [], title = "Cowok Design Import", viewport = {}, nodes = [] } = scene;
  const { width = DEFAULT_VIEWPORT_W, height = DEFAULT_VIEWPORT_H } = viewport;
  await loadRequiredFonts(fontsRequired);
  await applyDesignVariables(variables);

  const rootFrame = figma.createFrame();
  rootFrame.name = sanitizeLabel(title);
  rootFrame.resize(width, height);
  rootFrame.fills = [];
  for (const node of nodes) rootFrame.appendChild(buildFigmaNode(node));

  figma.currentPage.appendChild(rootFrame);
  figma.currentPage.selection = [rootFrame];
  figma.viewport.scrollAndZoomIntoView([rootFrame]);
  return { importedId: rootFrame.id, nodeCount: nodes.length };
}

function wireFigmaPluginHost() {
  if (typeof figma === "undefined" || !figma.ui) return;
  if (typeof figma.showUI === "function" && typeof __html__ !== "undefined") {
    figma.showUI(__html__, { width: UI_WIDTH_PX, height: UI_HEIGHT_PX });
  }
  figma.ui.onmessage = async (msg) => {
    if (!msg || msg.type !== "import-cowok-scene") return;
    try {
      const res = await importCowokSceneGraphV2(msg.scene);
      figma.ui.postMessage({ type: "import-complete", state: "verified-editable", ...res });
    } catch (err) {
      figma.ui.postMessage({
        type: "import-failed",
        state: "preflight-failed",
        error: err ? err.message : "Import failed",
      });
    }
  };
}

wireFigmaPluginHost();

if (typeof module !== "undefined" && module.exports) {
  module.exports = { importCowokSceneGraphV2, loadRequiredFonts, sanitizeLabel };
}
