# Stone Island v2 · Garment-Dyed Deep Olive / Industrial Spec Label

> An independent design-language study, inspired by Stone Island (1982, Massimo Osti, Ravarino). It does not reproduce the official compass badge, wordmark, or official photography, and ships with no commercial font files.

## 0. Soul (what stays recognizable with the logo covered)

Stone Island's recognizability does not live in the logo. It lives in three things layered together:
1. **Garment-dyed cloth**: the whole garment goes into the dye bath, so color is not "printed on" but "soaked in". The same olive reads lighter or darker at the seams, pockets, and ribbing. The screen's ground is this cloth.
2. **The white label sewn inside**: a bone-white cotton label, set in black condensed capitals with the ART. number, the fabric research name, and the treatment process. Cold industrial parameters are exactly where its luxury lies.
3. **The badge buttoned to the left arm**: black ground, hunter green, sunflower yellow, fastened with two buttons and removable. It is the only "color" on the entire garment.

Translated into a text-and-data-feed app: **deep olive cloth is the ground, every product is a "numbered garment", data is written on sewn-on bone-white labels, and sunflower yellow appears in exactly one place.**

A lesson from early drafts: "dark + monospace + dashed frames" slides easily into "military terminal / coupon". Stone Island is not tactical gear. It is **a garment from an Italian laboratory**: quiet, weighty, particular about fabric. Recognizability comes from **the saturation and unevenness of the olive itself**, **industrial typography in condensed capitals**, and **the true construction of the label**, not from decorative lines.

## 1. Color (garment dye, not a flat palette)

| Role | Hex | Notes |
|---|---|---|
| Ground · Dyed cloth | `#20241A` | Deep olive. It must read as **green** at a glance, not charcoal (the earlier `#1B1D16` was too neutral) |
| Surface · Cloth panel | `#2B3023` | Pockets and panels; one step lighter than the ground. **No shadows; separate with seams** |
| Text · Bone-white label | `#E6E0CC` | Unbleached cotton; body text and label stock |
| Secondary · Lichen grey-green | `#959A80` | Numbering, captions, unselected states |
| Accent · Sunflower yellow | `#E9B714` | Badge yellow, **one occurrence per screen** (+ the patch) |
| Support · Hunter green | `#2F5B3B` | Only in the patch and the high end of the dye scale |
| Support · Label ink | `#16170F` | Type on the bone-white label |

- **Dye variance**: the ground may carry two very large, very faint radial blooms (luminance difference ≤ 5%), like cloth taking dye unevenly in the bath. This is not a decorative gradient; linear gradients and colored gradients are forbidden.
- Dye lot scale: olive in 6 steps from light to dark. Values map to the scale **logarithmically**; otherwise data shaped like "one spike and a flat plain" dyes into a single uniform strip.
- Forbidden: frosted glass, colored shadows, pure black `#000`, pure white `#FFF`.

## 2. Material and Construction

- Lay a very faint 45° twill over the ground, opacity ≤ 3%.
- **Restrained topstitching**: wrapping every container in a dashed outline reads as a coupon. Instead:
  - Between cloth panels, use only a 1px solid seam (`#3B412F`), with no outer frame.
  - Dashed topstitching appears **only on the bone-white label**, and only along its **top and bottom short edges** (a real care label is machine-stitched to the garment at both ends), never around all four sides.
  - No "frame within a frame within a frame": one module gets at most one container layer.
- Corner radius: cloth panels 0–2pt, labels 1pt, icons 6pt. No large radii, no pill buttons.
- **Every seam has an origin**: a care label cannot float in the middle of the cloth. Either it is caught by a full-width seam (a 1px solid line spanning the screen) and hangs from it (a neck label), or it is itself the protagonist of the page. A footer label left hanging in open space on the profile screen looks like a sticker.

## 2.5 Hierarchy and Rhythm

- **One giant numeral per screen**. On the boards screen, a date at 50pt and a top-rank multiplier at 84pt are both enormous, and two protagonists cancel each other out. Drop the date to 34pt condensed; the multiplier is the only giant figure.
- **The first screen must show the ranking**: compress the top-rank care label to within 60% of the first screen, so that at least ranks 2 and 3 are visible.
- **Never truncate text**: list subtitles may run to two lines, and truncating copy with "…" is forbidden. Truncation is the flaw that most strongly signals a template.
- **Numbering may be invented; facts may not**: process codes such as ART., LOT, and color numbers are typographic props and can be derived from dates, sequence numbers, and multipliers. But any "promise / statistic / selling point" copy (such as "100% sourced" or "We never sell your number") may only come from real data or the original text.
- **Whitespace must be intentional**: large empty areas are allowed only above the title. If the space between the title and the action area is empty, fill it with a three-column parameter table (sample count / sourcing / issue number), like the spec panel on the back of a hang tag, rather than leaving it blank.

## 3. Typography

- CJK text: PingFang SC (system); titles Semibold/Bold, body Regular, line height 1.45. Open-source alternatives: Source Han Sans / Noto Sans SC.
- Latin, numerals, and parameters: **SF Pro Condensed** (`.width(.condensed)`) in all caps, Semibold–Black, tracking +4–10%, echoing the spirit of the archetype's custom condensed grotesque. Open-source alternatives: Barlow Condensed / Roboto Condensed.
- Monospace (SF Mono) is used **only for strings of numeric codes** (`1125 · 00489 · V0489`), never for English word headings. A screen full of monospace looks like a developer tool. Open-source alternative: JetBrains Mono.
- Forbidden: rounded typefaces, serifs, script faces, emoji.

## 4. Signature Components

1. **Spec Label (care label)**: bone-white ground + label ink; one line of machine stitching at the top and one at the bottom; a top line of condensed capitals reading `TECHNICAL LABEL`; one line of garment-style three-part numbering `1125 · 00001 · V0010` (season · style number · color number, where color number = multiplier); the multiplier is the largest type on the label; a key/value parameter table below.
2. **Patch**: a black square, hunter green inner border, and an original four-point navigation mark (long sunflower-yellow rays + short hunter-green rays). The two **bone-white four-hole buttons** must be clearly visible. The buttons that say "this can be removed" are the soul of the component. It appears only in the brand position and on the credential card of the profile screen.
3. **Dye Strip**: 14 color cells, mapped logarithmically to the scale. The peak cell is dyed yellow only on the screen's protagonist; in list rows the peak cell is bone white.
4. **Numbering**: every module carries one line of condensed capital numbering (`N°01`, `ART.`, `LOT`).

## 5. The Four Screens

- **boards (rankings)**: top bar = patch + the app title + research number + `N°24`. The date is 34pt condensed, on the same line as the weekday, and does not compete for attention. Segments: `01 Feed 02 App …`. A "movers" board ranked by multiplier: the top rank **is a large care label sewn directly onto the cloth** (no cloth-panel frame around it), with the icon and name above the label. The multiplier sits on the bone-white label in label ink; the screen's only yellow goes to the peak cell of the top rank's dye strip. Ranks 2–6 are one garment per row: number, icon, name, two-line subtitle, multiplier. A logarithmic dye strip runs beneath the text column (from the left edge of the name to the right edge of the row), like a color swatch strip along a selvedge. The top rank's "why" text moves out of the label to sit below it; the label keeps only the numbering, multiplier, and dye strip.
- **detail**: the technical file for feed[0]. Large name + large care label (three-part numbering / ×10 / 3 → 31 / source / metric / release date) + dyed bar chart (D0 in yellow) + `01 Growth trigger TRIGGER` `02 Product composition COMPOSITION` + a bone-white square-cornered button.
- **ask**: a two-part composition. Above, a giant three-line title (a laboratory letterhead); below, suggestions **anchored to the bottom, directly above the input field**. Between them sits a three-column parameter table (`SAMPLES 3,000+` / `SOURCED Cited` / `ISSUE N°24`) with large condensed numerals and small captions, the columns divided by vertical hairlines. The suggestions are three seam-separated rows, each opening with a large condensed number such as `Q.01`, not three cards. The sunflower-yellow square button to the right of the input field is the screen's only yellow.
- **me (profile)**: an "authenticity credential card": black card, thin solid hunter-green border, patch, grouped serial number. Then a list. The footer is a **neck label** (a small bone-white label with stitching at top and bottom) carrying the app name, version, and number. It hangs from a full-width "neck seam" (draw the seam first, then set the label's top edge against it). Between the end of the list and the neck seam, a single line of condensed `CARE` instructions serves as the transition.

## 6. Three Iron Rules

1. **Cloth before interface**: the ground is dyed olive cloth. Hierarchy comes from seams and tonal steps, not from shadows, glass, or outer frames.
2. **Everything is numbered**: every module carries a line of condensed capital parameters, and data is presented as a care-label parameter table.
3. **Yellow appears once**: sunflower yellow goes to the single most important position on each screen (+ the patch).

## 7. Forbidden List

Gradient backgrounds, frosted glass, shadowed cards, four-sided dashed frames, frames within frames, pill buttons, large corner radii, rounded typefaces, emoji, screens full of monospace, two giant figures on one screen, truncating copy with "…", reproducing the official compass badge / wordmark / official photography, bundling commercial font files.
