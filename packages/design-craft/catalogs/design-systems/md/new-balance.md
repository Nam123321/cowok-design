# New Balance v2 · DESIGN.md (v3.1)

> An independent design-language study, inspired by New Balance. It uses no logo, official photography, or commercial font files; it describes only the character of the brand, with system and open-source substitutes.

## 0. Soul (one sentence)
**A grey 990: four greys layered one over another, with every piece of information printed as sparingly as a tongue label — model number large, description small, and exactly one touch of red.**

Cover the logo and three things still identify NB, none of them the red:
1. **Grey** — in 1982 the 990 came in one color: grey. Not "cool grey UI," but a **warm, layered grey** built from suede, mesh, and midsole.
2. **The model number is the name** — 990, 574, 2002R. NB names products with numbers; the number is the lead, printed in heavy, tight type.
3. **Label typography** — tongue labels and shoebox end labels: thin black rules, small caps, size grids, barcodes. Orderly, honest, like an industrial spec sheet.

## 1. Color (light)
| token | hex | Usage |
|---|---|---|
| `bg` mesh grey | `#E6E4DF` | Full-screen background; a warm grey (leaning slightly warm) |
| `panel` midsole white | `#F6F5F1` | Label and list backing; the off-white of an ENCAP midsole |
| `overlay` suede overlay | `#D2CEC6` | The full-width "upper overlay" block in the page header, laid over mesh grey, with one dashed stitch line along its edge |
| `suede` deep suede | `#B9B6AE` | Hairline dividers, unselected outlines, the "past" bars in a trend chart |
| `ink` ink | `#151415` | Primary text, label rules, model numbers |
| `ink2` secondary | `#6E6B65` | Descriptions, units |
| `red` NB red | `#CF0A2C` | **Appears once per screen**: a small "woven tag," or the day's biggest cell |

Rules: no gradients and no shadowed floating cards; depth comes only from lighter and darker greys laid over one another.
**Added in v2 · all three greys must appear on the same screen**: header `overlay` (suede) → page `bg` (mesh) → label `panel` (midsole white). With only "one grey and one white," the result reads as a generic tasteful grey UI, not a 990; the layering is the 990.

## 2. Typography
- Numerals / Latin: SF Pro, `width(.condensed)` + Heavy/Black as the "model face"; small metadata in SF Pro Semibold, all caps, tracking 1.2.
  - Reference character: the heavy sans-serif model numbers printed on a shoe tongue; open-source substitutes are Barlow Condensed / Archivo Narrow.
- Chinese (CJK): PingFang SC (Semibold for titles, Regular for body). CJK text takes no added tracking — v3: the small-metadata component must detect this automatically, dropping tracking to 0.3 whenever the string contains CJK characters and using 1.2 only for Latin capitals. (A tracked-out CJK section heading falls apart and reads as a misguided imitation of a Japanese magazine.)
- The type scale has only 5 steps: 11 (label metadata) / 13 / 16 / 22 / model face (40–96).

## 3. Signature components
1. **TongueLabel**: midsole-white ground + 1pt ink hairline frame, an ink band across the top (small white caps), a large model number in the middle, and a "size grid" at the bottom — equal-width cells, each with a small caption on the upper line (FROM / TO / MULTIPLE / DAYS) and a number on the lower line.
2. **ModelRow**: each list item = icon + name + a one-line description; on the right, the multiple printed in the model face (the way 990 is printed on the side of the shoe), with `from → to` beneath it.
3. **Size selector**: a segmented control built as the small square-cornered cells of a store's size picker; selected = a 2pt ink frame (not a filled capsule).
4. **Speed lines**: fine horizontal stripes serve one purpose only — the texture of the single large number on each screen, echoing the horizontal-line letterforms of the flying NB.
   - v2 correction: stripes must be **fine and dense** (line height ≈ font size/20, gap ≈ line height×0.6); thick stripes look like pixelated censoring. The large number must be `fixedSize` on a single line and never wrap (an early build broke `×489` into "×48 / 9").
5. **Woven tag**: one very small rectangle, white text on red (e.g. "TODAY'S BIGGEST"); at most one per screen.
6. **BoxLabel** (added in v2): a square-cornered white label — spec typography set large on the left and small on the right, with a barcode along the bottom. It fills the "empty" areas of the me and ask screens: empty space never stays a blank panel; it gets a quiet spec label.
7. **Stitch line** (added in v2): a 1pt dashed line (4/3), run once only, along the bottom edge of the `overlay` block; no stitching scattered across the screen.
8. **One model per page** (added in v3; the core rule): each page has exactly one speed-line number, and that number is the page's "model" — boards = today's biggest multiple, detail = this item's multiple, ask = 3000+ (the number of products researched), me = 24 (day 24). Every other number is set in the solid model face.
9. **Trend** (v3): at small inline sizes (< 50pt wide), bars are forbidden — they read as a dashed line. Use a 1.25pt ink line + a `suede` 40% area fill, ending in a 3pt ink dot. Bars are used only inside a TongueLabel, at ≥ 50pt tall.
10. **Size-chart calendar** (added in v3.1): a translation of the US / UK / EUR / CM size chart on the inside of a shoe tongue — the lower half of the BoxLabel on the me screen is a 6×4 grid of square-cornered cells for days 01–24, with past cells in thin ink type and today's cell in white on ink. It turns "day 24" from a number into a readable table, and fills the empty space on the me screen.

## 4. Layout
- Outer margin 20; square corners or a small 2pt radius (shoeboxes and labels are square-cornered); icon corner radius 8.
- List rows are separated by a 1pt `suede` hairline, not by card gaps.
- The first screen shows at least 3 complete feed items. v2: the TongueLabel (today's biggest) is compressed to ≤ 170pt tall with no internal empty space; every grid cell must hold an informative value (no synonymous repeats such as "Daily installs / Daily").
- Unit words (items / days) must be `fixedSize` and must never be squeezed out by the large number (an early build of the ask screen rendered "3000+ items" without its unit).
- A label must hug its content: a vertical divider must never stretch the label taller (in SwiftUI, give the label `fixedSize(vertical)`). Otherwise a single 1pt vertical rule can stretch a BoxLabel into a half-screen white panel.
- A value appears only once per page: anything already in the grid (from / to / day count) stays out of the spec table, and a cell's value never repeats its caption (no "Released · Released July 2026").
- The suede overlay must extend under the status bar, on scrolling pages too; otherwise header color is inconsistent within one app.
- No page may show a blank panel larger than 1/4 of the screen (the lower halves of ask, me, and detail were all empty in the first build). Empty space gets a BoxLabel, or the content is pushed down to fill it.

## 5. Don'ts
- No large areas of red, no red buttons, no red headings.
- No soft, large-radius cards with shadows — the "generic AI template" look.
- No cool blue-greys (the #F2F4F7 kind of SaaS grey).

## 6. Revision history
- v3.1 (review within the third round): the lower half of the me screen was still empty for 260pt → added the "size-chart calendar" to the BoxLabel; protected unit words from being squeezed out. Rebuilt and recaptured after the fixes; the third-round screens are final.
- v3 (after the second round): one model per page (the speed-line number); labels hug their content; duplicate values removed; inline trends switched to a line; tracking removed from CJK metadata; overlay extended under the status bar.
- v2 (after the first round): added the `overlay` suede block + stitch line, fine speed lines, and the BoxLabel; compressed the TongueLabel; eliminated blank panels.

## 7. The four screens (v3.1 final, shown with a sample daily app-ranking product)
- **boards**: the suede overlay (extended under the status bar) holds the date + `NO.24` + the app title at 32pt + the size-selector segments, with one stitch line along its bottom edge. On the mesh grey sits the TongueLabel "TODAY'S BIGGEST · DAILY INSTALLS" — speed-line `×489` + the red woven tag "TODAY'S BIGGEST" + the featured app's name, with three cells at the bottom: FROM 6 / TO 2,935 / LISTED 28 DAYS. Below it, 6 ModelRows (icon / name / two lines of why / on the right, the multiple in the model face + from→to + trend line).
- **detail**: the overlay holds the back control + "GOOGLE PLAY · 01 / 06" + a 60pt icon and the name. TongueLabel: speed-line `×10` side by side with 14 daily bars (today in ink, past days in suede), and two cells, FROM · PREVIOUS DAY / TO · TODAY. The "Why it's rising" and "What it is" sections are separated by a 1pt ink rule; then a spec table (source / release / number) and a square-cornered ink CTA.
- **ask**: the overlay holds a three-line 34pt headline and a subtitle. BoxLabel: speed-line `3000+ items` + scope / answers / updated + barcode. Then three numbered suggestions + a square-cornered input field (with a square ink send button).
- **me**: the overlay holds "Sign in" + a square ink button. BoxLabel: speed-line `24 days` + name / publisher / date, with the size-chart calendar 01–24 in the lower half (today in white on ink) and a red woven tag `STRINGERS` at the top right. Then three settings rows and a footer.

## 8. Fonts and compliance
- No commercial font files are bundled. The model face takes its character from the heavy, narrow sans-serif on the 990's tongue and shoebox; iOS uses SF Pro Condensed (system), and web/Android can use the open-source Barlow Condensed / Archivo Narrow; for Chinese text, PingFang SC / Source Han Sans.
- No NB logo, no "N" side mark, no official photography. Speed lines serve only as a texture for numerals and never form any letter mark. Red is used only for one small woven tag.
