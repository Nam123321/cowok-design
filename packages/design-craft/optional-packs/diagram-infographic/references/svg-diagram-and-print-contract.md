# SVG Diagram, 390px Responsive & Print Freeze Contract

## 1. Inline SVG Geometry & Legibility
- Always declare an explicit `viewBox="0 0 <width> <height>"` with positive width and height.
- Scale containers via `width: min(100%, 640px); max-width: 100%;` and `svg { display: block; width: 100%; max-width: 100%; height: auto; }`.
- Keep all `<text>` labels at `font-size >= 10` inside `viewBox` padding (`>= 16` units from edges) so labels stay legible on `390px` viewports.
- Use `font-variant-numeric: tabular-nums` on all KPI counters, step indices, and metrics.

## 2. Security & Offline-Only Guardrails (`EC-E15-01`, `EC-E15-03`)
All generated fragments pass `html_forge::sanitize_html_with_profile` and `plugin_host::genui_guard` with zero tolerance for:
- Script elements or inline `on*` event attributes
- `foreignObject` elements inside SVG
- Script-scheme URIs or `svg+xml` data URIs
- External CDN script/stylesheet links, CSS `@-import` rules, or remote `https` URLs

## 3. Mobile `390px` Per-Element Bounds (`EC-E15-07`)
- Wrap bento/diagram containers with `box-sizing: border-box` and `min(100%, ...)`.
- Stack multi-column grids to `1fr` inside `@media (max-width: 900px)`.
- Verify every visible element satisfies `getBoundingClientRect().right <= 390` and `el.scrollWidth <= el.clientWidth` without using `overflow-x: hidden` to hide broken widths.

## 4. `@media print` Expanded-Tab Freeze (`EC-E15-08`, `BS-04`)
Include a `@media print` block that forces all collapsed GenUI tab panels and details open and freezes all motion:

```css
@media print {
  [role="tabpanel"], [hidden], [data-genui-collapsed="true"], .genui-tab-panel, .tab-panel, details, details summary {
    display: block !important;
    visibility: visible !important;
    opacity: 1 !important;
    transform: none !important;
    transition: none !important;
    animation: none !important;
  }
}
```
