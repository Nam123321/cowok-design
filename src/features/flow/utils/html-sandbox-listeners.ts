// @story 04.5, 05.1, 16.1
// @implements AC-02, AC-03 (Sandbox MessagePort Handshake, Inspect Helpers & Decomposed Stage Window Listeners)

function buildDeckInitAndPortSnippet(): string {
  return `    bridgePort.postMessage({ type: "PORT_ACK", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, artifactSha256: ARTIFACT_SHA256, domAnchorHash: DOM_ANCHOR_HASH });
    bridgePort.postMessage({ type: "READY", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq });
    var deckNodes = document.querySelectorAll(".slide"), ffNodes = document.querySelectorAll("[data-ff-id]");
    var seenFf = Object.create(null), uniqueFfCount = 0;
    for (var fIdx = 0; fIdx < ffNodes.length; fIdx++) {
      var ffVal = String(ffNodes[fIdx].getAttribute("data-ff-id") || "").trim();
      if (ffVal && !seenFf[ffVal]) { seenFf[ffVal] = true; uniqueFfCount++; }
    }
    var activeIdx = 0;
    for (var sIdx = 0; sIdx < deckNodes.length; sIdx++) {
      if (deckNodes[sIdx].classList && deckNodes[sIdx].classList.contains("active")) { activeIdx = sIdx; break; }
    }
    var hasDeckProto = (document.documentElement && document.documentElement.getAttribute("data-cowok-deck-protocol") === "1") || (document.body && document.body.getAttribute("data-cowok-deck-protocol") === "1");
    if (hasDeckProto || deckNodes.length > 0) {
      bridgePort.postMessage({ type: "DECK_PROTOCOL_INIT", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, protocolVersion: "1", slideCount: deckNodes.length, activeSlideIndex: activeIdx, uniqueFfIdsCount: uniqueFfCount });
    }
    if (typeof hydrateEmbeddedCharts === "function") hydrateEmbeddedCharts();
    if (typeof hydrateDeclarativeMotion === "function") hydrateDeclarativeMotion();
    publishElementRects();
    if (typeof publishLiveStateChips === "function") publishLiveStateChips();
    var h = document.documentElement ? document.documentElement.scrollHeight : 0;
    bridgePort.postMessage({ type: "HEIGHT_CHANGED", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, height: h });`;
}

function buildPortOnMessageSnippet(): string {
  return `    bridgePort.onmessage = function(pe) {
      if (!pe || !pe.data) return;
      var peSecret = pe.data.bootSecret || pe.data.channelSecret;
      if (pe.data.epoch !== EPOCH || (peSecret !== BOOT_SECRET && peSecret !== CHANNEL_SECRET)) return;
      if (typeof pe.data.seq !== "number" || pe.data.seq <= lastAcceptedSeq) return;
      lastAcceptedSeq = pe.data.seq;
      if (pe.data.type === "APPLY_HTML") { applySanitizedHtml(pe.data.html); if (typeof publishLiveStateChips === "function") publishLiveStateChips(); }
      if (pe.data.type === "FLOW_PREVIEW_HYDRATE") applyFixtureHydration(pe.data.variant, pe.data.fixtureJson);
      if (pe.data.type === "CTA_HOVER_SYNC") applyCtaHoverSync(pe.data.ffId, pe.data.hovered);
      if (pe.data.type === "PATCH_BY_FF_ID") applyPatchByFfId(pe.data);
      if (pe.data.type === "RENDER_2D_CHART") applyRender2DChart(pe.data);
      if (pe.data.type === "DECK_KEY_NAV") applyDeckKeyNav(pe.data.direction, pe.data.targetIndex);
      if (pe.data.type === "DECK_BLACKOUT_SET") applyDeckBlackout(pe.data.mode);
      if (pe.data.type === "STAGE_SKIN_SWAP") applyStageSkinSwap(pe.data.skin, pe.data.cssVars);
      if (pe.data.type === "ACTIVATE_LIVE_STATE" && typeof applyActivateLiveState === "function") applyActivateLiveState(pe.data.kind, pe.data.targetId);
      if (pe.data.type === "SET_DENSITY_SCALE" && typeof applyDensityScale === "function") applyDensityScale(pe.data.densityScale);
      if (pe.data.type === "SET_REDUCED_MOTION" && typeof applyReducedMotion === "function") applyReducedMotion(Boolean(pe.data.reducedMotion));
      if (pe.data.type === "APPLY_STEERING_CHIP" && typeof applySteeringChip === "function") applySteeringChip(pe.data.chipId);
    };
    if (typeof ResizeObserver === "function") {
      try {
        var slideRo = new ResizeObserver(function(entries) {
          scheduleElementRectsPublish();
          for (var ri = 0; ri < entries.length; ri++) emitOverflowTelemetry(entries[ri].target, undefined);
        });
        document.querySelectorAll(".slide").forEach(function(sn) { slideRo.observe(sn); });
      } catch (_) {}
    }
    window.addEventListener("securitypolicyviolation", function(ev) {
      if (!bridgePort) return;
      var activeEl = document.querySelector(".slide.active");
      var uid = activeEl && activeEl.getAttribute ? activeEl.getAttribute("data-slide-uid") : null;
      bridgePort.postMessage({
        type: "DECK_CSP_VIOLATION", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq,
        slideUid: uid || undefined, violatedDirective: String(ev.violatedDirective || "unknown").slice(0, 256),
        blockedUri: String(ev.blockedURI || "inline").slice(0, 512)
      });
    });`;
}

function buildInitPortListenerSnippet(): string {
  return `  var isTauriHost = Boolean(EXPECTED_PARENT_ORIGIN && (/^tauri:\\/\\//i.test(EXPECTED_PARENT_ORIGIN) || /^https?:\\/\\/tauri\\.localhost$/i.test(EXPECTED_PARENT_ORIGIN)));
  window.addEventListener("message", function(event) {
    if (channelBound || !event || event.source !== window.parent || !event.data || event.data.type !== "INIT_PORT") return;
    var evOrigin = String(event.origin || "");
    var originAllowed = Boolean(EXPECTED_PARENT_ORIGIN && (
      evOrigin === EXPECTED_PARENT_ORIGIN ||
      (isTauriHost && (evOrigin === "null" || evOrigin === "" || /^tauri:\\/\\//i.test(evOrigin)))
    ));
    if (!originAllowed) return;
    var secret = event.data.bootSecret || event.data.channelSecret;
    var validSecret = (secret === BOOT_SECRET) || (secret === CHANNEL_SECRET);
    if (event.data.epoch !== EPOCH || !validSecret || !event.ports || !event.ports[0]) return;
    if (event.data.channelSecret) CHANNEL_SECRET = String(event.data.channelSecret);
    event.stopImmediatePropagation();
    event.preventDefault();
    channelBound = true;
    bridgePort = event.ports[0];
${buildPortOnMessageSnippet()}
${buildDeckInitAndPortSnippet()}
  }, true);
  if (EXPECTED_PARENT_ORIGIN && window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: "PORT_READY", epoch: EPOCH, bootSecret: BOOT_SECRET }, isTauriHost ? "*" : EXPECTED_PARENT_ORIGIN); } catch (_) {}
  }`;
}

function buildInspectElementHelpersSnippet(): string {
  return `  function extractElementInspectMeta(el) {
    var tag = String(el && el.tagName || "DIV").toLowerCase().slice(0, 64);
    var txt = String(el && el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 400);
    var slotKind = el && el.getAttribute ? String(el.getAttribute("data-slot-kind") || "").slice(0, 64) : "";
    var overflowPx = 0;
    try {
      if (el && typeof el.scrollHeight === "number" && typeof el.clientHeight === "number") {
        overflowPx = Math.max(0, Math.round(el.scrollHeight - el.clientHeight));
      }
    } catch (_) {}
    var cssVars = {};
    try {
      var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (cs) {
        cssVars["font-size"] = String(cs.fontSize || "").slice(0, 64);
        cssVars["color"] = String(cs.color || "").slice(0, 64);
        cssVars["background"] = String(cs.backgroundColor || "").slice(0, 64);
        var rootCs = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
        var tokenNames = ["--bg-surface", "--bg-canvas", "--text-primary", "--text-secondary", "--action-primary", "--human-accent", "--border-default"];
        for (var ti = 0; ti < tokenNames.length; ti++) {
          var tv = rootCs ? String(rootCs.getPropertyValue(tokenNames[ti]) || "").trim() : "";
          if (tv) cssVars[tokenNames[ti]] = tv.slice(0, 64);
        }
      }
    } catch (_) {}
    return { tagName: tag, textContent: txt || undefined, slotKind: slotKind || undefined, cssVariables: cssVars, overflowPx: overflowPx };
  }
  function resolveAnchorElement(target) {
    if (typeof ensureAutoFfIds === "function") ensureAutoFfIds();
    var el = target && target.closest ? target.closest("[data-ff-id]") : null;
    if (!el && document.querySelector) el = document.querySelector("[data-ff-id]");
    return el;
  }`;
}

function buildInputAndKeydownListenersSnippet(): string {
  return `  window.addEventListener("input", function(event) {
    var sc = event.target && event.target.closest ? event.target.closest('[data-cowok-motion="hyperframes-scrubber"]') : null;
    if (sc) {
      var stHost = (sc.closest && sc.closest("[data-cowok-storyboard],[data-hf-stage]")) || document;
      syncStoryboardProgress(stHost, sc.value || sc.getAttribute("aria-valuenow") || 0);
    }
  }, true);
  window.addEventListener("keydown", function(event) {
    var sc = event.target && event.target.closest ? event.target.closest('[data-cowok-motion="hyperframes-scrubber"],[role="slider"]') : null;
    if (sc) {
      var stHost = (sc.closest && sc.closest("[data-cowok-storyboard],[data-hf-stage]")) || document;
      var minV = Number(sc.getAttribute("aria-valuemin") || "0") || 0, maxV = Number(sc.getAttribute("aria-valuemax") || "100") || 100;
      var curV = Number(sc.getAttribute("aria-valuenow") || sc.value || "0") || 0, step = event.shiftKey ? 10 : 5;
      if (event.key === "ArrowLeft") { event.preventDefault(); syncStoryboardProgress(stHost, Math.max(minV, curV - step)); }
      else if (event.key === "ArrowRight") { event.preventDefault(); syncStoryboardProgress(stHost, Math.min(maxV, curV + step)); }
      else if (event.key === "Home") { event.preventDefault(); syncStoryboardProgress(stHost, minV); }
      else if (event.key === "End") { event.preventDefault(); syncStoryboardProgress(stHost, maxV); }
      else if (event.key === " " || event.code === "Space" || event.key === "Enter") {
        event.preventDefault();
        var pb = stHost.querySelector('[data-cowok-motion="hyperframes-play"],[data-hf-action="replay"]');
        if (pb) toggleHyperframesPlay(pb);
      }
    }
    if (event.key === "Escape") {
      document.querySelectorAll('[data-cowok-modal][data-open="true"]').forEach(function(m) {
        m.setAttribute("data-open", "false"); m.setAttribute("aria-hidden", "true"); m.hidden = true;
      });
    }
  }, true);`;
}

function buildClickMediaAndTabsSnippet(): string {
  return `  function handleClickMediaAndTabs(event, targetEl) {
    var playBtn = targetEl && targetEl.closest ? targetEl.closest('[data-cowok-motion="hyperframes-play"],[data-hf-action="replay"]') : null;
    if (playBtn) toggleHyperframesPlay(playBtn);
    var scrubEl = targetEl && targetEl.closest ? targetEl.closest('[data-cowok-motion="hyperframes-scrubber"]') : null;
    if (scrubEl && scrubEl.tagName !== "INPUT") {
      var stHost = (scrubEl.closest && scrubEl.closest("[data-cowok-storyboard],[data-hf-stage]")) || document;
      var sr = scrubEl.getBoundingClientRect ? scrubEl.getBoundingClientRect() : null;
      var cur = Number(scrubEl.getAttribute("aria-valuenow") || "0") || 0;
      var nextVal = (sr && sr.width > 0 && typeof event.clientX === "number")
        ? Math.round(((event.clientX - sr.left) / sr.width) * 100)
        : ((cur + 10) > 100 ? 0 : cur + 10);
      syncStoryboardProgress(stHost, nextVal);
    }
    var tabBtn = targetEl && targetEl.closest ? targetEl.closest("[data-cowok-tab]") : null;
    if (tabBtn) {
      var tabId = tabBtn.getAttribute("data-cowok-tab");
      var tabGroup = (tabBtn.closest && tabBtn.closest('[data-cowok-motion="tabs"]')) || document;
      tabGroup.querySelectorAll("[data-cowok-tab]").forEach(function(btn) {
        var active = btn.getAttribute("data-cowok-tab") === tabId;
        btn.setAttribute("aria-selected", String(active));
        if (btn.classList) { btn.classList.toggle("active", active); btn.classList.toggle("is-active", active); }
      });
      tabGroup.querySelectorAll("[data-cowok-tab-panel],[data-cowok-panel]").forEach(function(p) {
        var show = (p.getAttribute("data-cowok-tab-panel") || p.getAttribute("data-cowok-panel")) === tabId;
        p.hidden = !show;
        if (p.classList) { p.classList.toggle("active", show); p.classList.toggle("is-active", show); }
      });
    }
    var stdTab = !tabBtn && targetEl && targetEl.closest ? targetEl.closest('[role="tab"]:not([data-cowok-tab]),[data-tab]:not([data-cowok-tab])') : null;
    if (stdTab) {
      var tabList = (stdTab.closest && stdTab.closest('[role="tablist"]')) || stdTab.parentElement || document;
      var siblingTabs = Array.prototype.slice.call(tabList.querySelectorAll('[role="tab"],[data-tab]'));
      var activeIdx = siblingTabs.indexOf(stdTab);
      siblingTabs.forEach(function(btn) {
        var isOn = btn === stdTab;
        btn.setAttribute("aria-selected", String(isOn));
        if (btn.classList) { btn.classList.toggle("active", isOn); btn.classList.toggle("is-active", isOn); }
      });
      var ctrlId = (stdTab.getAttribute("aria-controls") || stdTab.getAttribute("data-tab") || "").trim();
      var panelScope = (tabList.parentElement && tabList.parentElement.querySelectorAll('[role="tabpanel"],[data-tab-panel],[data-panel]').length > 0) ? tabList.parentElement : document;
      var panels = Array.prototype.slice.call(panelScope.querySelectorAll('[role="tabpanel"],[data-tab-panel],[data-panel]'));
      if (ctrlId) {
        panels.forEach(function(p) {
          var pid = p.getAttribute("id") || p.getAttribute("data-tab-panel") || p.getAttribute("data-panel") || "";
          var show = pid === ctrlId;
          p.hidden = !show;
          if (p.classList) { p.classList.toggle("active", show); p.classList.toggle("is-active", show); }
        });
      } else if (activeIdx >= 0 && panels.length > activeIdx) {
        panels.forEach(function(p, idx) {
          var show = idx === activeIdx;
          p.hidden = !show;
          if (p.classList) { p.classList.toggle("active", show); p.classList.toggle("is-active", show); }
        });
      }
    }
  }`;
}

function buildClickAccordionPricingModalSnippet(): string {
  return `  function handleClickAccordionPricingModal(targetEl) {
    var accBtn = targetEl && targetEl.closest ? targetEl.closest("[data-cowok-accordion-trigger]") : null;
    if (accBtn) {
      var panel = document.querySelector('[data-cowok-accordion-panel="' + CSS.escape(String(accBtn.getAttribute("data-cowok-accordion-trigger") || "")) + '"]');
      if (panel) { panel.hidden = !panel.hidden; accBtn.setAttribute("aria-expanded", String(!panel.hidden)); }
    }
    var pricingBtn = targetEl && targetEl.closest ? targetEl.closest('[data-cowok-motion="pricing-toggle"],[data-cowok-billing]') : null;
    if (pricingBtn) {
      var toggleHost = pricingBtn.closest('[data-cowok-motion="pricing-toggle"]') || pricingBtn;
      var explicitBilling = pricingBtn.getAttribute("data-cowok-billing");
      var annual = explicitBilling ? explicitBilling === "annual" : toggleHost.getAttribute("data-annual") !== "true";
      toggleHost.setAttribute("data-annual", String(annual));
      toggleHost.querySelectorAll("[data-cowok-billing]").forEach(function(b) {
        var isOn = (b.getAttribute("data-cowok-billing") === "annual") === annual;
        b.setAttribute("aria-pressed", String(isOn));
        if (b.classList) { b.classList.toggle("active", isOn); b.classList.toggle("is-active", isOn); }
      });
      document.querySelectorAll("[data-cowok-billing-label],[data-cowok-label-annual],[data-cowok-label-monthly]").forEach(function(lbl) {
        var txt = lbl.getAttribute(annual ? "data-cowok-label-annual" : "data-cowok-label-monthly");
        if (txt !== null) lbl.textContent = txt;
      });
      document.querySelectorAll("[data-cowok-price-annual],[data-cowok-price-monthly],[data-cowok-price],[data-annual],[data-monthly]").forEach(function(p) {
        if (String(p.getAttribute("data-cowok-motion") || "").trim().toLowerCase() === "pricing-toggle" || p.hasAttribute("data-cowok-billing")) return;
        var nextVal = p.getAttribute(annual ? "data-cowok-price-annual" : "data-cowok-price-monthly") || p.getAttribute(annual ? "data-annual" : "data-monthly");
        if (nextVal !== null) p.textContent = nextVal;
      });
    }
    var modalOpenBtn = targetEl && targetEl.closest ? targetEl.closest('[data-cowok-modal-open],[data-cowok-motion="modal-open"]') : null;
    if (modalOpenBtn) {
      var mid = (modalOpenBtn.getAttribute("data-cowok-modal-open") || modalOpenBtn.getAttribute("data-cowok-target") || "").trim();
      if (mid) {
        var normMid = mid.replace(/^[#.]+/, "");
        var mEl = (mid.charAt(0) === "#" && normMid ? document.getElementById(normMid) : (mid.charAt(0) === "." && normMid ? document.querySelector("." + CSS.escape(normMid)) : null))
          || document.querySelector('[data-cowok-modal="' + CSS.escape(mid) + '"]')
          || (normMid ? document.querySelector('[data-cowok-modal="' + CSS.escape(normMid) + '"]') : null)
          || (normMid ? document.getElementById(normMid) : null);
        if (mEl) { mEl.removeAttribute("hidden"); mEl.setAttribute("data-open", "true"); mEl.setAttribute("aria-hidden", "false"); }
      }
    }
    var modalCloseBtn = targetEl && targetEl.closest ? targetEl.closest('[data-cowok-motion="modal-close"],[data-cowok-modal-close]') : null;
    if (modalCloseBtn) {
      var hostModal = modalCloseBtn.closest("[data-cowok-modal]");
      if (hostModal) { hostModal.setAttribute("data-open", "false"); hostModal.setAttribute("aria-hidden", "true"); hostModal.hidden = true; }
    } else if (targetEl && targetEl.hasAttribute && targetEl.hasAttribute("data-cowok-modal")) {
      targetEl.setAttribute("data-open", "false"); targetEl.setAttribute("aria-hidden", "true"); targetEl.hidden = true;
    }
  }`;
}

function buildClickAndPointerListenersSnippet(): string {
  return `  window.addEventListener("click", function(event) {
    var linkEl = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (linkEl) event.preventDefault();
    var targetEl = event.target && event.target.closest ? event.target : null;
    handleClickMediaAndTabs(event, targetEl);
    handleClickAccordionPricingModal(targetEl);
    if (targetEl && targetEl.closest && targetEl.closest("[data-cowok-tab],[data-cowok-billing],[data-cowok-modal-open],[data-cowok-modal-close],[data-cowok-modal]") && typeof publishLiveStateChips === "function") publishLiveStateChips();
    if (!event.isTrusted || !bridgePort) return;
    var navEl = targetEl && targetEl.closest ? targetEl.closest("[data-cowok-nav]") : null;
    var navScreenId = navEl ? String(navEl.getAttribute("data-cowok-nav") || "").trim().slice(0, 128) : "";
    if (!navScreenId && targetEl && targetEl.closest) {
      var routeLink = targetEl.closest('a[href^="/"],[data-href^="/"]');
      if (routeLink) {
        var rawHref = String(routeLink.getAttribute("href") || routeLink.getAttribute("data-href") || "").trim();
        if (rawHref.charAt(0) === "/" && rawHref.charAt(1) !== "/") navScreenId = rawHref.split("?")[0].slice(0, 128);
      }
    }
    if (navScreenId) bridgePort.postMessage({ type: "NAVIGATE_SCREEN", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, screenId: navScreenId });
    if (typeof ensureAutoFfIds === "function") ensureAutoFfIds();
    var el = event.target && event.target.closest ? event.target.closest("[data-ff-id]") : null;
    if (!el) {
      var slideEl = document.querySelector(".slide.active"), uid = slideEl && slideEl.getAttribute ? slideEl.getAttribute("data-slide-uid") : null;
      bridgePort.postMessage({ type: "STAGE_MAT_CLICK", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, slideUid: uid || undefined });
      return;
    }
    var id = String(el.getAttribute("data-ff-id") || "").slice(0, 200);
    var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
    bridgePort.postMessage({ type: "ELEMENT_CLICKED", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, selector: '[data-ff-id="' + id + '"]', elementFfId: id, tagName: String(el.tagName || "DIV").toLowerCase().slice(0, 64), domHash: hashElementDom(el), rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, metadata: extractElementInspectMeta(el), altKey: Boolean(event.altKey), shiftKey: Boolean(event.shiftKey), metaKey: Boolean(event.metaKey), ctrlKey: Boolean(event.ctrlKey) });
  }, true);
  window.addEventListener("contextmenu", function(event) {
    if (!event.isTrusted || !bridgePort) return;
    var el = resolveAnchorElement(event.target);
    if (!el) return;
    event.preventDefault();
    var id = String(el.getAttribute("data-ff-id") || "").slice(0, 200), r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
    bridgePort.postMessage({ type: "ELEMENT_CONTEXT_MENU", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, selector: '[data-ff-id="' + id + '"]', elementFfId: id, tagName: String(el.tagName || "DIV").toLowerCase().slice(0, 64), domHash: hashElementDom(el), rect: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, clientX: Math.round(event.clientX || r.left), clientY: Math.round(event.clientY || r.top), metadata: extractElementInspectMeta(el) });
  }, true);
  window.addEventListener("dblclick", function(event) {
    if (!event.isTrusted || !bridgePort) return;
    if (typeof ensureAutoFfIds === "function") ensureAutoFfIds();
    var raw = event.target && event.target.closest ? event.target.closest("h1,h2,h3,h4,h5,h6,p,span,button,a,label,li,th,td,blockquote,figcaption,strong,em,small,code,div") : null;
    if (!raw) return;
    var tagName = String(raw.tagName || "").toUpperCase();
    if (/^(BODY|HTML|MAIN|SECTION|ARTICLE|HEADER|FOOTER|NAV|ASIDE|FORM|TABLE|UL|OL)$/.test(tagName)) return;
    if (raw.closest && raw.closest("svg")) return;
    if (raw.querySelector && raw.querySelector("main,section,article,header,footer,nav,aside,div,p,h1,h2,h3,h4,h5,h6,ul,ol,table,form")) return;
    var el = raw;
    var id = String(el.getAttribute("data-ff-id") || "").trim();
    if (!id) {
      id = "ff-inline-" + Date.now().toString(36);
      el.setAttribute("data-ff-id", id);
    }
    var prevText = String(el.textContent || "");
    var prevEditable = el.getAttribute("contenteditable");
    var prevOutline = el.style ? el.style.outline : "";
    var cancelled = false;
    el.setAttribute("contenteditable", "true");
    el.setAttribute("data-cowok-editing", "true");
    if (el.style) el.style.outline = "2px solid var(--action-primary, #3b82f6)";
    el.focus();
    var cleanup = function() {
      el.removeEventListener("blur", onBlur, true);
      el.removeEventListener("keydown", onKey, true);
      if (prevEditable === null) el.removeAttribute("contenteditable");
      else el.setAttribute("contenteditable", prevEditable);
      el.removeAttribute("data-cowok-editing");
      if (el.style) el.style.outline = prevOutline;
    };
    var onKey = function(kev) {
      if (kev.key === "Escape") {
        cancelled = true;
        kev.preventDefault();
        el.textContent = prevText;
        el.blur();
      } else if (kev.key === "Enter" && !kev.shiftKey) {
        kev.preventDefault();
        el.blur();
      }
    };
    var onBlur = function() {
      cleanup();
      if (cancelled) return;
      var nextText = String(el.textContent || "");
      if (nextText !== prevText && bridgePort) {
        bridgePort.postMessage({ type: "ELEMENT_INLINE_TEXT_EDITED", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, elementFfId: id, textContent: nextText.slice(0, 8000), previousText: prevText.slice(0, 8000) });
        if (typeof scheduleElementRectsPublish === "function") scheduleElementRectsPublish();
      }
    };
    el.addEventListener("keydown", onKey, true);
    el.addEventListener("blur", onBlur, true);
  }, true);
  window.addEventListener("mouseup", function(event) {
    if (!event.isTrusted || !bridgePort || !window.getSelection) return;
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var text = String(sel.toString() || "").trim();
    if (text.length <= 2) return;
    var rect = sel.rangeCount > 0 ? sel.getRangeAt(0).getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
    bridgePort.postMessage({ type: "TEXT_QUOTE", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, text: text.slice(0, 2000), rect: { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } });
  }, true);
  window.addEventListener("error", function(err) {
    if (bridgePort) bridgePort.postMessage({ type: "RUNTIME_ERROR", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, message: String(err && err.message || "runtime_error").slice(0, 1024) });
  }, true);
  if (typeof ZOOM_GESTURES_ENABLED === "undefined" || ZOOM_GESTURES_ENABLED) {
    window.addEventListener("wheel", function(event) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (!bridgePort) return;
      var dy = Number(event.deltaY || 0);
      if (!Number.isFinite(dy)) return;
      bridgePort.postMessage({ type: "PREVIEW_ZOOM_GESTURE", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, kind: "wheel", deltaY: Math.max(-1000, Math.min(1000, dy)) });
    }, { capture: true, passive: false });
    ["gesturestart", "gesturechange", "gestureend"].forEach(function(gType) {
      window.addEventListener(gType, function(event) {
        event.preventDefault();
        if (!bridgePort) return;
        var s = Number(event && event.scale);
        bridgePort.postMessage({ type: "PREVIEW_ZOOM_GESTURE", epoch: EPOCH, bootSecretAck: BOOT_SECRET, channelSecret: CHANNEL_SECRET, seq: ++localSeq, kind: gType, scale: Number.isFinite(s) ? Math.max(0.05, Math.min(20, s)) : 1 });
      }, { capture: true, passive: false });
    });
  }`;
}

function buildStageWindowListenersSnippet(): string {
  return [
    buildInputAndKeydownListenersSnippet(),
    buildClickMediaAndTabsSnippet(),
    buildClickAccordionPricingModalSnippet(),
    buildClickAndPointerListenersSnippet(),
  ].join("\n");
}

export function buildBridgeListenersSnippet(): string {
  return [
    buildInitPortListenerSnippet(),
    buildInspectElementHelpersSnippet(),
    buildStageWindowListenersSnippet(),
  ].join("\n");
}
