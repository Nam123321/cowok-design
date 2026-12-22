# Polestar — Mobile Design Language (polestar-v2 · final)

> An independent design language study, inspired by Polestar. This is not an official specification. It ships no commercial font files and uses no official photography, logos, or star emblem.

## 0. In one sentence

**One object lit in a black showroom; beneath it, facts set in order on white paper.** One weight, black, white, and grey. An accent colour appears only when needed, and never leads.

## 1. Brand soul (what you would recognise with the logo covered)

Sources: Polestar Journal 1 (2018, identity by Stockholm Design Lab), Unica77 as customised by Lineto for Polestar, the polestar.com product pages and configurator, and details of the cars themselves (Swedish gold calipers and seat belts, light-blade tail lamps, no chrome).

1. **One size, one weight.** In the brand's own words, typical Polestar typography has "only one size and one weight". Hierarchy comes from position, whitespace, and grey value, never from bolding.
2. **Monochrome.** Polestar white is used across large areas ("pure, bright"), Polestar black is "the ultimate signal of elegance", and a single grey scale runs between them. **There is deliberately no brand colour.**
3. **The marking principle.** Derived from statutory country-of-origin labels: Unica77 plus an em dash "—". It states facts only: "just simple facts put in order".
4. **Material colour and screen colour are separate.** Gold belongs to physical objects only (calipers, seat belts, valve caps). On screen, gold is not a UI colour.
5. **The product as an exhibit.** No marketing voice. The product "stands like a work of art": the polestar.com product page is full-bleed black, with the product picked out by a single beam of light.
6. **Performance specs.** The signature move of the product page: one row of three spec columns, each a large numeral with a small unit, separated by thin vertical rules.
7. **The light blade.** The full-width segmented tail lamp of the Polestar 3/4: a thin line glowing in the dark.

## 2. Translating to the app (no hero imagery; text and data only)

**Every screen = a "black showroom" on top + "white facts" below.** This is the phone-sized version of polestar.com's black/white zoning, and the most important lesson of the first design round (see §9).

| Polestar in the physical world | Its counterpart in the app |
|---|---|
| The product in a black showroom | A full-bleed Polestar black showroom at the top of every screen, holding only that screen's hero: headline multiplier / product specs / a question / sign-in |
| Light-blade tail lamp | The 14-day trend = a segmented light blade along the showroom's bottom edge, **bleeding off both sides and spanning the full width** (like a tail lamp running across the whole rear of the car). Brightness is normalised **logarithmically**; today's segment is the brightest and carries a soft glow. The light blade appears only on black, expresses only data, and is never decoration |
| Three-column performance specs | `×10 Growth | 31 Now | 3 Before`, with white numerals, grey labels, and vertical hairlines |
| Origin label + em dash | One marking line per screen: `App title — 25 November — Wednesday` |
| Configurator swatches | App icon = a circular swatch, always with a 0.5pt thin ring (so a white icon never disappears on a white background); the hero swatch in the showroom has its ring offset outward by 4pt (the configurator's "selected" state) |
| Configurator options | Category switcher = text + a 1pt underline |
| Swedish gold caliper | Gold appears only as **one small part on black** (≤24pt), like a gold caliper behind a black wheel; 0–1 instances per screen, and never as a bar, a border, or text |

## 3. Colour

| token | hex | Usage |
|---|---|---|
| space | #0E0E0E | Showroom background (Polestar black) |
| space-rule | #2A2A2A | Hairlines inside the showroom |
| snow | #FFFFFF | Facts-area background (Polestar white) |
| rule | #DEDEDE | Hairlines on white, 0.5pt |
| ink | #101010 | Body text on white |
| ink-2 | #6B6B6B | Secondary text on white |
| ink-3 | #A3A3A3 | Marking text on white |
| light | #F4F4F4 | Body text on black / brightest light-blade segment |
| light-2 | #8C8C8C | Secondary text on black |
| light-3 | #5A5A5A | Marking text on black |
| gold | #C9A24B | Swedish gold (approximate, unofficial); small parts on black only |

No gradients, no shadows, no frosted glass, no cards. The only "light" is the soft glow on today's segment of the light blade.

## 4. Typography

- Brand typeface: Unica77 (Lineto, commercial, **not included**).
- iOS system substitute: SF Pro Regular (with tightened tracking) + PingFang SC Regular. Polestar itself rejected Helvetica ("too ordinary"); do not use it.
- Open-source substitute: Inter / Inter Tight + Noto Sans SC.
- **Regular only, everywhere.** Three size tiers: marking 12 / body 15 / specs 34–88. Hierarchy comes from grey value and position.
- "×" is a unit, not a footnote: **always grey** (ink-3 on white / light-3 on black) and on the same baseline as the numeral. In large showroom numerals, × is 0.5 times the numeral size; in small numerals below 22pt, × is 0.8 times. Never superscript. Numeral tracking is -2 to -4.
- No added tracking on CJK text.

## 5. Shape and layout

- Corner radius 0. No cards: content sits directly on black or white, grouped by hairlines.
- Left and right margins 20; content is left-aligned.
- The showroom takes 40–60% of the screen height and holds a single hero. **The hero is anchored to the bottom of the showroom** (marking line at the top, hero at the bottom, empty black between). This is the composition of the polestar.com product hero: the car parked on the showroom floor, text at the lower left. The white facts area is packed tightly into the lower half of the screen, with no large blank areas; if the white area has little content, let the showroom grow taller rather than leaving the white area empty.
- Buttons: a white button on black (white fill, black text), a black button on white; height 56, square corners, text on the left, "→" on the right.

## 6. Components

- **Marking line**: 12pt, `A — B — C`.
- **Swatch**: circular, 30–36pt, 0.5pt thin ring; the hero swatch's ring is offset outward by 4pt.
- **Three-column specs**: numeral at 34 + a 12pt label beneath, separated by vertical hairlines.
- **Light blade**: full width, bleeding off both sides; 14 equal-width segments, height 3, gap 2; brightness = log(v)/log(max) mapped to 0.14–1; today's segment adds an 8pt white soft glow; the 12pt labels beneath each end, "14 days ago" and "Today", still align to the 20pt margins.
- **Gold caliper**: either the "→" inside a black button or a single 5pt square dot in the showroom. One or the other, never both.
- **Bottom bar**: white background, three text items, an 18×1 black line above the current item.

## 7. The four screens

- **Rankings**: showroom (marking line → empty space → `01 — Google Play` + selected swatch → ×489 (112pt) → `Daily installs 6 → 2,935` → full-width light blade → name and one-line description) → white area (category options → hairline list: index / swatch / name + one-line description / grey × + numeral).
- **Detail**: showroom (← Rankings → marking line → name + one-line description → three-column specs → light blade) → white area (why it is growing / what it is → a facts table that does not repeat figures already shown in the specs) → a black button at the bottom, separated from the content above by whitespace and a hairline.
- **Ask**: the showroom grows to fit (marking line at the top, large title + subtitle anchored to the bottom) → white area (three numbered options → a square-cornered input bar + a black send button with a gold "→"); the white area is left with no empty space.
- **Profile**: the showroom grows to fit (marking line at the top, "Sign in" + a white button anchored to the bottom) → white area (settings rows → footer marking line). Use only the copy supplied with the product; do not invent slogans. Only rows that navigate somewhere carry a "→"; purely informational rows (the version number) do not.

## 8. Don't

- Cards, rounded corners, shadows, gradient backgrounds, coloured accent bars.
- Bold type.
- Gold as a bar / border / text.
- Invented marketing copy.

## 9. Review log

### Round 1 → Round 2 (written back after reviewing the renders)
- **It looked like a "Swiss minimalist template", not like Polestar.** Black text on white + hairlines + grey cards would hold up for any minimalist app. What was missing is the most recognisable thing about polestar.com: the **full-bleed black showroom** and the black/white zoning. → Every screen became "black showroom + white facts".
- **Grey card + gold left bar = a Notion quote block.** Gold used as a UI bar feels nothing like a seat belt, and reads as cheap instead. → Back to the brand's own rule that gold belongs to physical objects only: gold appears solely as a small part on black (the caliper).
- **On white, the light blade looked like a loading progress bar.** One sample app sat at 6 for 13 straight days, so with linear normalisation only the last segment showed anything. → The light blade sits on black only, brightness is logarithmic, and today's segment carries a soft glow. That is what makes it a tail lamp.
- **×489 was too heavy**: at 96pt the "×" was as large as the numeral and read like a sale price. → × reduced to 0.45 and top-aligned.
- **A white app icon disappeared once cropped to a circle.** → A thin ring was added around the swatch (the configurator's selected state).
- **The Detail screen repeated itself**: launch date and range each appeared once in the specs and again in the facts table, and the black button covered the last row. → The facts table holds only what the specs do not; whitespace and a hairline were added above the black button.
- **The lower 35–40% of the Ask and Profile screens was empty**, and the slogan on the Profile screen was invented. → The showroom carries the weight of the upper half of the screen; only supplied copy is used.

### Round 2 → Round 3 (written back after reviewing the renders)
- **The black showroom works**: all four screens read at a glance as polestar.com's black/white zoning, and the gold "→" looks like a caliper behind a black wheel, the single most "expensive" detail in the whole set. Kept.
- **The "×" on small multipliers had become a superscript**: "ˣ48" in the list looked like a footnote or a typesetting error. → × is a unit: always grey, on the baseline, 0.8 times at small sizes, never superscript.
- **The showroom was empty above and below, with content floating in the middle**: there was 90pt of meaningless space between the marking line and the headline on Rankings, and the lower half of the white area on Ask / Profile was still 25–45% empty. → The hero is anchored to the bottom of the showroom (the product-hero composition), the showroom grows to absorb the spare height, and the white area stays compact.
- **The light blade was still a "chart", not a "tail lamp"**: confined within the 20pt margins and 4pt thick, it looked like a progress bar. → The light blade bleeds off both sides across the full width, thins to 3pt, and the glow on today's segment is enlarged.
- **A white app icon still disappeared in the white-background list.** → Every swatch now carries the thin ring, without exception.
- **The headline numeral could go larger**: 88pt looked timid in the black showroom. → 112pt.
- **"About 1.0.1 →"**: a purely informational row should not carry an arrow.

### Round 3 result (final)
- **What works**: the four screens are one system. The black showroom at the top holds a single hero, and the lower half of the screen is facts on white paper. On Rankings and Detail, the full-width light blade reads as a lit tail lamp, with the soft glow of today's segment falling on the right edge of the screen. The grey "×" finally reads as a unit: `×48` in the list and `×489` in the showroom follow the same typographic rule. Gold appears only on the "→" of the black button / send button. One weight is used throughout.
- **Ask** has the composition closest to the polestar.com hero: the top 40% is empty black, and the title rests on the showroom floor.

## 10. Still unresolved (for the next round)
- **Profile**: the showroom holds only the words "Sign in", and the 60% of empty black above them lacks the weight it has on Ask. Once signed in, the user's own data (questions asked, items saved) could become the hero in the showroom; the signed-out showroom could be shorter.
- **SF Pro still leans iOS-native**: Unica77 is tighter and squarer in its letterforms, and a system font cannot imitate it. For a shipping product, bundle the open-source Inter Tight or license Unica77.
- **Colourful app icons** remain the only stray colour in a black-and-white system. For now they are constrained only by the swatch ring; whether to desaturate them in the list should wait for testing with real users.
- **No light showroom variant was built** (a "Snow" theme, like a white Polestar 3), and neither was a light-up animation for the light blade.
