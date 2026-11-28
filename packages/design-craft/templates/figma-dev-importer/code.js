// @story 15.2
// @implements AC-02, AC-07
// Cowok Design — Figma Dev Importer Plugin (consumes .cowok-figma.json v2)

function sanitizeLabel(raw) {
  return String(raw || "Layer")
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "Layer";
}

function hexToRgb01(hex) {
  if (!hex || typeof hex !== "string") return null;
  const clean = hex.replace(/^#/, "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return { r, g, b };
}

async function loadRequiredFonts(fontsRequired) {
  const dedup = new Map();
  dedup.set("inter::regular", { family: "Inter", style: "Regular" });
  for (const spec of fontsRequired || []) {
    if (spec && spec.family && spec.style) {
      dedup.set(`${String(spec.family).toLowerCase()}::${String(spec.style).toLowerCase()}`, {
        family: spec.family,
        style: spec.style,
      });
    }
  }
  const missing = [];
  for (const spec of dedup.values()) {
    try {
      await figma.loadFontAsync({ family: spec.family, style: spec.style });
    } catch (err) {
      missing.push(`${spec.family} (${spec.style}): ${err && err.message ? err.message : "unavailable"}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`FIGMA_FONT_LOAD_FAILED: Missing fonts -> ${missing.join("; ")}`);
  }
}

function getOrCreateTokenCollection(name) {
  const existingCollections =
    typeof figma.variables.getLocalVariableCollections === "function"
      ? figma.variables.getLocalVariableCollections()
      : [];
  const found = Array.isArray(existingCollections)
    ? existingCollections.find((col) => col && col.name === name)
    : null;
  return found || figma.variables.createVariableCollection(name);
}

function getOrCreateVariable(collection, safeName, resolvedType) {
  if (Array.isArray(collection.variableIds) && typeof figma.variables.getVariableById === "function") {
    for (const varId of collection.variableIds) {
      const existing = figma.variables.getVariableById(varId);
      if (existing && existing.name === safeName && existing.resolvedType === resolvedType) {
        return existing;
      }
    }
  }
  return figma.variables.createVariable(safeName, collection, resolvedType);
}

function applyDesignVariables(variables) {
  if (!Array.isArray(variables) || variables.length === 0 || !figma.variables) return null;
  const collection = getOrCreateTokenCollection("Cowok Design Tokens");
  const modeId = collection.modes[0].modeId;
  for (const tok of variables) {
    const safeName = sanitizeLabel(tok.name);
    if (tok.kind === "COLOR") {
      const rgb = hexToRgb01(tok.value);
      if (rgb) {
        const v = getOrCreateVariable(collection, safeName, "COLOR");
        v.setValueForMode(modeId, { ...rgb, a: 1 });
      }
    } else if (tok.kind === "FLOAT") {
      const num = parseFloat(String(tok.value).replace(/px$/i, ""));
      if (Number.isFinite(num)) {
        const v = getOrCreateVariable(collection, safeName, "FLOAT");
        v.setValueForMode(modeId, num);
      }
    } else {
      const v = getOrCreateVariable(collection, safeName, "STRING");
      v.setValueForMode(modeId, sanitizeLabel(tok.value));
    }
  }
  return collection;
}

function applyFillsAndStrokes(node, item) {
  const fillRgb = hexToRgb01(item.fillHex);
  node.fills = fillRgb ? [{ type: "SOLID", color: fillRgb }] : [];
  const strokeRgb = hexToRgb01(item.strokeHex);
  if (strokeRgb && item.strokeWidthPx > 0) {
    node.strokes = [{ type: "SOLID", color: strokeRgb }];
    node.strokeWeight = item.strokeWidthPx;
  }
  if ("cornerRadius" in node && typeof item.cornerRadiusPx === "number" && item.cornerRadiusPx > 0) {
    node.cornerRadius = item.cornerRadiusPx;
  }
  if (typeof item.opacity === "number") {
    node.opacity = Math.max(0, Math.min(1, item.opacity));
  }
}

function buildFigmaNode(item) {
  const isText = Boolean(item.text) && (!item.children || item.children.length === 0);
  if (isText) {
    const textNode = figma.createText();
    textNode.name = sanitizeLabel(item.name || item.id);
    if (item.fontLoadSpec) {
      textNode.fontName = {
        family: item.fontLoadSpec.family,
        style: item.fontLoadSpec.style,
      };
    }
    textNode.characters = sanitizeLabel(item.text);
    if (typeof item.fontSizePx === "number" && item.fontSizePx > 0) {
      textNode.fontSize = item.fontSizePx;
    }
    const textRgb = hexToRgb01(item.colorHex);
    if (textRgb) {
      textNode.fills = [{ type: "SOLID", color: textRgb }];
    }
    textNode.x = item.x || 0;
    textNode.y = item.y || 0;
    textNode.resize(Math.max(1, item.width || 100), Math.max(1, item.height || 24));
    return textNode;
  }

  const frame = figma.createFrame();
  frame.name = sanitizeLabel(item.componentName || item.name || item.id);
  frame.x = item.x || 0;
  frame.y = item.y || 0;
  frame.resize(Math.max(1, item.width || 1440), Math.max(1, item.height || 900));
  applyFillsAndStrokes(frame, item);

  if (item.layoutMode === "HORIZONTAL" || item.layoutMode === "VERTICAL") {
    frame.layoutMode = item.layoutMode;
    frame.itemSpacing = Math.max(0, item.itemSpacingPx || 0);
    if (item.padding) {
      frame.paddingTop = Math.max(0, item.padding.top || 0);
      frame.paddingRight = Math.max(0, item.padding.right || 0);
      frame.paddingBottom = Math.max(0, item.padding.bottom || 0);
      frame.paddingLeft = Math.max(0, item.padding.left || 0);
    }
  } else {
    frame.layoutMode = "NONE";
  }

  if (item.text) {
    const labelNode = figma.createText();
    labelNode.name = `${sanitizeLabel(item.name)}_text`;
    if (item.fontLoadSpec) {
      labelNode.fontName = {
        family: item.fontLoadSpec.family,
        style: item.fontLoadSpec.style,
      };
    }
    labelNode.characters = sanitizeLabel(item.text);
    if (typeof item.fontSizePx === "number" && item.fontSizePx > 0) {
      labelNode.fontSize = item.fontSizePx;
    }
    const textRgb = hexToRgb01(item.colorHex);
    if (textRgb) {
      labelNode.fills = [{ type: "SOLID", color: textRgb }];
    }
    frame.appendChild(labelNode);
  }

  for (const child of item.children || []) {
    frame.appendChild(buildFigmaNode(child));
  }
  return frame;
}

async function importCowokSceneGraphV2(scene) {
  if (!scene || scene.schemaVersion !== "2.0") {
    throw new Error("Unsupported .cowok-figma.json schemaVersion (expected 2.0)");
  }
  await loadRequiredFonts(scene.fontsRequired);
  applyDesignVariables(scene.variables);

  const rootFrame = figma.createFrame();
  rootFrame.name = sanitizeLabel(scene.title || "Cowok Design Import");
  rootFrame.resize(
    (scene.viewport && scene.viewport.width) || 1440,
    (scene.viewport && scene.viewport.height) || 900
  );
  rootFrame.fills = [];

  for (const node of scene.nodes || []) {
    rootFrame.appendChild(buildFigmaNode(node));
  }

  figma.currentPage.appendChild(rootFrame);
  figma.currentPage.selection = [rootFrame];
  figma.viewport.scrollAndZoomIntoView([rootFrame]);
  return { importedId: rootFrame.id, nodeCount: (scene.nodes || []).length };
}

if (typeof figma !== "undefined" && figma.ui) {
  figma.ui.onmessage = async (msg) => {
    if (msg && msg.type === "import-cowok-scene") {
      try {
        const res = await importCowokSceneGraphV2(msg.scene);
        figma.ui.postMessage({ type: "import-complete", state: "verified-editable", ...res });
      } catch (err) {
        figma.ui.postMessage({
          type: "import-failed",
          state: "preflight-failed",
          error: err && err.message ? err.message : String(err),
        });
      }
    }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { importCowokSceneGraphV2, loadRequiredFonts, sanitizeLabel };
}
