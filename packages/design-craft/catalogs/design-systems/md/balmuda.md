# Balmuda v2 · Mobile Design Specification (inspired by Balmuda)

> An independent design-language study inspired by the products and brand character of BALMUDA. It uses no logo, official photography, or commercial font files; typography is specified by family name with system or open-source alternatives.
> Version: v3 final (the reference implementation follows this version; the "Scale" rule was added after the first review of the v3 build)

## 0. Soul (in one sentence)

**Late at night, with the main lights off, only a warm lamp and a single dial are lit: the black is matte, the gold is the one point the lamp touches, and everything else is quiet.**

What makes Balmuda recognizable with the logo covered is not the "black + gold" palette. It is three things:
1. **One lamp** — the warm glow of The Lantern, lit in one place only; everything else is visible because of it. Light is content, not decoration.
2. **One dial** — the timer/temperature dial of The Toaster: a ring of fine ticks, a few small numerals, one pointer. Data is "dialed in" here.
3. **Very few words** — each section of the official site carries one short heading, one sentence, and one "Learn more" link. Line breaks are deliberate, in the Japanese editorial manner, and there is more whitespace than content.

## 1. Color

| Role | Hex | Notes |
|---|---|---|
| Base · Matte black | `#0F0E0C` | A powder-coat black with a trace of warmth, not pure black |
| Surface · Charcoal | `#1A1916` | Rarely used; most components are defined by hairlines, not fills |
| Text · Warm ivory | `#EDE7DC` | Headings and body |
| Secondary · Taupe gray | `#8A8377` | Captions, units, labels |
| Accent · Brass lamplight | `#D6A660` | Only for the one spot per screen that is "caught by the lamp": the dial pointer, the primary number, the selected dot |

- Warm light: **light must have a source.** A large radial haze on matte black reads as "dirty brown", not as a lamp. From v2 onward, light comes from only two concrete sources:
  1. **Lit ticks**: on the dial, ticks up to the reading are brass with a 2–4pt blur glow; ticks beyond it are ivory at 15% — like a dimmer that lights up exactly as far as it is turned.
  2. **Indicator LED**: a brass dot 5–6pt in diameter with a 14–20pt blurred halo, used for selected states and the end of a line chart.
  At most one additional layer of background radial light may remain as "spill": below 0.10 opacity, radius ≤ 160pt, hugging the light source. One light source per screen.
- **Layout iron rule**: glows always live in `.background` / `.overlay` and never contribute to layout width. (A glow frame that widens its ZStack pushes the content of every page past the screen edges.)
- Hairlines: warm ivory at 12% opacity, 0.5pt. A double line (one above, one below, 3pt apart) marks the most important divisions.

## 2. Typography

- CJK text: PingFang SC (system). Headings in Light / Thin, body in Regular; **never Bold**. Open-source alternative: Noto Sans SC Light.
- Latin and numerals: Avenir Next (bundled with iOS). UltraLight for large numbers, Regular / Medium for small labels. Open-source alternatives: Nunito Sans / Jost Light.
- English section labels are all lowercase or title case, with +1.5~2pt tracking: `today's movers`, `The Detail`.
- Product-style naming: the hero is always called "The ×××", e.g. `The Board`, `The Question`.
- Dates: render the long-form date string exactly as the content source supplies it (e.g. "November 25 · Wednesday"); do not reformat or abbreviate.
- The multiplier "×": in Avenir UltraLight, × is so thin it reads as the letter x. From v2 onward, set × in Regular, at 40% of the numeral's size, in taupe gray, top-aligned to the numeral; only the numeral itself is UltraLight. v3 addendum: × is **11pt minimum** (a 9.6pt × in a list row reads as an asterisk or a typo).

## 3. Proportion and Whitespace

- Horizontal margins 28pt; spacing between sections ≥ 40pt.
- Each screen has exactly **one** large element (≥ 56pt); all other type is ≤ 17pt. Avoid the middle range (20–34pt) wherever possible — this is Balmuda's "high-contrast quiet".
- No card shadows, no large rounded panels; components are grouped by hairlines and whitespace.

## 4. Signature Components

1. **Dial**: 110–230pt in diameter; a 270° tick arc with 10 fine ticks per segment and one long tick at the start of each segment, with small numerals on the outer ring. At the center sits a matte black knob (top-left highlight, 1pt stroke of white at 7%) with a single brass notch as the pointer. **Ticks up to the reading are lit** (brass + glow). The same component has two states: lit (data) and dark (signed out).
   - Geometry (v3): tick outer edge ≤ 0.74R, tick numerals at 0.87R, and **all text must fall inside the canvas** (otherwise a "300" gets clipped to "30C").
   - The reading must be "tucked into" the gap at the bottom of the 270° arc, overlapping the knob by 30pt or more, so that knob + reading form one object (a visible gap between them reads as two separate components).
   - Size tiers: ≥ 100pt gets the full dial; **< 60pt draws only the knob body + notch + LED, with no tick ring** (a 50pt send button with glowing ticks blurs into a glowing gear).
   - **Scale** (v3 final, lists only): 13 horizontal vertical ticks, each 1pt wide, total width 44pt, height 6pt (the first, last, and middle ticks are 9pt). Ticks up to the reading are lit in brass, the rest are ivory at 18%, with no blur. **Right-aligned directly beneath the multiplier numeral**, like the temperature scale beneath a dial. This lets the signature component recur across the whole screen instead of appearing once at the top of the page.
   - Prohibited: **circular tick rings under 40pt**. A 22pt ring meter reads as the iOS system loading spinner, and its fixed width squeezes the subtitle into an ellipsis — at small sizes, use only the horizontal Scale.
2. **LED**: a 5–6pt brass dot + blurred halo, for the selected tab, the selected segment, and the end of a line chart. When signed out, the dial carries a **standby LED** (dim brass at 40%, no halo) — the faint point of light on an appliance that is switched off.
3. **Double line**: separates "the hero" from "everything else".
4. **Spec list**: label on the left (small taupe-gray type), value on the right (ivory), divided by hairlines — used for the remaining ranked entries and for the profile screen.
5. **"Learn more" link**: small text + a thin arrow `→`, with no button fill.

## 5. Four Screens (v3)

> Design review of the v2 build: the dimmer dial with lit ticks and the "power dial = sign in" metaphor both held up — for the first time there was something recognizable with the logo covered. The remaining problems were all about craft: clipped text, gaps between components, lists with no hierarchy, an empty lower half on the profile screen.
> The principle added in v3: **craft is the brand.** Balmuda's sense of quality comes from nothing being merely good enough — no text is clipped, spacing forms clear groups, and the same component sits correctly at every size.

- boards v3: rows 02–06 each hang a Scale beneath the multiplier numeral (lit according to the log of the multiplier); multipliers are right-aligned at one type size, so the highs and lows of the list are readable at a glance. The subtitle must display in full on one line and must never be squeezed into an ellipsis by a component.
- detail v3: dial tick numerals pulled inward; the ×10 reading tucked into the dial's gap; the two ends of the line chart labeled `14 days` / `today` (derived from the length of the series — never invented data).
- ask v3: the send button becomes a 46pt bare knob + notch + one LED.
- me v3: the dial gains a standby LED; the dial and sign-in are centered in the upper half of the screen (using flexible spacing), and the menu spec list sinks down to sit just above the footer signature, like the spec table on the last page of a manual. No dead block of empty space remains.

### v2 Screen Notes

> Problems in the v1 build: the ranking was an ordinary list (it would work in any brand's colors) with no "hero"; the ask screen had 280pt of empty space in its middle; the lower half of the profile screen was 50% empty and looked like a system settings page.
> The structural principle of v2: **like the official homepage, each screen first presents one "product", then gives the spec list.** Whitespace should feel like a display stand, not like unfinished work.

- **boards**: small header text (app title / date / Day 24); text segment tabs (one LED beneath the selected item); double line; **The Pick**: feed[0] as the single hero — a small dial (lit to ×10) + a large brass reading + the name + a one-sentence why + "Learn more →"; double line; `our picks` spec rows 02–06.
- **detail**: the dial is the only large element, with lit ticks showing the multiplier; the reading sits tight against the dial; below it, one row of three spec cells (daily installs / source / listed), divided by vertical hairlines; line chart + LED at its end; the why / what paragraphs are both visible on the first screen.
- **ask**: the title is enlarged to 44 Thin and fills the upper half of the screen; suggestions become three numbered rows; the input bar sits at the bottom, with a small knob on the right as the send button. The empty space between the upper and lower blocks is ≤ 120pt.
- **me**: **the power dial.** Signed out = the lamp is off: one large dial pointing to OFF, every tick dark, only the pointer in brass; beneath it, "Sign in" in large thin type + a note about the phone number. This is the only "dark" dial in the entire app; signing in is turning the lamp on. The lower half is the spec-list menu + the footer signature.

### v1 Original Screen Notes (kept for comparison)

- **boards**: the app title in thin type at the top + the date; one dial showing "Day 24", with the lamp behind the dial; text segment tabs (one brass dot beneath the selected item); hero strip = feed[0] (The Pick), with the remaining entries as spec-list rows: index / icon / name / multiplier.
- **detail**: feed[0]; small text at the top for source and listing date; the name in large Light; the dial reads ×10 (pointer angle mapped to the multiplier); one thin line chart + a glowing end point; two paragraphs, "why it's rising" and "what it is"; a spec list at the bottom (daily installs from → to).
- **ask**: a three-line title in large thin type; a one-sentence subtitle; three suggestions as numbered rows + `→`; the bottom input bar is one hairline + a brass round button.
- **me**: sign-in written as one line of large type + a small note + `→`; the menu is a spec list; the footer signature at the bottom comes from the app's content source.

## 6. Per-Iteration Self-Check (run through it before showing anyone)

1. One light source per screen (lit ticks or an LED); background spill ≤ 0.10.
2. One large element ≥ 56pt per screen; no Bold in CJK text.
3. All text is inside the canvas and unclipped; no subtitle is squeezed into an ellipsis by a component.
4. A dial carries a tick ring only at ≥ 100pt; no circular ticks appear below 40pt.
5. Glows live only in background/overlay; the 28pt horizontal margins are consistent everywhere.
6. Every piece of copy can be traced to the app's content source; English is used only for small labels (`The Pick`, `our picks`, `installs / source / since`, `14 days / today`).
7. Whitespace like a display stand: the empty space between any two blocks is ≤ 120pt and visibly intentional.

## 7. Still Unresolved (left for the next version)

- The first screen of the ranking shows only three complete rows, 02–04; the ×489 entry falls beneath the tab bar. Either compress the height of the hero area or turn the list into a two-column "spec list".
- Dark version only. Balmuda also makes white and beige bodies; a light version (off-white base + charcoal-black dial + the same brass) deserves its own round.
- The page header (app title / wordmark) is still generic; consider turning it into a wordmark in the style of a product nameplate.
- Interactive states (the dial being turned, ticks lighting up one by one after sign-in) are described only in this specification; no motion has been built.

## 8. Prohibited

- No gradient buttons, colored pill tags, card drop shadows, or glassmorphism.
- No more than one accent-color area larger than 40pt² on a single screen.
- No bold CJK headings.
