---
id: "spoke:layout-and-responsive"
title: "Layout, Viewports & Responsive Breakpoints"
type: "spoke"
hub: "DESIGN.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:layout-and-responsive]"
summary: "Baseline preview viewports, deck aspect ratios, drawer constraints, and print hygiene"
applies_when: "Building layouts, drawers, slides, or responsive CSS"
tags: ["layout", "responsive", "viewport", "breakpoints"]
links_to:
  - "[@hub:DESIGN]"
---
# Layout & Responsive (`[@spoke:layout-and-responsive]`)

- **Live Preview Viewports:** Desktop `1440x900`, Tablet `768x1024`, Mobile `390x844` (plus `1280x720` short-wide hygiene check in Visual QC v2).
- **Presentation Stage Ratios:** `16:9` (`1920x1080` adaptive `--slide-scale`), `16:10` (`1920x1200`), and `Auto`.
- **Secondary Studio Drawer (`StudioDrawerShell`):** Right drawer capped at `<= 85vw` with resizable splitters; switches to 2-tab mode on mobile (`<= 768px`).
- **Global Font Scale:** Configurable `12px | 13px | 14px | 15px` (`--app-font-size`, default `13px`).
- **Print & Overflow Hygiene:** Clean `@media print` for diagrams/infographics and `scrollWidth <= clientWidth` verified in Visual QC.
