# TASCHEN-Inspired Mobile Design Specification v3 (Final)

> An independent design-language study, **inspired by TASCHEN**. It uses none of TASCHEN's logos, commercial font files, official photography, or copyrighted characters. It borrows only the publishing temperament: edit every item as if it were a book.

## 0. Soul (in one sentence)

**Bind every piece of data into a pop-colored art book: a flat, retro color block for the cover, oversized heavy type for the title, and colophon-style small print to state the source.**

What stays recognizable with the logo covered is not a particular red. It is these things appearing together:
1. **A catalogue sensibility**: every item is a "volume" with a number (No. 01), a format label (XL / XXL), and a title written as "Name. Subtitle". TASCHEN's own site still uses the "Artist. Title" period format.
2. **Cover-scale type**: titles and numerals are large enough to nearly fill the type area — heavy, all caps, compressed. Body text is small and quiet, with no intermediate sizes in between.
3. **Flat retro color**: tomato red, sunflower yellow, ultramarine, pink, deep green. Like a row of Basic Art and Bibliotheca Universalis spines, each volume gets one color, and every block is completely flat: no gradients, no shadows.
4. **White paper margins**: outside the color blocks is warm white paper. Layout relies on grid and whitespace, not card shadows.
5. **A touch of humor**: TASCHEN's voice is "Books for Optimists". Round price stickers, tilted labels, and excessively large numerals are the joke inside the seriousness.

## 1. Color

| Role | Name | Hex | Usage |
|---|---|---|---|
| Background | Art Book Paper | `#F3EEE4` | Global background; warm white, not pure white |
| Surface | Coated White | `#FFFFFF` | Inner pages, input fields, table backgrounds |
| Text | Printing Black | `#151413` | All primary text, heavy rules, black covers |
| Secondary | Gray Card | `#6A645B` | Colophon small print, captions (≥5:1 on paper) |
| Accent | Tomato Red | `#E5361F` | Primary brand color: the day's lead cover, selected state, price sticker |

**Spine colors (one color per volume, rotated in list order)**: Tomato Red `#E5361F`, Sunflower Yellow `#F5BF1A`, Ultramarine `#2443B0`, Candy Pink `#F290B5`, Deep Green `#17855A`, Printing Black `#151413`.
- On dark grounds (red, ultramarine, deep green, black), set text in paper white `#F3EEE4`. On light grounds (yellow, pink), set text in Printing Black.
- No more than 4 spine colors on a single screen. Accent red is reserved for "the single most important volume" and the selected state.

## 2. Typography

- **Titles / numerals**: system SF Pro with `weight .black` + `width .compressed` (Latin and numerals); CJK falls back to PingFang SC Heavy/Semibold. Open-source alternatives: Archivo Black / Archivo Narrow, Anton, Oswald; for CJK, Source Han Sans Heavy.
- **Body**: SF Pro / PingFang SC Regular 15pt, line height 1.45.
- **Colophon small print**: 11–12pt, `.semibold`, Latin uppercase + tracking +1.2, like the publishing details on the back of a book.
- Use only the two ends of the scale: **giant** (56–120pt, for titles and multipliers) and **small** (11–17pt). "Medium headings" at 22–34pt are prohibited; they flatten the page.

## 3. Layout and Materials

- Page margin 20pt. Color blocks may **bleed** to the screen edge — a cover is meant to be full-bleed.
- Corner radius 0. Color blocks, buttons, and input fields are all square-cornered; the only circle is the **price sticker**.
- No shadows, no frosted glass, no gradients. Hierarchy comes from color and a 2pt black rule (the fore-edge line).
- Separate with a 1pt black rule or a 2pt heavy rule, never a light gray hairline.

## 4. Signature Components

1. **Masthead**: a black banner at the top with the app title in white, and the issue number in small print on the right. Drop any newspaper-style tagline and write only "Issue 24" — this is a publishing house, not a daily paper. It is not TASCHEN's wordmark; it borrows the positional sense of "the publisher's name printed at the head of the spine".
2. **Cover**: the volume with the day's highest multiplier, as a full-bleed color block. Number (No.) at top left, a giant multiplier in the middle, and at the bottom the uppercase "Name." title with a subtitle. At top right, a **round price sticker** states the format (XXL).
3. **Spine**: the remaining items are stacked horizontally as a pile of spines, one color each, full width, with the title on the left and the multiplier on the right, like the sides of art books lying flat.
   - **Spine thickness = format**: an XL spine is thicker than a Standard one (about 104pt versus 72pt), so the larger volume is obvious at a glance. Equal-height color bars are merely a "colored list", not a stack of books.
   - **Spine foot mark**: at the far right of each spine sits a small Printing Black square with the format (XL / Standard) in small paper-white type, like a publisher's imprint at the foot of a spine. This is the dividing line between a stack of books and a row of buttons.
4. **Tipped-in plate**: the app icon never sits directly on the color block. It is treated like a small picture tipped onto a cloth-bound hardcover: a 4pt paper-white border, plus one line of colophon small print beneath the image. The icon becomes a mounted exhibit, not a UI avatar.
5. **Ex Libris**: sign-in on the profile page takes the form of a bookplate — a square-cornered frame, EX LIBRIS in small print, a blank line waiting to be filled, and "Sign in" at the center of the plate. It translates the concept of an account into the language of books.
6. **Format label**: formats are assigned by growth multiplier — `×100` and above is **XXL**, `×10` and above is **XL**, everything else is **Standard**. Big growth means a big book.
7. **Colophon**: at the bottom of the detail page, a two-column small-print table lists Source / Listed / Metric / Range, like the colophon at the back of a book.

## 4.5 Lessons from the First Blind Review, Now Written into the Spec

- **The black masthead must not push into the status bar**: in light appearance the status bar text is black, and a black masthead swallows the clock (observed on the ask and me pages). The masthead always starts below the safe area; the status bar region stays paper-colored.
- **No dead white in the vertical axis**: in the first round, the ask and me pages each left about 1/4 of the screen empty in the middle, like an unfinished layout. Rule: when a page is short on content, **enlarge the title until it fills the space**, or hand the lower half of the screen to a block of color. Never let paper white break the page in the middle.
- **The tab bar sits flush with the bottom**: no extra 30pt of padding beneath the tab labels; rely on the safe area alone. A 2pt black rule along the top of the tab bar is enough.
- **A price sticker should look like a price sticker**: a yellow circle with a lone "XXL" reads as a cartoon badge. Price sticker = two lines: a small caption above (Format / Daily Installs), a large value below; diameter 72–88pt, applied at a −12° tilt.
- **The cover needs a "series line"**: the bottom of a TASCHEN cover always carries a line of series information. Use a 2pt rule plus one line of small print at the bottom of the cover (metric start → end · listing date). Verified to look good; keep it.

## 4.6 Lessons from the Second Blind Review, Now Written into the Spec

- **Books need gaps between them**: when the spine foot marks are identical black blocks, vertically adjacent ones fuse into a single column, and the stack of books becomes "a list with a sidebar". Rule: leave a **3pt paper-colored gap (the fore-edge gap)** between spines, with the foot-mark blocks breaking along with the spines. The gap is the minimum cost of making color blocks read as individual books.
- **Bar charts must stand on the ground**: bars for very small values are only 2pt tall and read as a dashed line without a baseline. Rule: a 1.5pt Printing Black baseline under the bars, with the bars standing on it.
- **The right side of the big-number row must not be empty**: whitespace to the right of "3 → 31" looks like an unfinished layout. Rule: stack the metric name and date vertically on the right, bottom-aligned to the numeral baseline, as the numeral's "caption".
- **Fill empty space with "cover-scale numerals" or a "back-cover block", not with more content**:
  - ask: the "3000" in the subtitle is itself the thickness of a catalogue. Pull it out as a giant numeral, "3000+", and set the full subtitle beneath it as a caption.
  - me: promote the footer to a **back-cover block**: a solid block of Tomato Red containing the app title in large type, ending with a period, plus publishing details in small print, sitting flush against the tab bar. A book always ends with its back cover.
- **Do not repeat the price sticker**: at most one round price sticker per screen. The "Enter" sticker on the me page stays; none are added elsewhere.

## 4.7 Final Review (What Holds, What Is Still Owed)

Established, and kept as rules:
- The 3pt fore-edge gap instantly turns color bars into "a stack of books"; once the foot-mark blocks break apart, every volume has its own spine foot.
- "Name." + giant multiplier + round price sticker + PLATE tip-in are the four most recognizable pieces of this language. The cover goes only to the volume with the day's highest multiplier.
- Cover-scale numerals (×489, 31, 3000+) are the only decoration; no illustration is needed.
- The back-cover block as a closing, the FIG. 1 caption, the table-of-contents dot leaders, the Ex Libris — all of these are "structural words of the book", translating app concepts into publishing concepts. That is the TASCHEN flavor, not the red, yellow, and blue themselves.

Known debts (to fix in the next version):
- The back-cover block on the me page repeats the version number 1.0.1 (already stated under "About" in the table of contents). The back cover should carry only the issue number and printing date.
- The subtitle caption on the ask page is squeezed into a narrow 4-line column; it sits more comfortably at a width ≥ 120pt. "3000+" is a numeral lifted from the subtitle, so it must be updated whenever the copy changes.
- Spine text on Candy Pink is set in black, and the 12pt subtitle runs small; 13pt is recommended for sustained reading.
- Only the light appearance is defined. Dark mode should be a "black cloth-bound hardcover": background `#151413`, spine colors desaturated by 10%, paper-white text.

## 5. Skeletons of the Four Pages

- **boards (rankings)**: masthead → date and issue number → text segmented control (4pt red bar under the selected item) → cover (the lead volume) → spine stack (the remaining 5 volumes).
- **detail**: full-bleed color cover (number, tipped-in icon, price sticker, giant title) → large start → end numerals → growth bars (flat square bars, the last one in the accent color, labeled "Last N days / Today" at the two ends beneath the bars, no coordinate grid) → two passages of editorial body text, "Why" and "What" → colophon.
- **ask**: the whole page is one **Sunflower Yellow cover**. The question headline runs in black across the full width (≈52pt), with the subtitle in small print. Between the headline and the suggestions sits a giant red "3000+" with the subtitle as its caption, eliminating the dead white in the middle. The three suggestions become three spines (red / ultramarine / black), each labeled Vol. 1–3, with fore-edge gaps between them. A square-cornered input bar is pinned to the lower edge of the yellow cover.
- **me (profile)**: title page + Ex Libris + table of contents. A small masthead at the top, the page title in large type, and sign-in rendered as a bookplate. The remaining items become table-of-contents rows (number · title · dot leader · a value on the right, set like a page number). Publisher-style colophon small print closes the list, and a Tomato Red back-cover block ends the page at the bottom.

## 6. Off-Limits

- No "app template" look of rounded cards with shadows.
- No gradients, neon, or glass. Do not fill the interface with SF Symbols (at most a few minimal ones in the tab bar).
- Do not appropriate TASCHEN's wordmark, book cover images, or artists' works.
