# National Geographic v2 — Mobile Design Language (v3.1 Final)

> An independent design-language study, inspired by National Geographic. It ships no commercial font files. It does not use official photography, the logo wordmark, or the yellow-border mark itself as an icon, and it uses no characters or mascots.
> Reference implementation: a four-screen discovery app (Boards / Detail / Ask / Me) driven entirely by fixture data.
> The language was refined over three rounds of on-device review; Section 9 keeps the findings written back after each round.

## 0. Soul

**A yellow window opens onto the night, and inside it is a terrain map surveyed from data.**

Cover the logo and National Geographic is still recognizable, because three things hold at once:

1. **The yellow border is a viewfinder.** It is the yellow rectangle that has framed the magazine's cover since 1910. It is a **frame**, not a block of color, and what sits inside it is always a "picture" being looked at.
2. **Documentary authority.** Nothing cute, no gradients, nothing soft and rounded. It reads like a measured report: data has a scale, conclusions have a source, images have captions.
3. **Cartography.** The magazine's fold-out maps and infographics: contour lines, spot elevations, neatline ticks, scale bars, legends.

An app made of text and data feeds has no photographs to show, so the core translation of this language is: **draw the data as a map, put it inside the yellow frame, and treat it as the photograph.**

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Background | `#000000` | Night. The whole screen is pure black, like a black magazine spread |
| Surface | `#111111` | Input fields and pressed states only. Never a card, never a shadowed card |
| Text | `#FFFFFF` | Titles, numerals, body copy |
| Secondary | `#9B9B9B` | Captions, explanations, metadata, unselected items |
| Accent | `#FFD51C` | The yellow frame, the highest contour ring, eyebrows, the selection indicator bar, and the single primary button outside the frame. Roughly the screen value of PMS 115 C (NG publishes no official color values; this is an approximation) |

- Hairline: `#FFFFFF` at 16%. Tertiary text: `#5E5E5E`.
- **Yellow budget**: the 6pt yellow frame + 1 yellow contour ring + the eyebrow + the selection bar. Outside the frame, at most one yellow-filled primary button (the send button on Ask). Buttons inside the yellow frame are always **black text on white**.
- Never use red and green for gains and losses. Growth is carried by the numbers and by the shape of the terrain.

## 2. Typography

| Role | iOS implementation | Open-source / alternative | Notes |
|---|---|---|---|
| Labels, numerals, coordinates | `Futura-Medium` / `Futura-Bold` | Jost, League Spartan | Public sources describe NG's brand typeface Geograph (Klim, 2018) as heavily influenced by Futura; Futura is the closest relative that ships with the system |
| Latin product names | New York (`design: .serif`) Bold | Source Serif, Libre Caslon | Product names (an app's name, for example) are set in serif, echoing magazine headlines |
| CJK text | PingFang SC | Source Han Sans | iOS 26 has no Simplified Chinese serif, so all CJK text is set in sans-serif; titles Semibold, body Regular |

- Titles split at the colon: **serif product name** + sans-serif descriptor.
- All-caps Latin labels appear in only two kinds of places: specimen labels (`GOOGLE PLAY`, `NO. 01 / 06`, `WED · 11.25`, in Futura uppercase with 1.5–2 tracking) and the cover's `COVER STORY`. Eyebrows are written in the app's primary language only, never bilingually.
- Type scale: eyebrow 12 / caption 11–13 / body 16 (line spacing +6) / product name 17–26 / page title 30 / giant numerals inside the yellow frame 40–80.

## 3. Shape and Grid

- **Square corners throughout.** The yellow frame, buttons, input fields, and selection bars all have a corner radius of 0. Only app icons keep a 20% continuous corner radius: an icon is a collected "specimen" and is not part of the interface.
- Horizontal margins are 20pt. Sections are separated by full-width hairlines, never by card backgrounds.
- The yellow frame has a 6pt stroke, and the image runs right up to its inner edge (the map is full-bleed, with no white margin).

## 4. Signature Components

### 4.1 Yellow Window
- **Exactly one per screen**, framing the screen's single subject: the cover story, the detail terrain, the question headline, or the membership card.
- Inside the frame is a picture (the terrain map), with text set **directly on the picture** and backed by a 6–10pt soft black glow for legibility. This is the structure of a magazine cover: picture + masthead + headline.

### 4.2 Data Topography (the signature of this language)
- Each day in `series` is a hill: horizontal position = date, height = `log10(value+1)`, and width grows with height. Vertical position follows a deterministic sine wobble, so the ridgeline rises and falls naturally. The hills are summed into a height field, and marching squares traces 12 contour lines from it.
- Index contours (every 4th line): 1pt white at 85%. Intermediate contours: 0.5pt white at 42%. **The highest ring: 1.4pt yellow.**
- **Lines must be continuous and smooth.** Lines broken into short spurs are wrong; this is an acceptance criterion.
- **Spot elevations**: a solid white ▲ at the summit with only the number beside it (Futura Bold 12), set on a pure-black knockout block.
- **Neatline ticks**: 5pt ticks along the inner edge of all four sides. The ticks on the top and bottom edges correspond one-to-one with dates.
- When several entries are overlaid (Ask), drop to 45% brightness and omit spot elevations. When signed out (Me), draw every line dashed.

### 4.3 Caption
- The first sentence states the data in white Semibold (`Daily installs 3 → 31.`), followed by the explanation in gray. This is how a magazine writes a photo caption.

### 4.4 Legend
- One row beneath the map: line sample + meaning, a yellow ring for "highest point", and ▲ for "elevation".
- **The legend lists only what is actually on the map.** If there are no spot elevations, omit the ▲. If the map is dashed, show only the dashed sample.

### 4.5 Cross-section
- A 44pt cross-section beneath the map on the detail page: a log-scale line with a 3pt horizontal hatch fill. Below it, the start and end dates sit at left and right, with a four-segment black-and-white scale bar reading `14 days` in the middle.
- The scale bar represents only the real number of days in the series. No other number may stand in as a scale.

### 4.6 Field Index Row
- `02` Futura index number → 40pt icon specimen → serif product name + gray descriptor (1 line each) → on the right, a Futura Bold multiplier + a 46×12 log mini cross-section.
- Rows are separated by hairlines and carry no source (the source appears once only, on the cover and in the detail page).

### 4.7 Route
- Suggestions on Ask form a vertical route: square-cornered hollow squares are the camps, strung together by a 1pt vertical line in white at 50%. The first stop is stroked in yellow. Each stop is ≥ 64pt tall.

## 5. Screens

- **boards**: masthead (`WED · 11.25` + "24 entries today" / the app title at 30pt) → tabs (a 2pt yellow bar under the selected item) → **cover yellow frame** (236pt): the terrain map of the day's highest-multiplier entry, with the cover-story eyebrow and `COVER STORY` at top left, and an 80pt `×489` with `Daily installs 6 → 2,935` set over the image at bottom left → date coordinates beneath the frame, `11-12 ← 14 days → 11-25` → serif product name + descriptor + a gray "why" line → "In this issue" index, sorted by multiplier.
- **detail** (`feed[0]`): back + `NO. 01 / 06` → specimen label (icon + product name + source · release date) → a 22pt single-line headline → **yellow-frame terrain** (250pt, `×10` at top left, ▲31 at the summit) → caption → legend → cross-section → "Why it's taking off" and "What it is" → record table.
- **ask**: eyebrow + `3,000+ records` → **yellow frame** (350pt): a 34pt three-line headline set over a faint terrain built from 6 overlaid entries, with a subtitle at the bottom → legend → a three-stop "Where to start" route → a square-cornered input field + a yellow square send button.
- **me**: "Me" title → **yellow-frame membership card** (340pt): dashed terrain = "unsurveyed territory", the headline "Your map is still blank", and a black-on-white "Sign in" button → legend (dashed · unsurveyed) → numbered "Contents" rows → colophon (a 24×3 yellow bar + the app name and publisher credit).

## 6. Don'ts

- No gradients, frosted glass, soft-shadow cards, pill buttons, or rounded cards.
- No photographs, animal silhouettes, or official wordmarks. Never use a hollow yellow rectangle as a logo icon.
- Never two yellow frames on one screen. Yellow is never a large-area background fill.
- Never invent a meaning for data (for example, `dayCount` is "entries today", not a number of days and not an issue number).
- A headline may not wrap so that its last line is an orphan of ≤ 3 characters.

## 7. Acceptance Checklist (review each item against screenshots)

1. Contour lines are continuous and smooth, with no short spurs.
2. Each screen has exactly one yellow frame, and yellow covers ≤ 6% of the screen by eye.
3. Any given number is the hero only once per screen.
4. The legend and the map correspond one-to-one.
5. Bottom whitespace is ≤ 80pt, and all text sits within the 20pt margins.
6. With the app title covered, the National Geographic character is still recognizable at a glance.

## 8. Shorthand

Night · one 6pt yellow window · contour terrain surveyed from data inside it · white ▲ spot elevations · Futura labels · serif product names · magazine captions · legend · square corners throughout.

## 9. Evolution Log (findings written back after each round)

- **v1 → v2** (first-round review): the linear line chart inside the yellow frame was 80% empty grid and looked like a spreadsheet → replaced with Data Topography. Removed the hollow yellow rectangle from the masthead (a straight copy of the logo). Made eyebrows single-language. Each number is stated only once. Faint terrain and dashed terrain now fill the empty space on Ask and Me. Corrected the misreading behind `VOL. 24`.
- **v2 → v3** (second-round review): contour lines broke into short spurs → set the contour acceptance standard. Removed the duplicate ▲ from elevation labels and added the knockout backing. Dropped the headline to 22pt to hold one line. Introduced the Legend component. The scale bar now represents real days only. Set the vertical rhythm (the yellow frame takes 30–40% of the first screen; bottom whitespace ≤ 80pt).
- **v3 → v3.1** (third-round review): the legends on Ask and Me listed a ▲ that was not on the map → set the rule "the legend lists only what is on the map". Raised the Me membership card to 340pt and made the contents rows taller, closing up the bottom whitespace.
