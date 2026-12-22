# Analogue v2 — Mobile Design Specification (v3 Final)

> An independent design-language study, inspired by Analogue (the retro console hardware maker). Contains no Analogue logos, wordmarks, official photography, or commercial font files; only font family names and their open-source / system substitutes are specified.

## 0. Observations (Primary Sources)

- **Website CSS** (captured from analogue.co on 2026-12-06): `--background:#fff`; body copy is `font-family: circular` (with `ss08` enabled), alongside `unicaMono` (Unica77 Mono) and `neueBit` (a pixel face). The gray scale is entirely neutral: `#f3f3f3 #efefef #d9d9d9 #b3b3b3 #686868 #595959 #242424`, plus a single warm gray, `#989692`. Edition colors appear only on the products themselves: Glow green `#94ff88`, red `#d42422`, yellow `#f4cd01`.
- **Specifications**: The "Technical Specification" is listed in groups — a technical line drawing first, then sections for Pocket / Dock / Adapter. Units sit tight against the numbers ("4300mAh", "615ppi"), and sentences are short fragments ("3.5" LCD. 1600x1440 resolution. 615ppi."). Accessories carry codes `AP_01…AP_04`. The page closes with 10–12 numbered footnotes.
- **Voice**: Short sentences, full stops. "No Emulation." "Plug in. Power On. Play." "You don't have to hope it's right. It is."
- **Product**: The Pocket's display is exactly 10× the Game Boy's 160×144 (1600×1440, 10:9). The body has large corner radii; the screen glass has small ones. Colorways are black and white only, plus limited editions (Glow, Transparent, Aluminum).

## 1. Soul

**A technical spec sheet, set in a white shadowless studio.** The object (the app icon) sits alone on a light-gray sweep, like a product photograph. Numbers live inside a black 10:9 pixel display. Everything else is a hairline-ruled grid of "label | value" specifications. No gradient blocks, no illustration, no emoji — color comes only from the object itself.

## 2. Color

| token | hex | Usage |
|---|---|---|
| paper | `#FFFFFF` | Page background (the same pure white as the website) |
| sweep | `#F3F3F3` | Studio sweep / panel background |
| rule | `#D9D9D9` | 0.5pt hairlines, spec grid dividers |
| mute | `#B3B3B3` | Unselected, disabled |
| sub | `#686868` | Labels, secondary text |
| ink | `#242424` | Body copy and headings |
| screen | `#0A0A0A` | Pixel display glass |
| glow | `#94FF88` | The only accent: the power LED / current value on the pixel display. ≤ 2 instances per screen |

Rule: the interface itself is strictly black, white, and gray. The only color comes from the app icon (= the product photograph) and the glow LED.

## 3. Typography

- **Headings / body**: Circular family → on iOS, use `Avenir Next` (Medium / Demi Bold); CJK text falls back automatically to PingFang SC. Open-source substitutes: Figtree / Plus Jakarta Sans. Heading tracking tightened by −2%.
- **Specs / labels**: Unica77 Mono → `SF Mono` (`.monospaced`), 9–11pt, Latin uppercase, tracking +0.6; accessory-style codes such as `Q_01`. Open-source substitutes: IBM Plex Mono / JetBrains Mono. **Mono sets Latin letters and numerals only**: CJK text set in mono is stretched into loose, scattered glyphs — a date string breaks apart into isolated characters. CJK labels are always set in PingFang at 11pt.
- **Pixel numerals**: NeueBit → no font file; draw a 5×7 dot matrix in code (0–9, ×, comma, period, +). Open-source substitutes: Departure Mono / Silkscreen. **Pixels live only behind glass**: dot-matrix numerals may appear only inside the black pixel display. On white paper, a dot matrix reads like a cheap dot-matrix printout — a lesson learned from early list rows and profile stats. Numbers on white paper use Avenir Next Demi Bold with monospaced figures; the × is set in sub gray at 70% of the numeral size, raised to the numerals' optical centerline (a small × sitting on the baseline reads as a stray speck).
- **CJK headings**: PingFang Medium (not Bold), tracking −0.04em. Analogue's headings are a quiet medium weight; they command attention through whitespace and scale, not heavy black type.

## 4. Layout

- Margins 20pt; spacing between modules 32pt; spec row height ≥ 44pt.
- Corner radii: body / card 24pt, screen glass 6pt, icons 22% continuous corners, buttons fully pill-shaped.
- No shadows, with one exception: a very faint contact shadow beneath the object on the sweep.
- Every screen follows the same structure: small mono eyebrow → one hero object (pixel display or product photograph) → spec grid → footnotes.

## 5. Signature Components

1. **Pixel Display (Display Module)**: Black glass with a grid of unlit pixels (#141414) inset by 10pt; one glow LED at top left. **No dead zones inside the display**: content fills four layers — status row / hero number + readout column on the right / bar chart / nameplate row. A mono readout column (FROM / TO / DAYS) sits to the right of the hero number; never leave half the screen black. Bar charts always use a **log10 scale** (on a linear scale, a 6→2,935 range lights only the final bar). The home screen display holds 10:9 (the Pocket's screen ratio); on other pages, height follows content.
2. **Spec Grid**: Mono labels in the left column (sub), values in the right column (ink), 0.5pt rule between rows, full width.
3. **Studio Sweep + Technical Drawing (Studio Sweep / Fig.)**: The studio is a **gray studio**, not a white one — wall #EFEFEF → tabletop #DEDEDE, with a visible, soft transition at the seam. This lets white objects stand out from the background (a white-background app icon dissolves into a white studio). The object is ≤ 96pt (source image 132px), placed on the seam, with a contact shadow at 22%. Above the object, draw a **dimension line** (vertical end stops + a hairline + a centered mono readout, "132 PX"); a mono caption "FIG. 01" sits at bottom left, and the object's name at bottom right. Analogue's product pages show the technical drawing first and the specifications second — this is identity, not decoration.
4. **Codes**: Options and groups use underscore codes in the style of `Q_01`.
5. **Footnotes**: Sources and explanatory notes in body copy collapse into numbered footnotes (¹ ²), set in small gray type at the bottom of the page.
6. **Black Pill Button**: Black fill, white text, fully rounded, label at 16pt Medium. When floating at the bottom of the page, it sits on a white fade-out so it never crowds the spec grid.
7. **Rating Plate**: The spec sticker on the underside of the machine — a 0.75pt ink hairline frame divided into a 2×2 grid (each cell a fixed 64pt tall; the vertical divider must never stretch cell height). Each cell carries a small mono label above and a value below. The final row is a **barcode** generated from the version number, plus a mono code. Used on the profile page for model / version / serial number / day count — treating the personal page as the back of the device.
8. **Readout Strip**: A short, horizontal pixel display (height ≈ 96pt) with three dot-matrix readouts side by side, separated by 1px #222 vertical lines. Used on the profile page to put "tracked / today / peak" back behind glass. Dot-matrix cell size is derived from the widest readout: `cell ≤ (segment width − padding) / dot-matrix columns`, which resolves to 3.4pt on iPhone 17 Pro. Pixels must never cross the edge of the glass (a first pass let ×489 overflow the right edge).
9. **Boot Screen**: On the ask page, the pixel display shows only `3000+` and a blinking block cursor, like a console that has powered on and is waiting for input. It fills the empty middle of the ask page.

## 6. The Four Pages (v3)

- **boards**: Date eyebrow → a short, website-style headline — the app name set as a sentence ("Name.") — followed by a gray second sentence ("×489 installs in a day."). Name plus full stop: the rhythm of Analogue copy. → A 10:9 pixel display inside a light-gray body (all four layers filled) → text segmented control → ranked spec grid (mono index / icon / name + one-line description / multiplier in Avenir).
- **detail**: Back + source → gray-studio product photograph (dimension line + FIG. caption) → name + one-line description → pixel display (hero number + right-hand readout column + log bar chart) → technical spec grid → "Why it's rising"¹ / "What it is" → footnotes → black pill button on a white fade-out: "Ask AI · Can this playbook be copied".
- **ask**: Eyebrow → three-line headline (Medium) → subhead → boot screen → coded starting points `Q_01–Q_03` → input bar + round black send button.
- **me**: "Me" → rating plate (2×2 + barcode) → black pill sign-in button → readout strip (tracked 24 / today 06 / peak ×489) → spec grid list → footer.

## 7. Revision Notes

- **Copy punctuation**: CJK copy written for the interface uses full-width punctuation throughout; never place a half-width colon directly against CJK text. Source content supplied by data is left exactly as provided.
- **v1 → v2**: Pixels live only behind glass; mono never sets CJK text; no dead zones inside the display, plus log bar charts; the sweep gains a horizon line and the object shrinks to 104pt; headings step down from Bold to Medium; two new components — the rating plate and the boot screen — resolve the emptiness and templated feel of the me / ask pages.
- Tab bar: white background with a hairline along the top; three text-only items; the selected item is ink with a 4pt square beneath it.
- **v2 → v3**: A closing fix in the same round corrects the readout strip's dot-matrix overflow (cell 4 → 3.4). The gray studio replaces the white studio, with a dimension line and FIG. caption added (the technical-drawing identity); the rating plate gets corrected cell heights and a barcode; the me page gains the readout strip; the × on paper moves to 70% size, optically centered; self-written CJK copy switches to full-width punctuation; the second sentence on boards is shortened.
