# Vitra v2 · The Vitrine

> An independent design-language study inspired by Vitra (the Swiss furniture company and its design museum, campus, and product catalogues). It contains no trademarks, official photography, or commercial font files; typefaces are referenced by family name only, with open-source or system alternatives.
> Version: v3

## 0. The Soul, in One Sentence

**The brand itself is only black and white. All colour belongs to the objects.** Vitra takes its name from the vitrine, the display case: it treats a chair as an exhibit, set against a white wall on a pale grey plinth, with a small museum label beside it.
Translated to an app: every featured item is an **exhibit**. Its icon is the only "real thing" on screen, standing on a pale grey stage, and it is assigned one furniture material colour, like the shell colour of a chair.
The interface skeleton (type, rules, buttons) is always black, white, and warm grey.

Three things you would recognise with the logo covered:
1. A pale grey stage, an object, and a grounding shadow (the Vitrine).
2. A small, all-lowercase Latin museum label, ending in a full stop.
3. Data drawn as thin steel wire and coloured wooden balls (after the balls and rods of the Hang-It-All coat rack and the Ball Clock).

## 1. Colour

Skeleton (the only colours allowed on text, rules, and buttons):

| token | hex | usage |
|---|---|---|
| paper | `#FBFAF7` | Page background; the white wall (slightly warm, not pure white) |
| stage | `#EDEBE6` | The stage; pale warm grey |
| stageDeep | `#E2DFD8` | Stage floor / grounding-shadow zone |
| hairline | `#D8D5CE` | Hairline rules |
| ink | `#1C1B19` | Text, primary button, steel wire |
| graphite | `#5D5B56` | Secondary text |
| mute | `#9A978F` | Annotations |

Object colours (the Material Library; solid fills for "objects" only, never a text colour, never a gradient):

| token | hex | association |
|---|---|---|
| japaneseRed | `#C3392B` | The Japanese red of a steel-and-wood chair |
| mustard | `#D5A02A` | The mustard yellow of a fibreglass shell chair |
| seaBlue | `#2E5A78` | Sea blue |
| sage | `#93AE98` | Sage green |
| rose | `#E3B3A6` | Pale rose |
| oak | `#C49A6C` | Natural oak |

Rules:
- Each feed item is assigned an object colour in sequence (0 red, 1 mustard, 2 sea blue, 3 sage, 4 rose, 5 oak). This mapping never changes anywhere in the app; it is the exhibit's "shell colour".
- **Object colour may only take the form of a ball**: the latest ball in a ball-and-rod chart, and the small ball in front of a label. No coloured plinths, no colour bars, no squares. A red plinth reads as a cheap banner, and coloured squares read as category tags in a to-do app.
- **Anything that is not an object has no colour.** Suggestions on the ask screen, the me screen, and navigation are black, white, and grey only. Once object colours are handed to non-objects, colour loses its meaning.
- The brand full stop (see §3) uses japaneseRed, and it appears exactly once per screen. Selected states in navigation and segmented controls always use ink, never red. With five reds on one screen, the full stop stops being a full stop.

## 2. Typography

- Latin and numerals: system SF Pro. The alternative direction is a neutral grotesque, with Inter or Work Sans as open-source options. The brand's archetype is a custom grotesque, which is not included.
- Chinese: PingFang SC (open-source alternatives: Noto Sans SC / Source Han Sans).
- **Latin text is always displayed in lowercase** (`google play`, `app`, `github`), following Vitra's convention for titles and navigation. Uppercase in the underlying data is left untouched; apply `.lowercased()` at the display layer only.
- Hierarchy:
  - Display numerals: 44–64, Medium, tabular figures, tracking -1.5%
  - Page title: 28, Semibold, Chinese
  - Exhibit name: 17 Semibold
  - Body: 15 Regular, line spacing +6
  - Label: 11–12 Regular, mute/graphite, lowercase Latin
- No Heavy or Black weights. No Thin.

## 3. Signature Components

1. **Vitrine stage**: a rectangle in stage with corner radius 4 and a **seamless backdrop (cyclorama)**. Wall meets floor through an extremely gentle vertical transition from stage to stageDeep, with no hard horizon line; two flat bands read as a two-tone box. This is the only gradient permitted in the entire system.
   The object (an app icon, corner radius 22%) sits in the lower third of the stage, with an elliptical grounding shadow beneath it (ink 20%, blur 5).
   Every icon gets a 0.5pt ink 8% stroke, because a white-background app icon loses its outline on the pale grey stage.
   **Small object, generous space**: icon source art is only 132px, so anything above 72pt turns soft (120pt is visibly blurry). Museum photography is, in any case, a small object against a large empty wall. Icon sizes: large stage 72, grid 52, inline 40.
2. **Label**: below the stage, three left-aligned lines: `no. 01` / exhibit name / `google play · listed july 2026`. No frame.
3. **Brand full stop**: the page title ends with a solid japaneseRed dot (diameter = font size × 0.22) in place of the sentence's closing punctuation. Once per screen only.
4. **Hang-It-All ball-and-rod chart**: a time series drawn as evenly spaced vertical rods (1pt ink), each topped with a wooden ball (diameter 7–10). The latest ball is enlarged and takes the object colour; all other balls are ink. No line charts, no area fills.
5. **Object ball**: a solid circle in the object colour (8pt), placed before the label's `no. 0x` to identify the exhibit's shell colour. It matches the latest ball in the ball-and-rod chart, so the two echo each other.
6. **Black square-cornered button**: ink fill, corner radius 2, white lowercase text, height 48. One per screen.
7. **Text segments**: segmented controls are pure text. The selected segment is ink semibold with a short 1.5pt ink rule beneath it; unselected segments are mute. No pills, no background fills.
8. **Tab bar**: solid paper background with a hairline along the top and three text-only tabs. The selected tab is ink semibold with a small ink dot above it.
9. **Ticket**: sign-in is styled as a museum admission ticket. It has a stage background, with semicircular notches top and bottom at the tear line and a dashed rule between them. The left stub carries a small "admission" caption, the sign-in heading, phone number, and verification code; the right stub is a black square key with →. Used for sign-in only. The small caption on the left stub must not repeat the brand name already shown in the footer.
10. **Bottom action bar**: a primary button pinned to the bottom must sit on a solid paper background with a hairline along the top. Body content must never show through; over a translucent bar, the text fights with the button.
11. **Colour variants**: the row of small "available colours" balls beneath a product in a furniture catalogue. Here it serves as the **exhibit index**: 6 object-colour balls in a horizontal row (8pt, spacing 8), with a 1pt ink ring (diameter 14) around the current exhibit's ball. It sits centred at the bottom of the large stage and doubles as the page indicator. It also appears as the brand sign-off in the footer of the me screen (all 6 colours, no ring). These are its only two uses in the app.
12. **Empty Vitrine input**: the input on the ask screen is not a thin bar but an **empty stage** (stage seamless backdrop, height ~168). The placeholder "ask something…" (20 Regular mute) sits at top left, and a black square key with ↑ at bottom right. The question is the exhibit waiting to be placed. It sits before the suggestion list, directly after the subtitle, which eliminates the 400pt dead band that otherwise opens between the list and a bottom-pinned input bar.

## 4. Layout

- 8pt grid, 24 horizontal margins.
- Generous whitespace. Sections are separated by hairlines, not card shadows.
- The icon is the only imagery. No illustrations, no emoji, no decorative SF Symbols (functional arrows are fine).
- Corner radii are minimal (2–4). Only objects (icons and balls) are round, as in furniture and architecture: the building is rectilinear, the object organic.
- **Recognition floor**: every screen must show at least three Vitra-specific signals (stage / label number / red full stop / ball-and-rod chart / colour variants / ticket / all-lowercase Latin). An ask screen with only a red full stop degrades at once into a generic minimalist template.
- What works (validated and retained): the ball-and-rod chart, titles with the red full stop, all-lowercase Latin segments, the two-column exhibit grid, the black square-cornered button, and the `no. 01` label.

## 5. The Four Screens

- **boards**: a small wordmark with the app title at the top. The large title is the **date**, "november 25", followed by the red full stop; do not use a slogan such as "today's picks", which duplicates the wordmark. Below it, one line: "wednesday · 24 items", then the text segments. The first item gets the large stage (stage height ~184: label number at top left, multiplier at top right, colour variants at the bottom; label and ball-and-rod chart below). The remaining items form a **two-column exhibit grid**, the essence of a Vitra product catalogue: grey plinth, object, small label.
- **detail**: a full-width stage (height ~210, a 72pt object against an empty wall; the first screenful must reveal the body text of "why it's taking off"), then the label, a data block (from → to, the multiplier in display numerals, a full-width ball-and-rod chart), two body sections ("why it's taking off" and "what it is"), a spec table (source / listed / metrics), and a solid bottom action bar.
- **ask**: a three-line large title with the red full stop; a subtitle; the Empty Vitrine input; three suggestions as numbered catalogue rows (small `01` · title · description · →), with **no colour**.
- **me**: title, ticket (sign-in), row list, and sign-off (6-colour ball row, brand name, version). The sign-off sits directly above the tab bar.

## 6. Don'ts

Object-colour blocks or plinths · red as a navigation indicator · icons larger than 72pt · a hard horizon line on the stage · a translucent bottom button bar · dashed avatar placeholders · gradients (the stage's seamless backdrop excepted) · frosted glass · large drop shadows · pill tag clouds · emoji · heavy-weight Chinese type · uppercase Latin titles · object colour as text colour · two large colour fields on one screen · line or area charts · generic iOS grouped-settings styling · decorative illustration · official photography or product imagery.

## 7. Revision History (of this DESIGN.md)

- **v1**: the concept holds (stage, label, ball-and-rod chart, red full stop).
- **v2**: red pulled back from 5 instances to 1 (the full stop only); object colour may only take the form of a ball; the stage moves to a seamless backdrop; icons ≤72pt; suggestion rows lose their colour and gain numbers; sign-in becomes the ticket; the bottom action bar gets a solid background.
- **v3**: added the recognition floor (≥3 specific signals per screen); added colour variants (exhibit index and footer sign-off) and the Empty Vitrine input; 0.5pt stroke on icons; stage heights tightened so the detail screen's first screenful reveals body text.
- **Open questions (for the next revision)**:
  - The middle of the me screen still has roughly 300pt of empty space. The next revision could turn conversation history into a label list of the 3 most recent entries, or move the sign-off up to follow the list directly.
  - The `no. —` inside the Empty Vitrine input feels forced. Replace it with real information, such as "answers with sources", or remove it.
  - The grid repeats the stage 4 times per screen, which grows monotonous in long lists. From the 7th item onward, rows could reduce to a single-line catalogue entry (object ball · no. · name · multiplier).
