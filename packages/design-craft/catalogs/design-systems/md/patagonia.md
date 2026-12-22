---
name: patagonia-v2
version: 3
source: "Patagonia: patagonia.com (archived CSS, 2025-09: three brand colors #FA4616 / #500778 / #003DA5, typefaces Ridgeway Sans + Copernicus), product-page Specs & Features, hangtags and woven labels, Worn Wear patches, the print catalog, 'Don't Buy This Jacket'-style ad typography, and the peak-name annotations on alpine panoramas"
appearance: light
colors:
  canvas: "#F1EDE4"       # undyed canvas / recycled-paper catalog; the full-screen background
  sheet: "#FAF8F3"        # a surface one step brighter than the canvas
  tag: "#D9C8A5"          # recycled kraft hangtag; used by the Hangtag component only
  ink: "#141414"
  ink-2: "#5B5853"
  ink-3: "#9A958C"
  rule: "#D9D3C7"
  sky: ["#22123F", "#500778", "#A3195B", "#FA4616", "#F47B29", "#FEB904"]  # dusk sky bands (top → bottom)
  ember: "#FA4616"        # brand red-orange: once per screen
type:
  display: "PingFang SC · heavy · tracking -0.5"
  numeral: "SF Pro · black · compressed · tabular; the unit '×' shares the numeral's color and weight, at 55% of its size"
  body: "PingFang SC · regular 15 · line spacing +6"
  serif: "New York italic (the system stand-in for Copernicus) · Latin and numerals only: issue number No. 24, rank 01"
  label: "PingFang SC · semibold 11 · tracking +1"
radius: { label: 2, card: 4, icon: 10, tag: 6 }
spacing: { gutter: 20, section: 32 }
---

# Patagonia · Mobile Design Specification

## 1. Soul

Cover the logo and Patagonia is still recognizable, because three things are layered together:
1. **A ridgeline silhouette against a dusk sky**: flat bands of sky color and pure black mountains. Not a gradient; the bands are printed on one stripe at a time.
2. **The honesty of gear**: hangtags, woven labels, and the product page's "Specs & Features". One fact per line, no boasting.
3. **The voice of the catalog**: heavy black headlines that speak as plainly as a protest poster, with ranks and issue numbers set in serif italic, like the running head of a field report.

Translated into an app with no campaign imagery, only text and data:
- **The data is the mountain**: product growth is drawn as mountains. The rankings home screen is an **alpine panorama**, where each product is a peak, peak height = growth multiple, and each summit is annotated "489×" the way a mountaineering panorama names its peaks.
- **Detail = a mountain's dossier + a product spec page**.
- **Profile = a kraft-paper hangtag**.

## 2. Color

- The background is `canvas`, undyed canvas; text is near-black `ink` in three steps.
- `sky` lives only in the "sky" (the panorama and ridgeline panels). It is always flat horizontal bands, narrowing toward the horizon (weights 3.2 / 1.6 / 1.1 / 0.8 / 0.6 / 0.5).
- `tag` kraft is reserved for the hangtag.
- `ember` appears once per screen.

## 3. Typography

- Headlines are PingFang SC heavy, in short phrases, like a poster.
- Numerals are SF Pro black compressed. **The "×" shares the numeral's color and weight and is only one size smaller.**
  (Lesson learned: a small gray "×" hanging off the lower right of a large numeral reads as a close button.)
- Body is PingFang SC regular. iOS ships no built-in Simplified Chinese serif (Hiragino Mincho lacks Simplified glyphs, so mixed setting causes fallback jumps),
  so the serif New York sets Latin and numerals only. If open-source fonts can be bundled, CJK body text may switch to Noto Serif SC / Source Han Serif.

## 4. Components

- **Woven label**: white text on black. Height follows the text (4pt above and below). A 4pt-wide vertical sky strip on the left is **overlaid inside** the label and never adds to its height.
  (Lesson learned: the color strip stretched the label into a 60pt-tall black block that looked like a button, not a label.)
- **Panorama** (rankings hero, full-bleed, height 250): sky bands + two layers of mountains.
  - **Mountains occupy only the bottom 55% of the panel.** The valleys between peaks must dip low enough to reveal the three warm bands (red / orange / gold). The warmth of dusk is what makes it Patagonia; with only purple left, it becomes a night scene.
  - The front range is pure black. The back range is a flat fill of `#3A1846` (opaque), offset higher and lower than the front range to create depth.
  - Peaks are asymmetric: a long left slope, a steep right slope, and a notched sub-peak on every mountain. Isosceles triangles are forbidden.
  - Peak height = 0.24 + 0.32 × log(multiple)/log(max multiple) (unit: panel height). The tallest peak sits in the center.
  - The summit leader line is 0.5pt white. It starts **below** the annotation and stops 4pt short of the summit, and it never crosses a numeral.
  (Lessons learned: enlarging the top-ranked item's "flat ground + cliff" curve into a hero produced a retro striped flag. Isosceles triangles with black mountains filling half the screen produced a Halloween silhouette that hid every warm band.)
- **Elevation profile** (detail, height 190): a single product's curve on a log scale, drawn as a profile and not as a hero.
  A white 0.5pt dashed line crosses the sky at peak height and is labeled "31"; the starting point is labeled "3". Along the bottom edge of the panel sits one 4pt tick per day, with "14 days ago / Today" at the two ends.
  (Lesson learned: the detail panel looked identical to the home panorama and felt repetitive. A profile needs ticks, like the elevation chart of a climbing route.)
- **Spec table**: a 1pt ink heavy rule on top and 0.5pt `rule` between rows; left column 11pt ink-3, right column 15pt ink.
- **Stitch line**: 1pt, dash pattern [2.5,2.5], round caps, inset 4pt, color ink-3. It should be fine enough to read as "fabric" at first glance and as thread only at second glance.
  (Lessons learned: long dashes read as a coupon cut line. At 1.2pt in ink-2 the line was still too loud and read as a dashed frame.)
- **Hangtag**: kraft `tag`, both top corners clipped, rotated -1.5°. The punched hole is ringed by an ink-2 metal eyelet, and **a string runs from the eyelet up and off the screen** (the string rotates with the tag).
  The tag is filled edge to edge: woven label + issue number → large "Sign In" → heavy rule → three spec cells (issue / date / version) → the primary button, rendered as a full-width black bar along the bottom of the tag, with ember on the arrow only.
  (Lesson learned: a hangtag with no string is just a tilted beige card. With its lower half left empty, the button looked like a sticker floating on the paper.)
- **List row**: serif-italic rank + icon + product name + the full "why" (never truncated) + the multiple and "3 → 31" on the right. No sparklines (a 16pt-tall curve looks like a scribble).
  The top-ranked multiple is set in ember, and that is the only ember on the rankings screen.

## 5. Screens

- Rankings: woven label + No. issue number → date → poster headline (headlines written for the app take no commas and break the line instead: "6 mountains / rising today.") → **panorama (full-bleed)** → segmented control → ranked list (01–06, matching the summit labels).
- Detail: back → source woven label → headline + subtitle → elevation profile → why it's rising / what it is → spec table → a single stitched row, "Find a playbook worth borrowing", that sends the user to Ask (copy drawn from the app's suggested prompts).
  Spec values drop redundant words (the value in the "Released" row no longer ends with "released").
- Ask: composed as a single poster. Woven label → headline (the sky) → subtitle → **horizon**: a short full-bleed panorama (height ≈150, no annotations, the same data mountains) → three stitched suggestions → input field (with the screen's only ember, on the send button).
  (Lesson learned: 300pt of empty space between the headline and the suggestions read as unfinished, not as whitespace. A Patagonia poster puts "the words in the sky, the people below the mountain".)
- Profile: title → **kraft hangtag** (sign-in) → spec rows → footer fine print. No rainbow divider.
  (Lesson learned: the color band at the bottom looked like a pasted-on rainbow, and the lower half of the screen was empty.)

## 6. Don't

- Smooth gradients, glassmorphism, shadowed cards, neon colors.
- The official Patagonia logo, the original Fitz Roy silhouette, or official photography. Mountains may only be generated from data.
- Commercial font files. Specify font families and system substitutes only.

## 7. Signature Moments (recognizable with the logo covered)

1. Rankings hero: six black mountains in dusk bands, summits labeled "01 489×", like a mountaineering panorama.
2. Detail: one mountain's elevation profile, with a dashed line marking the peak.
3. Ask: the poster with the words in the sky and the people below the mountain.
4. Profile: the kraft hangtag hanging from its string.
5. Woven label: white on black + a narrow strip of sky.

## 8. Self-Review Checklist

- [ ] Exactly one use of ember per screen.
- [ ] The sky is always flat bands, and the warm bands (red / orange / gold) are visible.
- [ ] No hairline crosses any text; no mountain is an isosceles triangle.
- [ ] No body text is truncated to "…".
- [ ] No serif is mixed into CJK text; serif italic is reserved for No. / 01.

## 9. On-Device Review and Open Issues (start the next revision here)

Established: the panorama (asymmetric two-layer mountains, summit annotations, visible warm bands), the elevation profile (ticks + dashed peak line), the horizon poster, the hangtag on its string, the woven label, and one ember per screen.

Open issues:
- Panorama: the black ground at the bottom still takes up about 13%, almost hiding the lowest gold band. Lower the front-range baseline to 0.08 and the valley floors to 0.07.
- Detail profile: the peak lands on the far right edge and reads as a wall, so leave an 8% margin on the right side of the profile. The small patch of red-orange exposed in the dip looks like a lava pool, so the sky beneath the profile can stop at the magenta band.
- Detail spec table: "Daily installs 3 → 31" repeats the numbers above the profile. The table can keep only non-numeric facts such as source / release / developer region.
- Ask: about 40pt of empty space remains above the horizon. Move the subtitle down against the horizon, as "a single line of small type in front of the mountains".
- Profile: the No. 24 in the tag's corner repeats the issue number in the spec cells. The list area below the tag feels generic and could be reset as "spec" typography on the back of the hangtag.
