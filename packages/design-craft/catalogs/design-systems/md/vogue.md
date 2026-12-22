# Vogue v2 — The Cover Is the Interface (The Masthead System)

> An independent design-language study, inspired by Vogue. It describes temperament, proportion, and rules only. Typefaces are named by family alongside open-source or system alternatives; no commercial font files are included,
> and no Vogue trademark, wordmark, official photography, or other copyrighted imagery is used. Version: v3 (revised after the second build review; final).

## 0. Soul (in one sentence)

**A magazine that lays out data like a fashion editorial: paper white, ink black, and a Didone at its thickest and thinnest — all authority comes from proportion and white space, never from color or ornament.**

Four things you would recognize with the logo covered:
1. **The Masthead** — a full-width, giant wordmark with hairline serifs and heavy vertical stems, pressed against the top edge of the page, occupying the screen the way a cover does.
2. **The extreme contrast of the Didone** — stems as heavy as blocks of ink, hairlines and serifs thin enough to nearly break. The numerals are especially beautiful (the ball terminals on 2, 3, 5, and 9).
3. **Cover-line grammar** — one line of giant type, one line of small tracked all-caps, and one line of italic: three voices set side by side, with hierarchy carried by size difference rather than color.
4. **Editorial discipline** — hairline rules, page number and issue line (Folio), numbered figure captions (FIG.), bylines, drop caps. This is where the authority comes from.

## 1. Color: Black and White Are the Brand Colors

| Role | Value | Usage |
|---|---|---|
| Paper | `#FFFFFF` | The only background. The white of glossy coated stock — never cream. |
| Plate | `#F4F2EE` | Used very sparingly: plate backgrounds (the mount behind an icon) and input field fills. |
| Ink | `#0A0A0A` | Body text, headlines, solid buttons, hairline rules. |
| Caption | `#6E6A66` | Captions, bylines, the issue line (≥5:1 against white). |
| Rouge | `#C4122F` | **Only ever "the editor's red pen"**: small marks no larger than 8×8pt — the dot on the current section, the corner dot on the cover story. |

- Prohibited: gradients, shadowed cards, rounded pill-shaped color blocks, a second accent color, colored icons.
- **Giant numerals are always ink black.** (v2) The first build printed ×489 in rouge, and it read like a sale price tag. The largest thing on a Vogue cover is black; color is only ever an accent.
- Appearance: light only (paper white). A magazine is printed on white paper.

## 2. Typography (Three Voices)

| Voice | Use | Latin / numerals | Chinese |
|---|---|---|---|
| **Display — the masthead voice** | Masthead, giant numerals, Latin names inside main headlines | Didot (ships with iOS as `Didot` / `Didot-Bold` / `Didot-Italic`); fallback Bodoni 72; open-source alternatives Playfair Display / Bodoni Moda | — |
| **Headline — the headline voice** | Chinese headlines, standfirsts, pull quotes | Same as above | A high-contrast Song-style serif: the open-source **Noto Serif SC / Source Han Serif** (Black/Bold for headlines, Regular for body). iOS has no system Song-style serif, so bundle a subset as needed |
| **Rubric — the section voice** | Section names, issue line, captions, buttons, tabs | Futura Medium, all caps, tracking 0.18–0.25em (a geometric sans that echoes magazine section labels); open-source alternatives Jost / League Spartan | PingFang SC Medium 11–12pt, tracking +2 |

Rules:
- **A size difference of at least 4×**: the largest type (masthead / multiplier) is ≥ 64pt; the smallest (rubric) is ≈11pt. Use the middle sizes sparingly. There is no "16pt for everything."
- Use Didot only at ≥ 20pt (its hairlines vanish at small sizes); all small Latin text goes to the Rubric voice.
- Chinese headlines: line height 1.15–1.25, tracking 0 to -0.5; body line height 1.6.
- Italic Didot is the "whisper": use it for subtitles, units, and dates to give the page a thread of fashion.

### 2.1 Headline Construction (new in v2)

- Every product title in the form `Name: description` is split into two layers: **the Chinese description = the headline** (Noto Serif SC Black), and **the product name = the kicker**.
- When the product name is in Latin letters → Didot Italic (the whisper, with its fashion inflection). **When it is non-Latin (Korean, for example) → never enlarge it**; drop it to Rubric size (≤13pt),
  because the system-fallback Korean sans fights the Didone at large sizes (the 42pt Korean on the first build's detail screen was its worst flaw).
- **Headlines must break into balanced lines**: no orphan line of only 1–3 characters is allowed. In implementation, estimate by character width (Chinese character 1, Latin 0.55) and break manually near the midpoint,
  never splitting a Latin word.
- **Prefer a break point after punctuation** (v3): if an enumeration comma, a comma, or a colon falls within ±35% of the target point, break after it. The second build split a three-character compound word after its second character;
  a break in meaning looks worse than uneven line lengths.

## 3. Layout and Proportion

- Page margins 24pt; separate sections with a **0.5pt ink rule**.
- **A magazine is not a newspaper** (v2): no double-line Oxford rules, no "edition", no boxing the masthead inside rules. The cover builds authority from **air + jumps in scale + a centered masthead**;
  hairline rules only separate entries — they are never used to enclose anything.
- Grid: primarily single-column; data uses a two-column "narrow label left / wide content right" layout (1:3).
- White space is the luxury: each screen is allowed a single focal point, and everything else deliberately gets smaller.
- Corner radius: 0. Images (app icons) are "plates" — square, with no radius or 2pt, paired with a numbered FIG. caption.
- No cards. Group with hairline rules, white space, and numbering.

## 4. Signature Components

1. **Masthead**: the app title in Didot Bold, all caps, centered and full-width, tracking ≥ 0 (Vogue's wordmark is stretched open, not squeezed tight).
   Centered beneath the masthead, a one-line Rubric issue line: `NO. 24 · NOVEMBER 25 · WEDNESDAY`. Nothing sits above it — the masthead is the hat of the screen.
2. **Cover Story**: the entry with the day's largest multiplier. A giant ink-black Didot numeral (×489, ≥140pt, allowed to press against the page margin) is the "cover model",
   with the three-voice "cover line" stacked beside it: small Rubric text / large Song-style serif Black / the Didot italic whisper.
   **Keep the cover line short** (v3): numeral + name + headline + one line of why, with `from → to` tucked into the right side of the kicker line; secondary information such as the launch date stays off the cover.
   **The first screen must reveal at least one complete Contents entry** — however beautiful the cover, the app still has to tell people there is more below. In the second build, entry 02 was cut in half by the tab bar, and that was a flaw.
3. **Contents**: the remaining entries are set as a list numbered `01 02 03` in Didot, with the multiplier in italic on the right, like a magazine's contents page.
4. **Section Nav**: like the section strip on a magazine's contents page — small, tracked open, separated by thin slashes `/`. The current item is ink black with a small leading rouge dot; the rest are gray. No underlined tabs.
5. **Feature (long-form page)**: section kicker → giant headline (balanced breaks) → standfirst → pull-quote numeral → **Stems** → body text with a drop cap → FIG. captions.
5b. **Stems (v2, replacing the line chart)**: one 1pt hairline vertical stroke per day, its height scaled to volume; the final day is a 4pt ink-black bar with a Didot numeral label.
   Like a row of models on a runway, or a barcode — more "editorial" than a line chart, and nothing like a SaaS chart.
5c. **Giant quotation mark “**: an opening quotation mark in Didot at 160pt serves as the visual anchor of the Ask screen (the grammar of the pull quote).
6. **Black Button**: solid ink black, square corners, white text in the Rubric voice, full-width, 52pt. The only form a "button" takes.
7. **Tab Bar**: pure white background + a 0.5pt hairline rule along the top, with three Rubric words (Boards / Ask / Me). The current item is ink black + underlined; the rest are gray.

## 5. Guidance for the Four Screens

- **Boards = the cover**: masthead → section nav → cover story → contents. Goal: at first glance it reads as a magazine cover, not an app list.
- **Detail = the feature**: treat the lead item in the feed as a feature article; the numeral is the "editorial spread".
- **Ask = letters to the editor / Ask the Editor**: giant Didot opening quotation mark → giant question as the headline → numbered letters (Q.1 in italic) → the input field is a single underline + a black square.
- **Me = the masthead page (colophon)**: **the entire page is centered**, stacked vertically entry by entry like a magazine's masthead page, with only a short 24pt hairline rule between entries.
  Do not use a settings list justified to the left and right edges (the first build still read as a settings screen). Sign in = a black Subscribe button.
  Each entry has three layers (v3): **an English Rubric job title** (ARCHIVE / INTEGRATIONS / COLOPHON, like "EDITOR IN CHIEF" on a masthead page) →
  the entry name in the Song-style serif → the value in Didot italic. If the value is empty, do not draw a placeholder arrow (the stranded → in the second build looked like an invitation card). The group of entries is **distributed evenly** between the masthead and the button, leaving no dead white space.
- At the top right of the Ask screen, place the issue number (NO. 24); do not repeat the tab name.

## 6. Red Lines (Anti-Template)

- Don't use the default iOS grouped list, white cards on a gray background, screens full of SF Symbols, or colored pills.
- Don't use Didot anywhere below 20pt.
- Don't add a second accent color; rouge appears only once per screen.
- Don't center everything: the cover masthead and the masthead page are centered; inside pages are left-aligned.
- Don't use newspaper grammar: double-rule boxes, "edition", dense setting.
- Don't let fallback fonts (a Korean sans, the system SF) appear anywhere at ≥ 20pt.

## 7. Evolution Log

- v1 → v2 (after reviewing the first build): removed the newspaper cues; giant numerals changed to ink black and rouge reduced to small marks; headlines split into layers + balanced line breaks; non-Latin names are never enlarged;
  line chart → Stems; giant quotation mark added to Ask; Me changed to a centered masthead page; section nav changed to a slash-separated section strip.
- v2 → v3 (after reviewing the second build): line breaks prefer punctuation; cover line shortened and the first screen reveals a complete Contents entry; Me gains the three-layer structure with English job titles and even distribution;
  Detail tightens the spacing between the numeral spread and Stems, and Stems carries Didot numeral labels at its first and last strokes; the top right of Ask changed to the issue number.
- Final pass (third build): Chinese headlines in Contents entries must also follow balanced line breaking (the first capture of the third build showed an orphan line that split a word in two; the rule was added in code and the screen recaptured).
  Known limitation: headlines without punctuation can only be broken by character width, and semantic break points (between two adjacent words, for example) cannot be determined automatically — a real product should let editors set break points by hand.

## 8. Implementation Notes (SwiftUI)

- Fonts: `Didot` / `Didot-Bold` / `Didot-Italic`, `Futura-Medium`, and `PingFangSC-Medium` are all iOS system fonts.
  For the Chinese Song-style serif, use Noto Serif SC (OFL), subset to the characters each page actually uses (Regular / SemiBold / Black at roughly 180KB each),
  add it to the bundle, and register it with `CTFontManagerRegisterFontsForURL(.process)`. Hiragino Mincho, which ships with iOS, is missing 70+ Simplified Chinese characters and cannot be used.
- Color constants: paper `#FFFFFF` · plate `#F4F2EE` · ink `#0A0A0A` · caption `#6E6A66` · rouge `#C4122F`.
- Light appearance, fixed: `.preferredColorScheme(.light)` on the root view.
