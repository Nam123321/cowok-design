# Financial Times — Mobile Design Language (v3, final)

> An independent design language study, inspired by the Financial Times. It names typeface families and their open-source or system substitutes only. No commercial fonts are bundled, and no FT logos, official photography, or illustration are used.

## 0. Soul

**On salmon-pink newsprint, with the order of a newsroom and the rigor of a graphics desk, treat every product gaining traction as a piece of market news worth printing.**

Cover the logo and only four things still say FT:

1. **The color of the paper.** Not white, but the warm pink sheet `#FFF1E5`, laid edge to edge, with no white cards.
2. **The skeleton of a newspaper.** Heavy black section rules, hairline dividers, section kickers, and the two-typeface counterpoint of serif headlines against sans-serif body copy.
3. **FT-style charts.** Horizontal gridlines only, value ticks set on the right, a title + subtitle + "Source" footnote, and a line in deep Oxford blue.
4. **A restrained color grammar.** Teal is the only action color; claret belongs to "Me" alone; Oxford blue belongs to the voice of opinion and AI alone. Everything else is ink.

## 1. Color

| Token | Hex | Usage |
|---|---|---|
| paper | `#FFF1E5` | Global background (replaces white) |
| wheat | `#F2DFCE` | Secondary surface: market strip, data boxes, sign-in panel |
| ink | `#33302E` | Headlines and primary body text (a warm ink, not pure black) |
| black-90 | `#1A1817` | Heavy section rules, masthead |
| black-60 | `#66605C` | Secondary text, explanatory copy outside kickers |
| black-50 | `#807973` | Footnotes, sources, axis ticks |
| rule | `#CCC1B7` | Hairline dividers |
| rule-soft | `#E6D9CE` | Chart gridlines |
| teal | `#0D7680` | The only CTA color; links, kickers, the up marker ▲ |
| oxford | `#0F5499` | Primary chart line; the voice of "Ask" (opinion/AI) |
| claret | `#990F3D` | Used only for "Me" (the myFT semantic) |

Rules:

- At most one color "speaks" per screen (teal, oxford, or claret, chosen by the page's meaning). Everything else is ink.
- No gradients, no shadows, no frosted glass. Hierarchy comes from the two levels "paper → wheat surface" and from rules.
- The brand logo pink `#FCD0B1` never enters the interface.

## 2. Typography

| Role | Original FT family | Substitute (open-source / system) |
|---|---|---|
| Headlines / masthead / large numerals | Financier Display (Klim) | CJK: **Noto Serif SC** (OFL, subset at build time to the glyphs in use) · Latin/numerals: **Georgia** (iOS system) |
| Long-form body | Financier Text / Georgia | Noto Serif SC Regular |
| UI, kickers, standfirsts, labels | Metric (Klim) | SF Pro + PingFang SC (system) |

- Headlines: **Noto Serif SC Bold** (large headlines) / SemiBold (list titles), line height 1.2, tracking 0. CJK headlines are never set in italics.
  - **The Black weight is reserved for the masthead alone.** Black across a full screen reads like signage and loses Financier's composure: a medium weight that lets size do the talking.
- **All numerals are serif lining figures** (the Latin numerals built into Noto Serif SC). Georgia's old-style figures make ranking numbers such as 2/3/4 bob up and down, and data columns lose their order. FT numerals are tabular matter, not calligraphy. Georgia is retired.
- Kicker: system sans-serif, 11–12pt Semibold, Latin in all caps with tracking 0.8, teal.
- Standfirst: system sans-serif, 17pt Regular, black-60. The FT standfirst is sans-serif, and this is the key to the two-typeface counterpoint.
- Market figures use SF monospaced digits via `monospacedDigit()`.
- **The multiplier sign "×" is set in sans-serif at font size × 0.7, Medium**, tight against the numeral. The × in Noto Serif SC is a full-width glyph, which makes "× 10" look split into two separate characters.
- **Western punctuation stays out of the CJK font.** The “ ” in Noto Serif SC are full-width glyphs that sit right of center in the em box, so a standalone decorative quotation mark picks up a phantom indent. Use the Western glyphs of the system serif (New York) for decorative quotation marks.
- **No orphans in headlines.** Narrow the large-headline container to roughly 82% of screen width (≈300pt) so that two lines run close to equal length. The last line must never hold just one or two characters or a single word.
- Missing glyphs (Korean and others) fall back to the system sans-serif, so **never let foreign-script product names into a large serif headline**. The headline carries only the tagline in the interface language; the product's original name goes in the tearsheet row (icon + name, sans-serif).

## 3. Skeleton and Rules

- Section header: **a full-bleed 4pt black rule (black-90)** with the section name in bold serif 8pt below it. This is the strongest brand signature in the app and appears at least once on every page.
- Item dividers: 0.5pt hairline in rule, inset by the 16pt left and right margins.
- No rounded cards. Buttons are square-cornered (corner radius 0–2pt). The app icon is the only element allowed rounded corners (radius = side length × 0.18), with a 0.5pt rule stroke.
- Grid: 16pt left and right margins; 4pt baseline rhythm; 28pt between sections.

## 4. Signature Components

1. **Masthead.** A newspaper "ears" structure: **two lines in each ear, deliberately symmetrical**. The left ear, left-aligned, reads "Issue 24 / publication name"; the right ear, right-aligned, reads "Wednesday / November 25". Both are sans-serif 11pt, first line ink Semibold, second line black-60; a single-line right ear gets squeezed and wraps. Between them sits the app title in serif Black, 26pt, tracking 2. Go no larger: 30pt with tracking 4 looks like a shop sign. Below, a 0.5pt ink rule and a second 0.5pt ink rule 2pt beneath it form the double-rule masthead.
2. **Market strip.** Wheat background, one scrolling line of "Product name · value ▲×N" with a teal up triangle. Growth data is reported like share prices.
3. **Section navigation.** Sans-serif 15pt; the selected item is ink with a 3pt ink underline, the rest black-60.
   - **The tab bar follows the same grammar.** A 0.5pt ink rule caps the bar, and the selected item presses a 3pt color bar (in the page's voice color) onto that top rule. Icons are thin-line and stay unfilled when selected; the iOS default of "filled = selected" is not used.
4. **FT chart.** Title (sans-serif Semibold) / subtitle (black-60) / horizontal gridlines in rule-soft / ticks on the right / zero line in ink at 1pt / a 2pt oxford line with a solid dot at the end point and an **end-point value label** (oxford sans-serif Bold, placed above and to the left of the dot) / x-axis ends labeled "13 days ago · Today" / "Source: …" at the bottom in black-50 11pt.
5. **Key figures bar.** Three equal-width columns, "Start / Now / Gain", separated by 0.5pt vertical hairlines, with ink rules above and below. Numerals are serif SemiBold 28pt; the Gain column is teal. It replaces the earlier, misaligned box of large numerals set against a vertical rule.
6. **Ranking numerals.** Serif Regular 28pt lining figures in ink, hanging on the left. The data column on the right = multiplier (serif Bold 19pt) + a 56×18 sparkline (oxford 1.5pt, no grid).
7. **Buttons.** Solid teal with paper text (primary); 1pt ink outline (secondary). Square corners.
8. **Tearsheet row.** A 36pt icon + the product's original name (sans-serif Semibold) + "Source · release date". It is a translation of the FT company page.
9. **Kickers must carry information.** When all six items come from Google Play, do not repeat the same all-caps kicker on every row; that is noise. List rows instead take a meta line beneath the title, "Google Play · Released October 28", in black-50. Teal kickers are reserved for the lead story and detail pages.

## 5. Editorial Direction for the Four Pages

- **boards (ranking home) = the front page.** Masthead with ears → market strip → section navigation → lead story (the first feed item: teal kicker, large headline in the interface language, standfirst = the "why", tearsheet row, a small FT chart with ticks) → "Today's ranking" section header → numbered list for ranks 2–6 (numeral / name / tagline / meta / multiplier + sparkline).
- **detail = an FT article.** **The first screen must tell the whole story:** kicker → large serif headline (the tagline) → standfirst (the "why", which is the actual news) → tearsheet row → key figures bar → FT chart (with x-axis labels "14 days ago / Today" and a source) → "What it is" section header + serif body copy (the "what").
- **ask = the opinion page / Ask FT.** Oxford is the voice here. **Even the 4pt section rule switches to oxford**; left black, the voice does not carry through. A large oxford serif quotation mark "“" precedes the headline as the opinion-page marker. Large serif headline → standfirst → three suggestions presented as numbered "letters to the editor" → a square-cornered input field at the bottom with an oxford send button.
- **me = myFT.** Claret is the voice here. Large headline "Me" → wheat sign-in panel → "This issue" key figures bar (issue number / today's items / top gain, all derived from the data, never hard-coded) → settings rows → a small double-rule masthead in the footer. Without the lower sections the bottom half of the screen sits empty and reads like a settings template.
  - Sign-in panel: a 4pt claret top rule **running the full width, flush with the panel's top edge** (inset by 16pt, it looks misaligned); the kicker "Account"; square-cornered input fields for "Phone number + verification code"; a claret primary button, "Sign in". The same word never appears twice within the panel.

## 6. Don'ts

- White backgrounds, white cards, shadowed cards, pill buttons, gradients, emoji.
- More than one accent color on a single page.
- Serif on small UI labels; sans-serif on large headlines.
- Carrying over the card layout of an earlier, card-based version of the app.

## 7. Revision History

- **v1 → v2:** The Black weight is pulled back to the masthead alone. Georgia's old-style figures are retired, and all numerals become lining serif figures. Lead-story and detail headlines carry only the tagline in the interface language, with foreign-script names moved to the tearsheet row. Lists lose their repeated kickers and gain sparklines. The detail first screen is reordered: the standfirst now uses the "why", the large-numeral box becomes the key figures bar, and the chart gains an x-axis. The Me page gains the "This issue" data bar and loses the duplicated "Sign in".
- **v2 → v3:** The masthead ears become two symmetrical lines. The × becomes a smaller sans-serif glyph. Headlines are narrowed to prevent orphans. Charts label the end-point value. The tab bar adopts the "color bar on the top rule" selection grammar. The Ask section rule switches to oxford and gains the opinion quotation mark. The claret top rule on the Me page runs the full width of the panel.
- **v3 refinements:** The opinion quotation mark switches to the New York Western glyph so that it sits flush with the left margin. The × scale moves from 0.62 → 0.7.
