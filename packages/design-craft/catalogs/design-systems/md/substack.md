# Substack · A Warm Orange Bookmark and Serif Reading for Independent Columns

> An independent design-language study, inspired by Substack. Not affiliated with Substack Inc. It does not use Substack's logo, trademark glyphs, commercial typefaces, or official photography. "Substack" is a trademark of its owner.
> Version: v3.1 (adds the "Known Open Issues" section; the body rules are unchanged from v3)

## 0. Soul: In One Sentence

**A letter from an independent column that arrives on time every day**: white paper, warm-black serif type, and a single warm orange bookmark. Cover the logo and you can still recognize Substack, because of the following:

1. **Author first, platform second**: every screen feels like the territory of one particular publication — a square publication mark, the publication name, a one-line description, and Subscribe. The platform itself barely speaks.
2. **Serif writes the content, sans-serif runs the controls**: headlines and body text are serif (in the spirit of Spectral); buttons, tabs, navigation, and metadata are system sans-serif. The two voices never mix.
3. **One warm orange, #FF6719**: it appears only on the publication mark, the bookmark, the Subscribe / primary action button, and the "today" point in data. Orange is an invitation, not decoration.
4. **White paper + warm grays**: the paper is white, but every gray leans warm (like gray seen through cream paper), and the ink is warm black, not pure black.
5. **The list is a table of contents**: post rows have no card outline — text on the left, a small square image on the right, one hairline. It reads like an email inbox, or a newspaper index.
6. **The subscribe field**: one input and one orange button side by side — Substack's most recognizable component.
7. **Cover → title → subtitle → byline → like · comment · restack**: every Substack post in the feed follows this order. When there is no photograph, the cover becomes a **type cover**: a large ink-colored serif number on a warm gray ground, plus one ink trend line ending in a single orange dot, like a header image the columnist made themselves. This is the moment worth screenshotting.
8. **The orange quota**: at most 3 orange elements per screen — the publication mark, the bookmark or one primary action, and the "today" point in data. A home screen with 6 orange elements (subscribe button, bookmark, eyebrow, big number, chart fill, underline) immediately reads as a promotion page, not a column.
9. **Notes-style letters**: Substack's Notes / Chat are short posts where the author speaks to you directly — avatar + publication name + a short serif paragraph. Use this form to carry subtitle-type copy (such as `askSub`). It feels more like Substack than a line of gray text, and it fills empty space.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Paper `bg` | `#FFFFFF` | Page background |
| Surface `surface` | `#F7F5F1` | Warm gray surface: inputs, subscribe field ground, quote blocks, data chart ground |
| Ink `ink` | `#1C1B19` | Headlines; body text uses `#36342F` (softer) |
| Secondary | `#6E6963` | Deks, bylines, metadata (≈5.5:1 on white) |
| Line | `#E8E5DF` | Hairlines, 0.5–1px |
| Accent `accent` | `#FF6719` | Publication mark, bookmark, primary action button, the "today" point in data. **Never for small text on white** (3:1 contrast); **≤3 per screen**. The selected section-tab underline uses ink instead |
| Orange text `accentInk` | `#C2470E` | Small text that must be orange (eyebrows, inline links), ≈5:1 on white |

Light mode only. No gradients, no shadows (overlays excepted), no large areas of frosted glass.

## 2. Typography

- **Content serif**: Latin and numerals use **Spectral** (OFL open source, the same family character as Substack's default body typeface); Chinese falls to **Noto Serif SC / Source Han Serif** (OFL); Korean falls to Noto Serif KR. The three form a cascade, so a single font name handles mixed-script text. iOS system alternatives: New York / Iowan Old Style, falling back to PingFang where no CJK serif is available.
- **Control sans-serif**: SF Pro + PingFang SC (system).
- Sizes (pt): publication name 26 Bold · lead headline 28 Bold · post title 19 SemiBold · body 18 Regular / line height 1.6 · dek 17 Regular in secondary color · controls 15 Semibold · metadata 13 · eyebrow 12 Semibold, tracking +0.6.
- Large numbers (multipliers) use Spectral with lining figures. The big cover number is ink, not orange (orange belongs only to the "today" point on the line).
- **Metadata rows follow Substack's convention**: sans-serif 12 Medium, all-caps Latin, tracking 0.8, e.g. `02 · GOOGLE PLAY`. This replaces an orange eyebrow.
- Noto Serif SC ships with its own Latin. Use Spectral only for standalone text that is purely numeric or purely Latin, never mixed inline with CJK (a Latin primary font in the cascade distorts CJK line height).

## 3. Signature Components

1. **Publication mark (Pub mark)**: a square with corner radius 8, `#FF6719` fill, and a single white serif initial. It anchors "whose publication is this" on every page.
2. **Bookmark (Ribbon)**: one warm orange vertical bookmark (a rectangle with a V-shaped notch at the bottom), **clipped to the top edge of the type cover**, carrying the rank "1" — as if the reader had actually slipped a bookmark into this issue. It appears exactly once in the entire app; everywhere else, "save" uses an outline bookmark icon.
3. **Post row**: metadata row (`02 · GOOGLE PLAY`) → serif title, ≤3 lines → serif dek, 2 lines (secondary color) → data row (×11 · 637 → 7,091 · release date) with an outline bookmark icon at the right end; a 64pt square image with corner radius 6 on the right. Hairline between rows, 20pt above and below. **The dek is mandatory**: a row without a dek is a data table, not a column's table of contents.
3b. **Type cover**: **2:1** (16:9 consumes the whole first screen on a phone and pushes the second item under the tab bar; 2:1 keeps the second item's title and dek visible above the fold), warm gray surface `#F7F5F1`, corner radius 6. Bottom left: a large Spectral multiplier in ink plus one sans-serif line such as "Daily installs 3 → 31". Right half: a 2pt ink trend line with an orange end point. No chart axes — it is a header image, not a dashboard.
4. **Subscribe field**: warm gray input + solid orange button, 8pt corner radius, height 48.
5. **Engagement bar**: heart · comment · restack (double arrow) · share, as outline icons. **Place it below the byline, held between two hairlines** (its position on a Substack post page). Do not make it a floating pill — a floating bar covers captions and looks like a generic app. The home lead story also gets a small version (icons only, no invented counts).
5b. **Subscribed button**: on the right of the masthead, use an outlined gray "Subscribed" rather than an orange "Subscribe" — the user is already inside their own app, so the orange subscribe button is reserved for the sign-in field on the profile page.
6. **Section tabs**: sans-serif 15; selected state is ink with a 2pt **ink** underline, the rest in secondary color. (The underline yields its orange to the bookmark to stay within the quota.)
7. **Pull quote**: serif 21, with a 3pt orange vertical rule on the left.

## 4. Layout

- Margins 20; reading column max width 600.
- Rhythm in multiples of 4: 8 / 12 / 16 / 20 / 24 / 32.
- Corner radii: buttons / inputs 8, square images 6, publication mark 8. Pills are for badges only.

## 5. Pages

- **boards**: masthead (publication mark + publication name + date · today's item count + outlined "Subscribed") → section tabs → lead story (2:1 type cover + bookmark "1" → metadata row → 24pt title → dek → small engagement bar) → post row list. The lead story's metadata **omits "01"** (the bookmark already says it) and **drops the byline row** (it duplicates the source in the metadata).
- **detail**: slim top navigation (back, publication name, more) → metadata row → title → subtitle (the what) → byline row → **engagement bar held between hairlines** → a "Why now" section + pull quote with orange rule (the why) → Figure 1 (warm gray ground, from → to and the multiplier) + caption.
- **ask**: title on top; **`askSub` becomes a Notes-style letter** (publication mark + "publication name · Author" + a short serif paragraph, hairlines above and below), filling what would otherwise be a 250pt void between the title and the suggestions; **the three suggestions sink down to sit close to the input** (avoiding a large empty middle); the input matches **the subscribe field** (8pt outlined field + an orange square button with an arrow on the right), not a circular send button — a circular button is the generic chat template.
- **me**: shaped like a publication's subscribe page. A warm gray surface holds the upper half and **extends all the way into the status bar** (a white gap at the top reads as misalignment); it contains the publication mark, publication name, description, and a subscribe field ("phone number + verification code / Sign in"). The white-paper lower half is a hairline list (each row led by an outline icon, to give the lower half some weight) and a footer; before the footer, place a small ink outline bookmark as a sign-off.
- **detail** (addendum): do not place "Subscribed" on the right of the byline row (it duplicates the top bar and looks like a button that cannot be tapped).

## 6. Don'ts

- No stacked card shadows; no large orange fills; no emoji; no invented data (use fixture data only); no official logo (the combined bookmark + three-lines mark).

## 7. Font Implementation (Tested)

- The iOS 26 simulator ships no CJK serif at all (only Latin serifs such as New York / Charter / Iowan / Georgia), so a CJK serif must be bundled with the app: Noto Serif SC (OFL), subset to the glyphs each page actually uses, comes to about 1.4MB for 5 weights. Korean titles rely on a Noto Serif KR subset in the cascade; otherwise they fall back to a sans-serif.
- `UIFontDescriptor(name: "NotoSerifSC-Bold").addingAttributes([.cascadeList: [NotoSerifKR-Bold]])` — a single font object handles mixed Chinese, Korean, and Latin text.
- Spectral is used only for standalone numerals (the cover's ×10, 3 → 31, suggestion numbering) and the "1" inside the bookmark.

## 8. Known Open Issues (Start Here Next Round)

1. **Two publication marks on the ask page**: the top-bar publication mark and the letter's avatar share the screen, putting orange exactly at the limit of 3. Next round, change the top bar to a plain text title, "Ask".
2. **The bookmark icon in post rows** follows the right end of the text column instead of aligning with the right edge of the square image; the data row should span the full row width.
3. **CJK line breaking**: in the narrow column, deks break in the middle of a word. Either add `.truncationMode(.tail)` alongside `lineLimit(2)` on the dek, or shrink the square image to 56pt to gain width.
4. **The lower half of the me page** still feels empty; there is no real subscription or saved-item data to show, and empty space is better than invented data.
5. The subscribe field is not visible on the first screen of the detail page; it belongs at the end of the post and should not be forced above the fold.
