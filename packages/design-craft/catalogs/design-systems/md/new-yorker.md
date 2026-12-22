# The New Yorker (inspired-by) · Mobile Design Specification v3

> An independent design-language study inspired by The New Yorker. It names font families and suggested substitutes only, and ships no font files. It does not use the magazine's nameplate wordmark, Eustace Tilley, or any official cover, cartoon, or photograph — every image is generated procedurally in code.
> Live-site basis (newyorker.com homepage CSS, captured 2026-12): font families `IrvinHeadingPro` / `TNYAdobeCaslonPro` / `Graphik` / `NeutrafaceNewYorker`; ink `#231F20`; hairlines `#DADADA` `#E5E5E5`; warm white `#F6F4EF`; navigation accent red `rgb(219,51,52)`.
> Evolution: v1 established the typography → v2 established the watercolor method → v3 tightens the watercolor brushwork, the red budget, and the rhythm of white space.

## 0. Soul

**This is not an app. It is a weekly that publishes an issue every day.** Cover the masthead, and three things still identify The New Yorker at a glance:
1. **Paper and ink**: warm white paper, warm black ink, and almost no color outside the content.
2. **Typography as ornament**: large serif headlines, Caslon-style body text with old-style figures, letterspaced section names, drop caps, hairline rules, dot leaders, and an end mark. No cards, no shadows, no rounded corners.
3. **The only color comes from a single hand-drawn picture**: the cover and in-text spot illustrations are **ink line + transparent watercolor**, with large areas of paper showing through and edges that end loosely, by hand.

Translated to your app: when there is no promotional artwork, **paint with data** — but it is a painting first and data second. The caption does the work of translating the picture back into numbers.

## 1. Color

| Role | Value | Usage |
|---|---|---|
| Paper (background) | `#FBF9F4` | Full-screen background; warm white, never pure white |
| Surface | `#F3EFE6` | Reserved for "a different kind of paper": the mailing label |
| Ink (text) | `#231F20` | Headlines, body text, ink lines, primary button fill |
| Gray ink (secondary) | `#6E6A66` | Bylines, dates, unselected states, captions |
| Hairline | `#DADADA` | 0.5pt dividers; section rules use ink at 0.5pt |
| Red (accent) | `#DB3334` | **Exactly one** UI red per screen: boards = underline of the selected section; detail = the end-mark ■; ask = "Send"; me = none (or a small ■ before the signature) |

Pigments (inside paintings only, never in UI): ultramarine `#3E6FB0`, cadmium yellow `#F2C14E`, madder red `#D9534F`, sap green `#5E8C4A`, ochre `#C98B4B`, mauve gray `#8B7BA8`. The small flags, water towers, and cups in a painting are **madder red / ochre pigment**, not UI red.

## 2. Watercolor Method

- **One painting ≤ 3 pigments + ink.** Multiple small paintings on the same screen share a single 2-color scheme; no rainbow walls.
- **Let the paper show through**: ≥ 40% of the picture is paper. The sky is a single stroke, never a full fill (≤ 1/3 of the picture). All four sides end in irregular wet edges, with no rectangular frame.
- **Wet edges**: each color patch = 3 low-opacity layers (0.42× each), slightly jittered and stacked to form a rough edge, plus a pooled-pigment outline with a 0.45pt blur. No large-radius blur.
- **Restrained blooms**: ≤ 1 bloom per patch, diameter ≤ 15% of the patch's short side, paper color at 0.2 opacity. Small paintings (< 80pt) get none. The large blooms in v2 read as "holes."
- **Shapes must close**: a ridge rises from the ground and returns to the ground, with slopes at both ends. It must never be cut off vertically by the picture edge (otherwise it is an area chart). Color does not run horizontally across the subject (in v2, a madder-red dusk band crossed the buildings and looked muddy) — dusk becomes two or three horizontal clouds in the upper sky.
- **Misregistered ink line**: hand-drawn jitter, offset by 2–4pt, occasionally broken, line width randomized between 0.75–1.25. Shadows use 45° hatching. No dots on data endpoints.
- **Data into the picture**: growth → building height (log), series → ridge line, today → a small flag on the peak.

## 3. Type (family names and substitutes only)

| Layer | Original | Built-in iOS substitute | Open-source substitute |
|---|---|---|---|
| CJK headline | — | Hiragino Mincho ProN W6 | Source Han Serif Heavy / Noto Serif SC |
| CJK body | — | Hiragino Mincho ProN W3 | Source Han Serif Regular |
| Latin display | Irvin Heading | Didot / Didot Italic | Playfair Display / Bodoni Moda |
| Latin body, numerals | Adobe Caslon | Georgia (old-style figures), Hoefler Text | Libre Caslon Text / EB Garamond |
| Section name | Neutraface / Graphik | Futura Medium, uppercase, +2.2 tracking | Jost / Josefin Sans |
| Mailing label | — | American Typewriter (Latin and numerals only) | Courier Prime |

- All CJK text is set in a serif (Mincho/Song) face. Typewriter fonts carry no CJK glyphs, so CJK text on the label stays in the serif; otherwise it falls back to a sans-serif.
- Product names in scripts the serif does not cover (Korean, for example) are never enlarged. They appear only in the section line or in a small byline.
- Type scale (pt): masthead 40 / headline 31–36 / cover-story title 24 / Latin product name 34 Didot Italic / body 16 (line spacing 8) / deck 15 / contents title 15 / metadata 11 / section name 10.5.

## 4. Structural Vocabulary

- **Masthead**: the app title in serif W6, 40pt, tracking 8, centered; a double hairline + date band (Issue N · date, weekday · N pieces) + a single hairline.
- **Section name**: Futura uppercase with tracking, or serif W6 13pt with tracking 4 set between two ink hairline segments (RuleTitle).
- **Drop cap**: first character in W6 at 56pt, spanning 2–3 lines.
- **Divider ornament**: 24pt hairline + 5pt diamond + 24pt hairline.
- **Caption**: centered below the painting in gray ink at 11pt; numerals in Georgia italic.
- **Contents-style list**: old-style numeral index + product name in Didot italic + serif title run in on the same line + gray deck; at right, the multiple and a 56×36 thumbnail painting.
- **Dot leaders**: "label …… value". The label and the value must never repeat the same word.
- **End mark**: a red ■ set tight against the final period, never on a line of its own. From testing: a non-breaking space makes iOS wrap the last word, its period, and the ■ together as one unit, and when the line is exactly full the ■ is orphaned anyway. The fix is to break data paragraphs explicitly by sentence (one short sentence per line), so the ■ lands at the end of the last sentence.
- **Single-panel cartoon frame**: a hand-drawn ink frame (not a UI stroke) with a small ink drawing inside and a centered, quoted caption below.
- **Mailing label**: surface-colored paper, dashed border, pasted at a −1.5° tilt, about 80% width and never full-bleed; typewriter Latin serial number + serif text + barcode.
- **Tab bar**: ink hairline along the top; three short word labels. Selected: W6 in ink with a 4pt diamond above. Unselected: W3 in gray.

## 5. The Four Screens

- **boards**: masthead + date band → horizontal row of section names (selected one underlined in red) → cover painting: a city at dusk built from the issue's six products, sized by growth (one stroke of cadmium-yellow sky + madder-red horizontal clouds + ultramarine buildings; the top-ranked building in mauve gray with a spire; ochre water towers on two low rooftops; windows as small cadmium-yellow dots; reflections on the water) → caption → cover story (section line / Didot italic name + multiple / serif title / deck / metadata) → "In This Issue".
- **detail**: thin-rule navigation → section line (source · metric · original name) → serif headline at 31 → deck (what) → byline → mountain landscape (series as the ridge, both ends meeting the ground, a small madder-red flag on the peak, hatching on steep slopes) + caption → body text with drop cap (why) → divider ornament → data sentences + red ■ → dot-leader data table. No passage of text appears twice.
- **ask**: "To the Editors" → three-line serif headline → single-panel cartoon (a desk late at night: lamplight, manuscript paper, hot coffee, city lights through the window, an empty chair — "The editor is waiting for your letter") + quoted caption → three contents-style suggestions → input: ink underline + placeholder + red "Send". The middle of the page must never hold more than 48pt of dead white space.
- **me**: mailing label (Subscriber / Not signed in / phone number + verification code / serial number and barcode) → ink sign-in block → three-cell stats → dot-leader settings rows → "Illustrations in This Issue", a 3×2 wall of small paintings (one shared two-color scheme) → closing signature.

## 6. Don't

Card shadows, rounded pills, gradient buttons, colored icons, pure black, pure white backgrounds, sans-serif headlines, rainbow color-coding, area-chart watercolors, large-radius blur, full-bleed rectangular picture frames, large blooms, two UI reds on one screen, an orphaned end mark.
