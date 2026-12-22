---
name: aesop-v2
version: 3
source: "Aesop the product itself: amber glass bottles with cream paper labels, the aesop.com product listing and product pages (specification table, collapsible Ingredients / How to use), the repeated shelving and literary quotations of its stores; not its campaign imagery"
appearance: light-lead
colors:
  paper: "#FFFEF2"      # page background, an off-white with a touch of yellow; never pure white
  stone: "#F6F5E8"      # secondary background: product plinths, input areas
  sand: "#EBE8DA"       # shaded side of the plinth, selected state
  rule: "#D6D2C4"       # hairlines
  ink: "#333333"        # body text; Aesop's black is a warm grey-black, never pure black
  ink-2: "#6F6A5F"
  ink-3: "#9A958A"
  espresso: "#252525"   # the only dark block: the primary button
  amber-deep: "#3E230E" # shadow side of the amber bottle
  amber: "#7A4B1F"      # lit side of the amber bottle; reserved for the bottle body (see §4, Bottle label), once per screen
  label: "#F3EEDC"      # the paper label on the bottle, one step darker and yellower than paper
type:
  latin-and-numerals: "Optima (ships with iOS; the same Zapf Humanist lineage Aesop uses), Regular, never bold"
  chinese: "PingFang SC, Regular/Light; CJK characters inside an Optima string fall back to it automatically"
  display: "CJK in PingFang Light 30 + numerals/Latin in Optima 32 · line spacing +6 · never bold"
  title: "Optima 19"
  body: "PingFang 14 · line spacing +6 · ink"
  meta: "PingFang 12 · ink-2"
  label: "PingFang 11 · tracking +1 · ink-3 (the small print on the paper label)"
radius: { all: 0, icon: 6 }
shadow: none
spacing: { gutter: 24, row: 18, section: 40 }
---

# Aesop · Mobile Design Specification

## 0. In one sentence
**Display every product as if it were a bottle of Aesop: cream paper, dark grey type, hairlines, a specification table, a touch of amber.**
In a data-driven app with no campaign photography, the soul of Aesop is not a particular color. It is the way an apothecary label is written: quiet small print, exact figures, information set out as a specification table, and a great deal of space left empty.

## 1. Five things that make it Aesop (recognizable with the logo covered)
1. **A paper-toned off-white background** (#FFFEF2) with warm grey-black type (#333). The screen carries almost no second color.
2. **An Optima-style humanist sans serif**: titles are never bold, sizes are restrained, tracking is normal. Numerals are set in Optima too, like the "500 mL" on a label.
3. **The specification table**: the product page's "Suited to / Skin feel / Aroma / Key ingredients", with a small-print label in the left column, body text in the right, and hairlines above and below. This is Aesop's most transferable component.
4. **The plinth**: in the product listing, each product sits on a pale stone-colored surface, centered, with generous space on all sides; the name, description, and specifications are written beneath the surface.
5. **A literary sensibility**: quotations, numbering, Roman numerals. The voice is a shop assistant's handwritten card, not a marketing slogan.

## 2. Color
- Backgrounds are always paper; secondary surfaces use stone; the dark tone is reserved for the primary button and for the full-page Ask screen (the consultation room).
- **Amber appears once per screen**: on the "today" data point (the fastest-rising cell in the ranking, or today's bar in the detail chart). It is the color of the bottle, not an accent color. Never use it for strokes, tags, or icons.
- No saturated colors, no gradients, no shadows.

## 3. Typography
- Titles, product names, and all numerals: Optima Regular. CJK text falls back to PingFang; when the two are mixed, numerals need to be 1pt larger than the CJK characters to balance.
- Body: PingFang 14, line spacing +6, ink. Explanatory small print (labels): 11pt, ink-3, tracking +1.
- Prohibited: bold, italic CJK, all-caps English paragraphs, SF Rounded.

## 4. Components
- **Masthead**: the app wordmark on the left (Optima, with a trailing period), the date and weekday on the right; a hairline beneath.
- **Categories**: plain text links. The selected item is ink with a 1pt underline; the rest are ink-3. No pills, no background fills.
- **Bottle label (signature component)**: a close-up of the amber bottle body (horizontal cylindrical shading plus a specular highlight, see §5.2, item 1), carrying a nearly full-width paper label in the label color (square corners, a 0.5pt hairline inner frame inset 4pt, padding 20, 6–7% darkening at the left and right edges). The bottle label holds only the name, purpose, multiple, and start and end figures. From top to bottom on the label: a small-print number, "No. 01" (its position in the ranking; the detail page keeps the same number) → product name in Optima 26 → purpose → hairline → the "volume line": small print "Daily installs" on the left, "6 → 2,935" in Optima on the right, like the "500 mL" at the foot of a bottle label. A 40pt icon sits in the label's top-right corner. This is the only gradient permitted anywhere in the app.
- **Formulation index (list)**: number in Optima 13 ink-3 (02, 03…) → 36pt icon → product name in Optima 17 with the purpose at 12 ink-2 → on the right, the multiple in Optima 18 ink with the small print "Daily installs 510"; row height ≥ 72, separated by hairlines.
- **Specification table**: a 72pt-wide left column of small-print labels, body text in the right column; hairlines above and below every row, including a line beneath the last row.
- **Collapsible row**: a "+" on the right, title in Optima 15, separated by hairlines (the counterpart of Aesop's Ingredients / How to use).
- **Primary button**: a full-width, square-cornered espresso block, height 52, text in paper at 15, with a "→" on the right. At most one per screen.
- **Tab bar**: three text-only items, "Rankings · Ask · Profile", with a hairline along the top; selected is ink, unselected is ink-3, no icons.

## 5. The four screens
- **Rankings**: masthead (app wordmark / "Wednesday") → small-print date plus the opening line "24 entries, gaining momentum." → category text links → bottle label (the top riser) → formulation index 02–06.
- **Detail**: back link → full-width bottle label (volume line = 3 → 31) → thin bar chart → centered quotation (the reason, attributed "Why it's rising") → specification table (What it is / Source / Listed) → primary button.
- **Ask**: the consultation room. Espresso background, paper text, rule replaced by 12% white. Content sinks to the bottom: the headline `askHeadline` (36 Light) → subtitle → suggestions i. ii. iii. → underlined input row; the empty space sits at the top.
- **Profile**: the back label. A full-width sheet of label paper (double-rule frame) on a stone background. Inside the frame: app wordmark → sign-in primary button with the phone number in small print → settings rows → the "Coverage" ingredients small print → `meFooter` at the bottom.

## 5.1 Design findings, first to second revision (amend the spec first, then the code)
1. **A two-column product grid is a fashion e-commerce template, not Aesop.** A 150pt empty plinth held only a 52pt icon, a single screen showed just 4 products, and the data shrank to small print in a corner. → Drop the grid in favor of the **formulation index**: numbers 01–06, a small icon, product name, purpose, and the multiple on the right, one entry per row, separated by hairlines, like the specification table of an Aesop product page read vertically.
2. **The one-second recognition image was missing: an amber bottle with a cream paper label.** → Add the Bottle label component in §4, at most one per screen, given only to the single most important entry (Rankings = the top riser; Detail = the current product). This is the only legitimate way for amber to appear.
3. **CJK titles in PingFang Regular were too heavy, and numerals were drawn in a mix of Optima and PingFang, with uneven weight.** → Fix the mixed-script rule: within a line, Chinese and Korean characters use PingFang Light (titles) or Regular (body), while Latin letters and numerals use Optima at 2pt larger than the CJK characters. In code, split the string into runs by character and concatenate them; do not rely on system fallback.
4. **The bars were too thick, like a stock-trading app.** → Bar width is fixed at 3pt with even spacing, and an ink baseline beneath serves as the "shelf". Today's bar is solid ink with its figure set above it; the rest are in the rule color.
5. **The lower half of Ask was empty; Profile was 60% empty and read as a generic settings page.** → Ask becomes the consultation room at night: a full-page espresso background with cream text (a translation of the dark sections of Aesop's website and the lighting of its stores), the input row following directly after the suggestion list. Profile becomes a **back label**: the whole page is a paper label with a hairline frame, with sign-in, settings rows, and the version number all set inside it, like the ingredients list on the back of a bottle.
6. The 230pt empty plinth on the detail page is removed. The icon moves into the bottle label and is no longer enlarged on its own (a 132px source image blurs when scaled up; icons ≤ 48pt).

## 5.2 Design findings, second to third revision
1. **The bottle label looked like a wooden picture frame, not a glass bottle.** The cause: the label sat dead center in the amber block with equal margins on all four sides (a frame), and the amber was matte (wood). → Rework it as a close-up of the bottle body. The label runs almost the full width (only 16pt of bottle showing on the left and right), with more amber exposed above (54pt, like the shoulder of the bottle) and less below (30pt). The body gets cylindrical shading: dark at both edges, a 2pt specular highlight of 22% white at the left quarter plus a 26pt soft glow, and a faint reflection on the right. **The paper label needs cylindrical shading of its own** (6–7% black pressed into the left and right edges); only then does it read as applied to a curved surface.
2. **Data repeated within a single screen**: the masthead and the title both stated the date; the detail page's bottle label and specification table both stated the source and ×10. → Fix the division of labor: **the bottle label holds only the name, purpose, multiple, and start and end figures**; the specification table holds only what the bottle label lacks (What it is / Source / Listed); the date appears once, in the opening small print, and the right side of the masthead carries only the weekday.
3. **Optima's quotation marks are slanted, ditto-like strokes, and they look cheap.** → Set quotations the way they appear on the walls of Aesop stores: centered, PingFang Light 16, a short 24pt rule above and below, with the small-print attribution "Why it's rising" underneath. Use no quotation-mark glyphs at all.
4. **The empty space on Ask was in the wrong place** (content pushed to the top, 400pt empty beneath, as if unfinished). → The content sinks as a whole to rest against the tab bar, all the empty space goes to the top, and the headline grows to 36.
5. **Profile: internal dividers ran through the double-rule frame; the middle was empty; the brand name appeared twice.** → All rules stay within the inner frame. A passage of "ingredients" small print is added to the middle (Coverage: the 5 categories from the source data, joined into a single 12pt run, like an ingredients list). The top carries only the app wordmark; the bottom carries only `meFooter`.

## 5.3 Refinements within the third revision (after reviewing screenshots: amend the spec first, then the code, then recapture)
1. **Optima drew the spaces between CJK and Latin text too wide** (between a numeral and the CJK character after it, between a Latin word and an adjacent CJK word, before CJK punctuation). → One addition to the mixed-script rule: **a space keeps its Optima width only when both neighbors are Latin letters or numerals; any space adjacent to a CJK character shrinks to a 0.25em thin space**; no space before an ideographic comma or full stop.
2. **The "31" above the bar chart sat over the second-to-last bar, so it was unclear which bar it referred to.** → Today's figure must be right-aligned to the right edge of today's bar.
2.1 Implementation note on the thin space: a thin space is an ordinary PingFang space set at 0.8× the font size (about 0.25em). Do not reduce the font size to 0.25×; the space then all but vanishes, and a numeral fuses with the CJK unit that follows it (the mistake made on the first recapture). Separate items in the ingredients list with " · " rather than an ideographic comma, which leaves an odd, left-leaning gap next to Optima letters.
3. **Profile: the middle of the back label still held a large empty area.** → Lay out the back label in three sections, as on a real bottle: at the top, the brand name plus one line of description (`askSub`, centered, 12pt, the equivalent of the product description on the back of a bottle); in the middle, account and settings; **at the bottom, the "Coverage" ingredients small print, resting against the footer**, so the empty space is distributed evenly between the three sections rather than pooled in one place.

## 6. Prohibited
- Rounded cards, shadows, gradients, frosted glass, colored tags, emoji, filled SF Symbols icons.
- The same piece of data appearing twice on one screen.
- Inventing business data that is not in the source data.

## 7. Still unresolved (for the next revision)
- The colors of the app icons themselves (one product's green, another's yellow) still break out of the cream world. There is no way to "age" an icon without altering the data; for now they are held in check only by the small 36pt size and a hairline stroke.
- No humanist typeface in the Aesop manner is available for Chinese: iOS ships no Songti or Fangsong serif faces, so the only option is PingFang Light paired with Optima. If bundling fonts is allowed, Source Han Serif Light is the first choice for titles.
- Only the light appearance is designed (Ask being a full-page dark screen); there is no complete design for system dark mode. The empty state after switching categories, and line wrapping in the bottle label for very long product names, are also unverified.
- The middle of the Profile back label is still sparse. A real bottle's back label carries denser ingredients small print, but the source data has no more usable content, and none is invented.
