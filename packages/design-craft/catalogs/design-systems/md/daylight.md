# Daylight Computer · Mobile Design Language v3

> An independent design language study, inspired by Daylight Computer (the DC-1 tablet, the Live Paper reflective display, the amber backlight).
> Names font families and open-source or system substitutes only. Ships no commercial font files and uses no official logo, photography, or product imagery.
> Color values are taken from the public CSS variables on daylightcomputer.com (observed 2026-12): `cream #FAF5F2`, `night #18190F`, `amber #FF9D00`, `cream-dark #E8DED8`, `cream-darkest #D1C9C3`.

## 0. Soul
**A sheet of paper lit by the sun.** The screen does not emit light; it reflects sunlight falling on paper. Only after dark does a small amber lamp come on, free of blue light.
Cover the logo and the product still reads as Daylight, because four things are present at once:
1. **A warm cream paper ground.** Not white, and not a beige card: the entire app is one page.
2. **The ink is a warm olive black** (#18190F). Text and graphics use only the ink and its tints, like grayscale on Live Paper.
3. **Amber is the light source itself, not a glow.** It appears only as a solid, luminous object: a sun dot, today's bar, the send button. One lit element per screen. It is never a text color or a stroke, and **never a radial glow behind text** (on cream paper, a blurred orange patch reads as a stain or a coffee ring, not as light).
4. **A gentle serif** for headlines and numerals, a rounded sans for supporting text: the typography of a well-made book, not a dashboard.

## 1. Color
| Role | Hex | Usage |
|---|---|---|
| paper | `#FAF5F2` | Global background |
| shade | `#EFE7E2` | Live Paper panel (a screen within the screen), one step darker than paper |
| seam | `#E8DED8` | Hairlines, the circular back-button ground, secondary pills |
| ink | `#18190F` | Body text, headlines, charts, primary button fill |
| ink-2 | `#6F6C63` | Secondary captions, units, dates |
| amber | `#FF9D00` | The sun dot, today's bar, the send button; **one lit element per screen** |
| night | `#18190F` | Background of the Ask night-reading screen |
| moonlight | `#F5E6D3` | Text on the night-reading screen (the color of paper under amber backlight); secondary `#9A8F7E` |

Prohibited: cool grays, pure white #FFF, blues and purples, glassmorphism, neon, multicolor gradients. Amber is never a text color (insufficient contrast on cream).

## 2. Typography
- **Headlines and numerals: a gentle serif.** The brand uses ABC Arizona Flare (commercial, not included). On iOS, use the system **New York** (`.design(.serif)`); open-source substitutes are Newsreader / Fraunces (low optical sizes). Weights Light–Regular; never bold.
- **Supporting text and UI: a rounded sans.** The brand uses ABC Room / Room Extended (commercial). On iOS, use SF Pro; set Latin eyebrows in **SF Pro Expanded** (`.width(.expanded)`), all caps with tracking 1.6, as the counterpart to Room Extended. Open-source substitutes are Inter / Instrument Sans.
- **Chinese text must explicitly specify `PingFangSC-Light / Regular / Medium`.** When Chinese is set with `.design(.serif)`, the weight does not carry through the CJK fallback: large headlines render as a heavy-looking Regular and the book-page quality is lost. Rule: a pure-Chinese headline = PingFangSC-Light; a large figure containing digits or Latin = New York Light.
- **Chinese typefaces**: iOS ships no Songti-style serif (verified on the iOS 26.4 simulator: no Songti, and Hiragino Mincho lacks 74 common Simplified characters). All Chinese falls to **PingFang SC**; headlines achieve the book-page feel through Light/Regular at large sizes with generous line spacing. The serif carries Latin letters and numerals only.
- All numerals use `monospacedDigit()`. The multiplication sign "×" shares the numeral's family, **set at only 55–60% of the numeral's size**, baseline-aligned (composed with `Text + Text`). At 112pt, a × the same size as the digits looks like a heavy black cross and upstages a figure such as 489.

## 3. Signature Components
- **Live Paper panel**: corner radius 22 (continuous curvature), filled `#EFE7E2`, with a 1px inner shadow along the top and a 0.5px outer stroke of ink at 6%, like a reflective display set into the paper. Charts and icons live inside it.
- **Grayscale icons**: every app icon is desaturated (grayscale 1), given contrast 1.05, and multiplied very lightly with the paper tint #F7F0EA, as if displayed on Live Paper: "deliberately boring black and white." Too heavy a multiply combined with reduced contrast makes light icons (a white-background app icon, for example) nearly vanish into a disabled state; keep the treatment light.
- **Sun** (the brand's only light-source symbol): a solid amber dot, allowed a single ring of soft light with a radius ≤ 2.2× around it. Used in the sun arc, the sunrise on the Me screen, and the send button. Do not draw rays (a sun with 16 rays is a weather icon or clip art).
- **InkBars**: a 14-day trend drawn as thin ink bars on a **logarithmic scale** (on a linear scale, a range of 6→2935 collapses into 13 small dots and 1 bar, like Morse code with a large gap in the middle). Bars grow from a 0.5pt ink baseline, with a minimum height of 3pt and square ends with a 1pt corner radius. **Bar width = 30% of the spacing** (46% reads as a row of piano keys or building blocks, too heavy; only thin bars look like ink lines on Live Paper). The final bar is solid amber (today = light), with no glow.
- **SunArc**: a shallow arc spanning the full screen width, with a horizon line. The path already traveled is solid, the path ahead is dashed, and the amber sun rests at the 9:41 position. It is the home screen's "date" and its divider, not a small ornament in a corner (placed top right at 96pt, it reads as a quarter-circle chart).
- **Sunrise**: half an amber sun showing above the horizon, plus two concentric dashed orbits (the same dash as the sun arc), with a soft-light radius ≤ 1.15× and α ≤ 0.22. It sits at the **bottom** of the Me screen as the page's horizon, with the footer fine print set beneath the horizon line. Placed at the top of the page, it leaves 300pt of dead space below.
- **Ink pill button**: ink fill, paper-colored label, fully rounded, height 54, label in PingFangSC-Medium 16. A single action may collapse into a 60pt circular ink arrow button. Secondary pill: `#E8DED8` fill, ink label.
- **Floating pill tab bar**: an ink pill floating at the bottom with three text items (Boards / Ask / Me); the selected item is lifted on a small paper-colored pill. The night-reading screen inverts it (moonlight pill + ink selection).
- **Segments are a table of contents, not buttons**: a horizontal row of plain text. The selected item is ink Medium with a 1pt ink rule beneath; the rest are ink-2. A row of five round pills is a generic Tailwind template.
- **Folio numerals**: ordinals are set in New York Italic (`01` `02`… for boards and settings; `i.` `ii.` `iii.` for night-reading suggestions), in ink-2, like a book's page or chapter numbers.
- **Paper grain**: extremely faint noise (α ≤ 0.04), there only to keep the paper from looking like a screen.

## 4. Layout
- Margins 22; paragraph spacing 28–36; body 15–17 with line spacing +6 to +9 (the leading of a book, not of an app).
- Large Chinese headlines in PingFangSC-Light 34–44, line spacing +1 to +6; only one large headline per screen.
- Hairlines 0.5pt `#E8DED8`; lists do not use cards.
- Night-reading screen (Ask): night background, moonlight text, and an amber "campfire" glow at the bottom. This is the same brand in the evening. A large background glow works on a **dark ground** (it reads as a lamp) and fails on cream (it reads as a stain). The root view of the night-reading screen must set `.preferredColorScheme(.dark)`; otherwise the status bar renders in black text.
- **A large numeral is a page-level event**: the top entry's multiplier is set in New York Light 104–120pt, tracking -3, directly on the paper and never inside a card. Placed inside a panel, it leaves large dead zones above and below.
- Never repeat the same word twice on a screen (for example, a "Sign in" headline above a "Sign in" button).
- **Large Chinese type must not leave orphans**: drop a large Light subtitle to 21pt so it fits on one line, rather than leave two or three characters stranded on a second line.
- **Data badges travel with their numbers**: the × multiplier follows the reading immediately, on the same baseline. Do not push it to the far right to float alone (a ×10 pill that does not share a line with its 31).
- **Home screen density**: the first screen must show at least the top entry plus 2 list entries. Headline 34, sun arc 40 tall, chart 56 tall; give the space to the list.

## 5. Screens
- **boards**: a top row + a large Chinese Light headline (34); the full-width sun arc as the date divider; text table-of-contents segments. The top entry (sorted by multiplier) = grayscale icon + name row → oversized New York multiplier → single-day install reading → logarithmic ink bars inside Live Paper → the reason. The remaining 5 entries are set as a book list: folio numeral + grayscale icon + name + multiplier.
- **detail**: back; grayscale icon + source eyebrow; name + Light subtitle (21, one line); "3 → 31" as a large New York Light numeral, followed on the same baseline by a small ×10; Live Paper logarithmic ink bars (today in amber); the "Why it's rising" and "What it is" sections set like book pages (17pt / line spacing +9); ink pill CTA.
- **ask**: night-reading mode (dark status bar) with the amber campfire; a three-line large headline in PingFang Light; three suggestions with New York Italic ordinals; a moonlight input pill + an amber sun send button.
- **me**: "Sign in" in large Light type + a circular ink arrow button on the right (do not write "Sign in" twice); settings rows set directly on the paper, separated by hairlines; the sunrise horizon at the bottom of the page (the only amber), with the footer fine print tucked beneath the horizon.

## 6. Findings After the Third Round of Device Captures (Starting Point for the Next Version)
- What holds: the sun arc (home) / the sunrise horizon (Me) / the amber send button (night reading) together form one sun across one day. The giant New York Light multiplier + small × is the home screen's memorable moment. The thin logarithmic ink bars + amber "today" do not degrade across 6 real data sets. The night-reading screen is "the same brand in the evening," not a separate skin.
- Still to improve: ① Light icons (a white-background app icon, for example) wash out almost entirely to white after the grayscale treatment; the next version should consider giving Live Paper icons a 0.5pt inner stroke of ink at 14%, or a backing plate in the shade color. ② The small × in a list row's `×48` looks slightly frail at 28pt; at small sizes the × ratio may be relaxed to 70%. ③ There is too much whitespace between the list and the sunrise on the Me screen; if real content exists (recent conversations, for example), it belongs in this "sky." Do not add more decoration.
- Do not backtrack: no glow on the cream ground; no sun rays; no large numerals inside cards; no pills for segments.
