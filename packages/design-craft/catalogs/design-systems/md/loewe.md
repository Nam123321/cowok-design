# Loewe v2 — Mobile Design Language (inspired by Loewe)

> v1.0 (finalized after three rounds of on-device review) · An independent design-language study inspired by the workshop and publishing sensibility of Loewe. Contains no commercial font files, official marks, official photography, or copyrighted characters.

## 0. Soul

**A hand-bound contemporary art catalogue: smoke-white paper, tobacco-ink type, and every work a glazed ceramic shard or a piece of branded leather.**

What stays recognizable with the logo covered is not a single color. It is three crafts present at once:

1. **The order of a publication.** Loewe's packaging is built like library-edition book boxes, and its wordmark draws on the bookish serif of Berthold Wolpe's 1937 Pegasus. The interface is a book: running heads, page numbers, plate numbers, wall labels.
2. **The handwork of leather.** Branding (the emblem itself descends from a cattle-branding iron), debossing, visible topstitching, sealed edges.
3. **The warmth of Spanish clay.** Terracotta, tanned-leather brown, ochre, olive glaze. These appear only on plates, like color pages tipped into a catalogue.

## 1. Color

| Token | Hex | Usage |
|---|---|---|
| `paper` (smoke white) | `#F1ECE4` | Global background; book paper with a trace of warmth |
| `humo` (smoke) | `#E5DED3` | Surfaces: input fields, grouped backgrounds, the mat border around plates |
| `ink` (tobacco ink) | `#241B15` | Primary text |
| `sepia` (aged ink) | `#87776A` | Secondary text, running heads, page numbers, fine rules |
| `terracotta` | `#B0532E` | The only accent: selection, send, multipliers, the "now" dot |
| `tan` (tanned leather) | `#A8723F` | Leather surfaces (covers, buttons) |
| `bisque` | `#DCC8AC` | The unglazed clay area of a plate |
| Glaze plate set | Terracotta `#B0532E` · Honey glaze `#B98A3E` · Olive `#6F7350` · Porcelain blue `#3E5672` · Earth red `#943B22` · Tan `#A8723F` | One plate per work, rotated by sequence number |

> Palette note: two muddy clay-brown glazes (`#7B4A35`, `#9C6B5A`) were retired for reading as dull. They were replaced by **porcelain blue** (the cool note of Spanish painted ceramics, used strictly as a single contrast color) and **earth red**. At most one porcelain-blue plate per screen.

- Accent color appears in no more than 3 places per screen. Plate colors are "works," not "UI," and do not count toward the accent budget.
- No pure black and no pure white. No decorative gradients; only the faintest material shading is allowed.

## 2. Typography

| Role | iOS implementation | Open-source / web alternative |
|---|---|---|
| CJK body / headings | PingFang SC Light / Regular / Medium | Source Han Sans Light; Source Han Serif is acceptable on long-form reading pages |
| Latin small labels and running heads (a close relative of the bookish serif) | Optima (small size, all caps, tracking +1.5) | Marcellus / Cinzel (use sparingly) |
| Numerals and italic captions | **Baskerville** Regular / Italic (serif, lining figures) | Libre Baskerville / EB Garamond (enable `lnum`) |

- Never set CJK text heavier than Medium (no Semibold or above). Weight comes from size and whitespace.
- Multipliers such as `×489` are set in Baskerville, not the system monospace.
- **Never set data in an old-style-figure typeface.** Hoefler Text renders `×10` as `×IO` and `31` as `3I`. Data must use lining figures.

## 3. Layout

- Page margins 24 pt; body line height 1.6.
- Every page carries a **running head** (left: section name; right: issue or plate number; sepia, 11 pt) and a **page number** (bottom center, in the form `— 24 —`).
- Hairline rules: 0.5 pt, sepia at 30%.
- Generous whitespace, but never emptiness: a small running head or caption always sits at its edge.

## 4. Signature Components

1. **Plate = glaze-dipped ceramic shard.** A flat color block with a single white line reads as a slide-deck chart, so the curve is a **glaze line** instead. Above the curve is `bisque #DCC8AC`; below it, the plate is dipped in the work's glaze color. A 1 pt darker line of pooled glaze runs along the top edge of the glazed area, and the whole surface carries a very faint clay grain. A 10 pt humo mat border surrounds it. **No icons** on the plate (icons belong in the label) and no axes. The vertical axis uses a square-root scale to keep the shape legible; exact figures appear only in the label.
   - **1b. Arch plate.** The **single** hero plate on each page (home cover, detail page) is cropped with a semicircular arched top, like a Spanish arched window or the silhouette of a vessel. Small plates in the grid stay rectangular. The arch gives each page one protagonist instead of a row of identical rectangles. The inside of the arch is still a glaze-dipped shard, and the mat border follows the arch.
2. **Label.** In the manner of a museum wall label: `Pl. 01` · title · source, year · medium (e.g., daily installs 3 → 31) · multiplier.
3. **Brand stamp.** Debossed lettering on leather (a one-pixel offset, dark above and light below). The lettering must be at least 25% darker than the leather surface, or it will not read.
4. **Leather.** Vegetable-tanned leather is a **smooth, polished surface**, not cork. Use a very subtle tan gradient, lighter at the top and darker at the bottom, with extremely fine pores (≤0.7 pt, ≤3% opacity). Add a 2 pt darker **edge paint** around the perimeter and, inset 8 pt, a 1 pt line of topstitching (dashed 4/3). Coarse grain is forbidden.
5. **Index row.** Lowercase Roman numeral + text + a page-number-style figure on the right.
6. **Plate grid.** The catalogue's index of color pages: small plates in 2 columns, each followed by a sequence number, a multiplier, and a two-line title. The home table of contents uses this, not an ordinary list.
7. **Shelf.** A row of book spines of uneven height in rotating glaze colors, standing on a hairline rule. It represents a collection of more than 3,000 items browsed. Spines that are too uniform read as a bar chart, so the shelf must carry real book detail: a 3 pt dark headband at the top of each spine, a paper-colored title label on some spines, and at the end a stack of books lying **flat** plus one leaning book. Keep height variation narrow (70%–100%) so it does not look like data.
8. **Empty shelf.** On the Me page when signed out, draw a row of vacant slots as dashed spine outlines, with one line of copy: "Sign in, and the plates you collect will stand here." This turns the empty state into a brand image instead of blank space.

## 5. The Four Screens

- **boards**: Running head → "Today's Catalogue" + date → text category index → **arched** cover plate (the work with today's highest multiplier, height ≤ 210 pt) → label: line one has the large Baskerville multiplier on the left and small "medium from → to" text on the right; line two is the full-width title (it must never compete with the multiplier for width and wrap); line three is the reason → **2-column plate grid** holding the remaining 5 works plus one colophon-style closing cell. The first row of the grid must be visible on the first screen.
- **detail**: Running head "‹ Catalogue / Pl. 01" → **arched** plate (≤ 240 pt) → label (small icon + Pl. + title + source in italics) → data row (medium from → to, large multiplier on the right) → I. Why it rose / II. What it is → page number. **No spec table**: it duplicates the label, and only a cropped sliver of it ever shows → leather button at the bottom, with a **paper-colored fade of ≥ 48 pt above the button**. The page number sits above the button, and no text may be cut off by the button.
- **ask**: Running head → three-line large title → subtitle → **shelf** (mid-screen) → three index-style suggestions → input field with a topstitched border + terracotta send button. Blank space takes up ≤ 1/4 of the screen.
- **me**: Leather book cover (the app title as a brand stamp, topstitching, edge paint) → sign-in row → index rows → **empty shelf** (My Collection) → colophon-style footer (title / issue / version; centered, small, with one small ornament).

## 6. Bottom Navigation

Three text-only items, "Catalogue · Ask · Me". The selected item is ink with a small terracotta dot beneath it. No icons, no frosted glass. The bar takes only the height its content needs (text + 12 pt), and the paper background extends into the safe area. **Never leave an empty band above the home indicator** (a band of ~60 pt is a known failure). The bottom edge of the labels sits ≤ 20 pt from the home indicator.

## 7. Signature Checklist (six things recognizable with the text covered)

1. Smoke-white paper + tobacco-ink type + a single terracotta accent; pure black and pure white never appear.
2. **Glaze-dipped plates**: the curve is a glaze line, glaze below and bisque above, with a mat border; one **arched** hero plate per page.
3. **Label**: `Pl. 01` + title + italic source + large Baskerville multiplier.
4. **The order of a book**: running heads, page numbers `— 24 —`, lowercase Roman numerals, the color-page grid, a `Finis` closing cell.
5. **Vegetable-tanned leather**: smooth gradient + edge paint + topstitching + stamped lettering (leather buttons, book cover).
6. **The shelf**: full (Ask, 3,000+ volumes) and empty (Me, signed out).

## 8. Don'ts

- Don't set data in old-style-figure typefaces.
- Don't use coarse-grained "cork" leather.
- Don't place icons or axes on plates.
- Don't put two arched plates on one page.
- Don't put two porcelain-blue plates on one screen.
- Don't appropriate the official wordmark, the emblem (the four-L / double-L device), official photography, or any copyrighted character.

## 9. Known Issues in v1.0 (deferred to the next version)

- **Arch proportions**: In a wide, shallow frame such as 342×200, an elliptical arch reads like a loaf of bread. Next version: when the aspect ratio is > 1.5, switch to a flat arch with `k = 0.26`, or narrow the arched plate to 78% of the page width and center it. The 342×236 proportion on the detail page works well.
- **Ghosting in the fade zone**: The page number `— 1 —` at the bottom of the detail page still leaves a very faint ghost inside the 52 pt fade zone. The page number should be followed by blank space of ≥ button height + fade height after the end of the content, or be drawn directly on the paper-colored ground above the button.
- **Bottom bar**: The ~35 pt above the home indicator is the system safe area and cannot be tightened further. For a tighter result, make the bar a paper-colored strip floating over the content instead of a separate row.
