# Land Rover Defender · Mobile Design Language (v2)

> An independent design language study, inspired by Land Rover Defender. It contains no commercial font files, official photography, logos, or vehicle imagery; it translates only the materials, proportions, and instrument character.
> Version: third revision (final). The critique and evolution of each round are recorded in §8.

## 0. Soul (in one sentence)

**A utility vehicle painted earth green with its bolts left exposed, fitting every piece of data into a graduated instrument — rugged, honest, and readable at a glance.**

What makes a Defender recognizable with the logo covered is not the green itself, but four things layered together:
1. **Two-tone body**: a grey-olive earth green paint (in the vein of Pangea Green) plus matte black cladding (wheel arches, guards, contrast roof). Green is the "body"; black is the "armor".
2. **Exposed fasteners**: Torx screws deliberately left visible on the inner door panels and the dashboard beam — "structure is the decoration".
3. **Square shoulders**: a near right-angled body silhouette. Corner radii are "deburring", not "cute".
4. **Off-road instruments**: inclinometer, wading-depth scale, terrain-mode dial — precise graduations plus a single amber needle.

## 1. Color — Body Green + Black Cladding

Dark scheme (the root view forces `.preferredColorScheme(.dark)`). **The background must read as "green" at first glance** (the first-round #1F271D read as black and was retired).

| Role | Name | Hex | Usage |
|---|---|---|---|
| Background | Body | `#2F3A2B` | Full-screen background = the paintwork |
| Surface | Cladding | `#141813` | Instrument panels, tab bar, input fields — **darker than the background**, like black guards set into the body |
| Text | Stone | `#ECE7D9` | Primary text, major ticks |
| Secondary | Sage | `#AEB39C` | Secondary text, minor ticks (≈5:1 on Body green) |
| Accent | Amber | `#E9A23B` | The only accent |
| Line | Rule | On green `#4A5743` / on black `#2C332A` | 1pt hairlines |

**Amber discipline (hard rule)**: on any screen, amber may appear only in ① the needle, ② at most one primary readout, ③ at most one primary action. Multipliers in lists are always Stone.

## 2. Typography

- Latin / numerals: SF Pro **Expanded** (`Font.width(.expanded)`), all caps, tracking +1.5pt — a translation of the even-weight, widely spaced capitals of the vehicle's nameplate lettering.
- Readouts: SF Pro Expanded Heavy + `monospacedDigit()`.
- Chinese text: system PingFang SC, Heavy for titles, Regular for body, line height 1.4.
- **Chinese labels get only +0.5 tracking**; wide tracking is reserved for Latin and numerals (in the first round, wide tracking broke a Chinese date string into stray, spaced-out glyphs, and it looked poor).
- Suggested substitutes: the official nameplate typeface is not publicly available; on the web, Archivo Expanded / Barlow (open source) are close approximations.

## 3. Shape and Material

- Corner radii: panels 4pt, icons 8pt (44pt), buttons 3pt; capsules are forbidden.
- **Instrument panel = black cladding**: flat Cladding fill + 1pt on-black Rule + Torx screws at the four corners. Screws are **9pt**: a 1pt outer ring stroked in Stone at 35% + a disc in Stone at 22% + three crossing slots (six lobes). Keep at least 14pt between content and screws; a screw never touches text. A 7pt screw reads as dust on a real device (a second-round lesson). Screws appear only on black panels and the plate, never in lists.
- **Plate**: Stone background, dark green engraved lettering, four screws + a **stamped outline inset 5pt** (a double line), like a chassis plate. Reserved for "identity" information (sign-in), and it appears only once in the entire app.
- No shadows, no gloss gradients, no glass.

## 4. Signature Components

1. **TerrainScale**: a logarithmic axis from ×1 → ×1000, with 1-2-5 minor ticks, major ticks at each power of 10, and an amber triangular pointer.
2. **Inclinometer**: a semicircular graduated arc with labels on the inside of the arc. The needle stays within the arc, and the readout never intersects the needle. **Gauge and readout sit side by side** (gauge on the left at ≈52%, readout on the right). The whole instrument panel is ≤ 36% of screen height, and at least 2 log entries must still be visible above the fold — when stacked vertically in the second round, the inside of the semicircle was a large expanse of dead black. **The compact gauge labels only the inner ×10 / ×100; the ×1 / ×1000 ends are unlabeled** — no text is placed anywhere in the sector the needle sweeps (in the first third-round capture, a needle at ×489 covered ×1000).
3. **Terrain Profile**: a 14-day stepped profile + day ticks + a peak annotation, with an amber dot at the end point.
4. **Mode selector**: one line of text (natural width, never truncated) → a separate tick bar beneath it, with an amber triangle under the current item. Ticks must never overlap text.
5. **Spec Sheet**: small label on the left, value on the right, separated by hairlines.
6. **Route**: a vertical dashed line connecting waypoints 01/02/03 (the suggestions on the ask page).
7. **Odometer**: digits in individual black cells. The center seam line uses only 25% black and must not look like a strikethrough.
8. **Tab bar**: black cladding, with an 18×3 amber tick above the selected item.

**No repeated information (hard rule)**: on a single screen, a fact is stated only once. Decorative readouts must come from real fields in the data; never invent copy.

## 5. Screens

- **boards**: date readout row → the app title → mode selector → black instrument panel (inclinometer + readout + entry) → driving log (sorted by multiplier, descending; mini scale; multipliers in Stone).
- **detail** (the first feed item): square back button (the center of the navigation bar stays empty; the source is not repeated) → icon + source / release date → title → black instrument panel (metric name + large readout + profile + scale) → why it is rising / what it is → spec sheet.
- **ask**: title → odometer panel (a digit-by-digit readout of 3000; the page subtitle serves as its caption and does not appear separately) → three route-style suggestions → black input field at the bottom + amber send.
- **me**: Stone plate (sign-in) → list → footer scale **pinned to the bottom** (sitting directly above the tab bar), leaving no half-screen void.

## 6. Prohibitions

- No vehicles, no mountains, no official photography; do not write the brand name into the app.
- No camouflage, no military stencil lettering, no distressed scratch textures.
- No colored charts; data is rendered only in Stone + Amber.
- No full-width amber buttons (the mistake on the first-round me page).

## 8. Revision History

- **Round 1 → Round 2**: the background was too black and looked like a generic dark template → changed to the two-tone "Body green + black cladding"; the inclinometer needle covered the readout, the mode ticks covered text, and `×1000` covered the ticks → component rules now hard-code "no intersections"; amber was overused → amber discipline; wide tracking on Chinese text looked poor → wide tracking for Latin only; the lower half of ask/me was empty → added the odometer readout, the route, and the plate.
- **Round 2 → Round 3**: the two-tone scheme held up and detail felt collectible; but the stacked gauge on boards took 44% of the screen and only 1 log entry was visible above the fold → gauge and readout side by side, panel ≤36%; 7pt screws looked like dust → 9pt with an outer ring; the ask subtitle duplicated the odometer and used invented copy → subtitle merged into the odometer; the detail navigation repeated the source → left empty; the odometer seam looked like a strikethrough → weakened; me was half empty → footer pinned to the bottom, and the plate gained the stamped double line.
- **Round 3 wrap-up**: the first capture showed the compact inclinometer's needle covering the `×1000` label → the rule became "no text inside the needle's sector", the end labels were removed, and the design was re-captured and finalized.
