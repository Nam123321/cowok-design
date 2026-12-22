---
name: bang-olufsen-v2
version: 3
inspired_by: Bang & Olufsen (independent design-language study, unofficial)
appearance: light-only
colors:
  canvas: "#F7F6F3"      # Warm paper white: bang-olufsen.com's #FAFAFA nudged toward cream
  pedestal: "#ECE9E3"    # Product photography pedestal: the warm grey behind B&O product shots
  cream: "#F4F1E7"       # Info-panel cream (sampled from the official site)
  ink: "#191817"         # Primary ink (sampled; a warm near-black, not #000)
  ink-2: "#555555"       # Secondary ink (sampled)
  ink-3: "#8E8A84"       # Caption color, between #555 and #ACA69F
  hairline: "#E2DFD9"    # A warmed version of the site's #E5E5E5
  alu: ["#F4F4F2", "#D9D9D6", "#B9B9B5", "#9C9C98"]   # Natural Aluminium gradient, four stops
  anthracite: "#1E1E1D"  # Black Anthracite
  gold-tone: "#B39A6B"   # Gold Tone anodized aluminium; reserved app-wide for "today"
type:
  wordmark: "SF Pro 11 · medium · all caps · tracking 5 · centered"
  display: "PingFang SC / SF Pro 34 · light · tracking -0.5"
  figure: "SF Pro 48–64 · light · monospaced digits"
  eyebrow: "11 · medium; Latin all caps at tracking 2, tracking 0.6 when the label contains CJK characters or digits (never letterspace CJK glyphs apart)"
  body: "15 · regular · line spacing +6 · ink-2"
  accent: "New York italic · light (stands in for BeoLogue Light Italic)"
radius: { tile: 2, pill: 999, circle: 999 }
spacing: { gutter: 24, block: 40 }
---

# Bang & Olufsen · Mobile Design Language

## 1. Soul: Objects, Not Interfaces

Cover the wordmark and B&O is still unmistakable. What carries it is **machined aluminium**: concentric turning marks that sweep a band of light and shadow as the surface catches the light, thousands of precisely drilled micro-perforations across a speaker grille, the seam where wood meets aluminium, a dial that actually turns. The official site itself is extremely quiet: warm white ground, warm black type, generous whitespace, the product centered on a warm grey photography pedestal, its name set beneath, one short line of copy, one pill button.

Translated to a data app that has no product photography:

1. **Turn data into objects.** Every screen has one "aluminium object" as its protagonist. The home screen has a turned-aluminium dial (reading = growth multiple). The detail screen has a perforated aluminium panel (holes = the 14-day install curve). The object sits on a warm grey pedestal with a soft contact shadow beneath it.
2. **Quiet typography.** Headings are set in light, never bold. Small labels are all caps with 2pt tracking. The wordmark is centered with very wide tracking.
3. **Almost no color.** Three material tones: warm white, warm black, aluminium grey. The only color is Gold Tone, and it only ever means "today".

## 2. Sampled Evidence (bang-olufsen.com source, 2026-12-06)

- Font family `BeoSupreme` (300/400/500) for body and headings, `BeoLogue` Light Italic for decorative accents, falling back to `Lexend Deca, Arial`.
  → We use system fonts: SF Pro / PingFang light in place of BeoSupreme Light, New York italic in place of BeoLogue. No commercial font files are bundled.
- Colors: primary ink `#191817`, secondary ink `#555555`, text on dark `#FCFAEE`, panel `#F4F1E7`, disabled `#ACA69F`, divider `#E5E5E5`.
- Small uppercase labels are tracked at 2px / 1px. Hero captions are 10px type with 16px tracking. Buttons are pills with a 24px radius and a 1.5px stroke, in two variants: solid black or outlined.
- Product color names: Natural Aluminium, Gold Tone, Black Anthracite, Sienna Brown, Century Blue.

## 3. Structural Rules

- Left and right gutter: 24. Sections are separated by whitespace plus a 0.5pt hairline, never by shadowed cards.
- The "pedestal" is a full-width block in the pedestal color (radius 2), with the object centered and an elliptical contact shadow beneath it. One pedestal per screen at most, with **height ≤ 25% of screen height (≈220pt)**: the first viewport of a ranking screen must show the #1 entry plus at least 3 list rows. Only "objects" may sit on a pedestal. An app icon is not an object (quality varies, and it reads as a placeholder image), so it never goes on a pedestal alone.
- Filters and segmented controls: no outlined chips. Follow the official site's primary navigation: a single row of plain text, the selected item in ink with a short 1pt rule beneath it, unselected items in ink-3.
- Write products the way the official site does: name (large, light) → one-line subtitle → spec row. The spec row has three cells, each a large light numeral with an eyebrow caption beneath it, separated by vertical hairlines.
- Index numbers 01–06 use light monospaced digits in ink-3.
- Tab bar: three text-only items, the selected item in ink with a 4pt dot above it, unselected items in ink-3, and a single hairline along the top.

## 4. Signature Components

- **Turned-aluminium Dial**: an aluminium disc built from an AngularGradient with two symmetrical highlights + 40 fine concentric rings + a 1pt chamfer highlight on the outer edge. Around it, a 300° tick ring: reached ticks in ink, unreached ticks in hairline. A small black dot on the dial points to the current value. The number is set below the dial, never printed on the aluminium.
- **Lamellae** (for list rows): 14 vertical slats, 1.5pt wide with 1.5 spacing, heights on a log scale, with today's slat in Gold Tone. They borrow from the upright aluminium fins of Beosound Balance / Beolab.
  **Place them directly beneath the multiple, right-aligned in a single column** (width ≈ 40pt), so they never compete with the name for horizontal space. The subtitle must display in full: laying the lamellae out inline with the text truncates the subtitle mid-phrase.
  2.5pt holes are illegible in a list row (verified in testing), so small sizes always use lamellae. The perforation grid appears only at hole diameters ≥ 6pt.
- **Perforated Grille**: one column per day, 6 rows of holes. The value is converted to a hole count on a log scale, and holes are punched from the bottom up. A punched hole is anthracite; an unpunched position keeps only a very faint dimple. Today's column uses Gold Tone. On the detail screen it is the protagonist: a full-width brushed aluminium plate (fine horizontal brushing + a 1pt chamfer highlight along the top edge + a contact shadow), with the perforation grid spanning the plate's width. Beneath the plate sits a single scale line, "14 days ago ……… Today"; the centers of the two end labels must align with the hole centers of the first and last columns (use the same inset as the grid). The plate's gradient may carry only a very subtle left-to-right shift in tone. No dark bands: a dark band on the right edge reads as dirt.
- **Pill buttons**: primary = anthracite fill + #FCFAEE text; secondary = 1.5pt ink stroke. Height 48, type 15 medium.

## 4.1 Object Assignment per Screen

| Screen | Primary object | Notes |
|---|---|---|
| Ranking | Turned-aluminium dial (pedestal ≤220) | The #1 entry; beneath it, one line with the name + the multiple in italic |
| Detail | Perforated aluminium plate (pinned to the top, directly after the name) | The icon shrinks to 64 and sits to the left of the name, off the pedestal |
| Ask | "Spec figure" + an aluminium send button inside a black input bar | The key number in the subtitle is promoted to a light 72 spec figure, filling the empty middle of the screen; the suggestion list uses 01/02/03 |
| Account | Signature pedestal at the bottom: height 128, aluminium disc 56 + contact shadow + wordmark | Sign-in is written like the official site's newsletter form, with underlined input fields; the signature pedestal absorbs the empty space beneath the list |

## 4.2 Composition: Whitespace Needs Direction

- On screens with a heading at the top and controls at the bottom (Ask), **push the whole control group to the bottom** so it sits against the input bar. The whitespace in between becomes a pause between statement and action, not half an empty screen.
- Form screens (Account) use underlined input fields (country code + phone number / verification code + an outlined "Get code" pill), not one large, lonely black button.

## 4.3 Spec Figures

The official site describes a product with one short spec line ("Seven drivers bring the power."). We lift the key number out of the copy and set it as a spec: a light 72 monospaced numeral + a light 15 unit + one eyebrow caption line. One per screen at most, and only numbers that genuinely appear in the copy.
The caption must not repeat the number. A figure reading "3,000+" followed by a caption that begins "Over 3,000…" is redundant. Write only what the number means, for example "Products researched · Answers with sources".

## 4.4 Acceptance Criteria

- No screen may contain an empty gap > 160pt (the Ask and Account screens are the usual offenders).
- List-row subtitles are never truncated to fewer than 6 characters.
- On non-scrolling screens (Ask, Account), the summed height of all blocks must be ≤ the safe-area height (iPhone 17 Pro ≈ 874 − 62 − 34 − tab 58 ≈ 720pt).
  A 190pt signature pedestal overflows the Account screen: the wordmark is pushed into the Dynamic Island and the tab bar lands on the home indicator. On fixed screens, a pedestal is always ≤ 130pt.

## 5. Color

- canvas is the base. pedestal is used only for the photography pedestal. cream is for input areas and info panels.
- Text uses only three levels: ink / ink-2 / ink-3.
- Gold Tone appears at most once per screen and always means "today / current". No red, and no green for gains or losses.

## 6. Don't

- Don't use any B&O wordmark, product photos, or official photography. Don't use commercial font files.
- Don't use bold display headings, colored gradients, glassmorphism, emoji, or filled SF Symbols icons.
- Don't print numbers on aluminium surfaces. Don't stack card shadows to build hierarchy.
- Don't repeat the same aluminium part as decoration. Three aluminium discs used as bullet points cheapen the material.
- Don't add wide tracking to CJK text or numerals (a date must never be spaced out digit by digit).

## 7. Screen Recipes (final, measured on iPhone 17 Pro 402×874)

- **Ranking**: wordmark → screen title in light 32 + a two-line eyebrow at top right (date / issue number) → text segmented control (underlined) → pedestal 216 (dial 168, reading = log(multiple)/log(1000))
  → icon 40 + name in light 24 + "Daily installs 6 → 2,935" + the multiple at right in New York italic 40 → rows 02–06 (index, icon 36, name / full subtitle, right column with multiple + lamellae).
- **Detail**: back + centered source eyebrow → icon 64 + name in light 32 + subtitle → perforated aluminium plate 196 (7 rows of holes, today in gold) + aligned scale
  → three-cell spec row (31 / ×10 / 7 mo) → "Why now" / "What it is" → black pill "Ask" + outlined pill "Open in store".
- **Ask**: wordmark → heading in light 38 over three lines → spec figure (e.g. "3,000+") in light 72 → "Ways to start" 01/02/03 → black input bar + aluminium send button.
- **Account**: wordmark → "Sign in" in light 34 → underlined form (country code + phone number / verification code + outlined "Get code") → black sign-in pill → three settings rows → signature pedestal 128.

## 8. Open Issues

- Light appearance only. The B&O app itself is dark; a dark version should be a Black Anthracite ground with the aluminium parts one step darker, and this has not been validated.
- The dial reading uses a log scale (capped at ×1000). Below ×3 the pointer barely moves, so "steady periods" need a different expression.
- Gold Tone has low contrast on the warm white ground (about 2.5:1). It therefore serves only as a supporting marker for "today" and cannot carry information alone. As text it is limited to the small eyebrow label "Today", always next to a perforation grid or lamellae that convey the same meaning.
- New York italic only approximates BeoLogue Light Italic. SF Pro Light approximates BeoSupreme Light, with slightly narrower counters.
