# Knoll · Mobile Design Language (v3)

> An independent design-language study inspired by Knoll (1938–, Hans & Florence Knoll; Herbert Matter's graphic work of the 1940s; Massimo Vignelli's 1967 identity system).
> It uses no Knoll logos, official photography, or commercial font files; it specifies font families only, with system and open-source alternatives.
> Validated on a physical device across three rounds of iteration.

## 0. Soul

**Place a piece of data the way you would place a piece of furniture: white wall, black steel, one stroke of vermilion. Everything else is given over to proportion.**

Cover the logo, and what still reads as Knoll is not "a red-and-black palette." It is three things:
1. **Vignelli's layout discipline.** Tightly set Helvetica Bold, flush left and ragged right, a strict modular grid, generous white space, and only one "loud note" per page.
2. **Florence Knoll's paste-up boards.** The Knoll Planning Unit mounted fabric swatches and wood samples on boards according to a grid: square, flat, interlocking. This is Knoll's most proprietary visual asset.
3. **The restraint of the showroom.** A piece of furniture stands alone on the floor with nothing around it. In this app, the data is the chair, and **the 1pt Steel Black baseline is the showroom floor**.

An app with no promotional imagery, only text and numbers, does not become Knoll by "applying red." It gets there through giant Helvetica numerals treated as sculpture, rod charts as fine as steel wire, square swatches, and information organized like a spec sheet.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Ground · Plaster White | `#F4F2EE` | Global background, the showroom wall (one degree warmer than pure white, to avoid "web-page white") |
| Surface · Paper White | `#FFFFFF` | Only for surfaces that need to look "pasted on": input fields, the swatch card, white swatches |
| Text · Steel Black | `#141414` | Body text, giant numerals, structural rules, solid black blocks |
| Secondary · Graphite | `#6E6A63` | Labels, annotations, index numbers (contrast against the ground ≥ 5:1) |
| Accent · Vermilion | `#D62E1F` | The single "now" on each screen |

Material colors (swatches only, never text): Oak `#C8A97E`, Wool Gray `#B9B5AD`.

### Red = now (the most important rule)
Only **one** element per screen gets red, and it must be the one that represents "now":
- Boards / Detail: the **today bar** at the far right of the rod chart, a 16pt-wide square vermilion bar, like the red block on a Vignelli poster. On the detail screen, the word "Today" may share the color; it counts as the same element.
- Ask: the send button (ask now).
- Me: the red swatch on the swatch card.

Index squares, primary buttons, and selected states are always Steel Black. Device testing showed that when a red index number and a red bar share a screen, the two reds cancel each other out and neither one sounds.

## 2. Typography

- Latin and numerals: **Helvetica Neue** (Bold / Medium / Regular, built into iOS). Open-source alternative: Inter Tight. Print alternative: Neue Haas Grotesk.
- CJK text: **PingFang SC** (system). Headings in Bold/Semibold, body in Regular. Set CJK text and numerals in separate fonts: numerals always use Helvetica; never let PingFang render large numerals.
- Giant numerals: Helvetica Neue Bold 112pt, tracking −6, with a 4pt negative left indent for optical alignment. Glyphs at 112pt carry roughly 20pt of built-in space above them. Absorb it with negative spacing in layout, or an "accidental gap" will open between the heading and the numeral.
- Type scale: 11 / 12 / 13 / 15 / 17 / 22 / 34 / 48 / 112.
- No more than two font weights within a single section.

## 3. Grid and Form

- 6 columns, 20pt left and right margins, 12pt gutters. Everything is flush left; numerals are flush right.
- **Corner radius = 0.** Icons are cropped square as well. Give white-background icons a 0.5pt Steel Black hairline border, or they will dissolve into the Plaster White.
- No shadows, no gradients, no frosted glass, no elevated cards. Hierarchy comes only from 2pt structural rules, 0.5pt dividers, solid black blocks, and white space.
- One page skeleton throughout: `small label row → 2pt structural rule → title/exhibit`, like the running head on every page of a catalog.
- White space must be intentional: 28–40pt between sections. Apart from the "breath before the input field," no void larger than 80pt is allowed.

## 4. Signature Components

1. **Rod Chart**: Historical values are 1.5pt Steel Black rods (Bertoia steel wire), drawn at least 6pt tall even at the minimum. In ordinary conditions the data reads as a ruler's scale, which is exactly the architectural quality intended. The 1pt Steel Black baseline at the bottom is the floor; today is a 16pt-wide square vermilion bar. No axes, no gridlines.
2. **Exhibit**: Giant multiple + small spec column + rod chart.
   - When the multiple has many characters (e.g. ×489), **stack vertically**: the numeral on top, a small "Previous day / Today" column anchored to its bottom right, and the rod chart below.
   - When the multiple has few characters (e.g. ×10), **set side by side**: the numeral and the rod chart **stand on the same floor line**, numeral on the left, chart filling the remaining width.
   - The whole group takes no more than 55% of the first screen, with at least two catalog rows visible beneath it.
3. **Spec Strip**: Three equal-width columns separated by 0.5pt vertical rules; 11pt labels on the top row, 22pt Helvetica on the bottom row: `Previous day / Today / Multiple`.
4. **Spec Sheet**: A 92pt-wide left column of Graphite labels, a right column of Steel Black body text, and 0.5pt horizontal rules between rows. It has the character of a product specification page.
5. **Catalog Row**: `Index 02 | square icon 40 | name + one-line description | micro rod chart 34×22 (all black, no red; 1pt rods at least 5pt tall, or they degrade into a dotted line) | multiple at 24pt, right-aligned`.
6. **Paste-up Swatches**: Square color blocks interlocking on the grid, with 4pt gaps. They **must carry content** and are never a decorative Mondrian. The three suggestions on the Ask screen are three swatches (full-width Steel Black / Paper White with a hairline border / Wool Gray); the Me screen is a single swatch card.
7. **Square**: A solid square containing a white Helvetica index number or arrow. Steel Black by default; vermilion only when it represents "now."
8. **Tab Bar**: A full-width 1pt Steel Black rule along the top; `01 Boards / 02 Ask / 03 Me`; selected = a 6pt black square before the index number + bold weight. Do not use the system's floating Liquid Glass tab bar.

## 5. The Four Screens

- **boards**: Running head (date · "24 items") → the app title at 34pt → 2pt rule → text segmented control (selected = 2pt underline) → exhibit (black Square 01 + vertically stacked ×489 + red today bar) → name row + a one-line "why" → 2pt rule → "Catalog" list 02–06.
- **detail**: Back row + 2pt rule → icon and title (name at 28pt Bold; the description after the colon breaks to its own line at 15pt) → side-by-side exhibit → spec strip → spec sheet (Why now / What it is / Launched / Source) → full-width Steel Black action bar at the bottom, "Ask: could I build something like this?" (the arrow cell is black too; the red has already gone to the today bar).
- **ask**: Running head → three-line title at 48pt → one line of explanation → three swatch suggestions → 2pt Steel Black square-cornered input box + vermilion send square.
- **me**: Running head ("Account / Guest", without repeating "Me") → "Me" at 34pt → full-width swatch card (left: red / black / oak / wool gray in a 2×2; right: Guest · Not signed in · date) → a solid black sign-in block set flush against it → settings rows in spec-sheet style → footer.

## 6. Known Trade-offs

- With the micro rod chart added to catalog rows, the one-line description truncates to a single line. We chose "every row carries a data shape" over "the full description"; the full description lives on the detail screen.
- On the Ask screen, roughly 60pt of white space sits between the title and the swatches. It is the "breath before the input area" and is kept deliberately.
- CJK headings can only use PingFang Bold, which sets less tightly than Helvetica. Recover part of the effect with negative tracking of −0.8 to −1.8; do not switch to a serif or rounded typeface.

## 7. Don'ts

Rounded corners, colored icon backgrounds, gradients, emoji, shadowed cards, the system floating tab bar, red flooding the screen or appearing in two places on one screen, centered layouts, fabricated data (issue numbers, membership numbers, and the like), and the same title appearing in both the running head and the body.
