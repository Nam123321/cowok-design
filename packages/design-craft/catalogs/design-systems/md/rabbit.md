# Rabbit · DESIGN.md (v3)

> An independent design-language study, inspired by the Rabbit r1 (industrial design by Rabbit Inc. × Teenage Engineering). No font files are bundled, and no official photography, mascots, or logos are used.

## 0. Soul (recognizable with the logo covered)

A 78 × 78 mm block of **leuchtorange (luminous orange) plastic**: a small black screen set into the left, a scroll wheel you can flick on the right, a camera "eye" on top.
Nearly all official imagery shows the orange device on an orange backdrop — a full frame of a single hue. Therefore:

1. **Orange is the material, not the accent.** The app's background is the device body.
2. **One screen per page.** The top of every page is the "device face": one black screen plus a column of orange body on the right (eye above, scroll wheel below). All other information is **silkscreened directly onto the orange body** (black type, thin black rules). No stacks of black cards.
3. **Controls as objects.** The scroll wheel, the push-to-talk key, the camera eye — each should feel like a physical part you can press or turn.

> Lesson from v1: a page full of black cards is just "dark mode on an orange background." It would work with any brand color, so it isn't Rabbit. Black has to be scarce to read as a screen set into the body.
> Lesson from v2: the screen held its own, but it has to be *full*. A dot matrix that fills only half the screen, with the right side empty, looks like an uncalibrated prototype; a list row with three ellipses outside the screen looks cheap.

## 1. Color

| Role | Hex | Usage |
|---|---|---|
| Body orange (background) | `#FF5B14` | Full-screen background. Type on orange is always black, never white. |
| Body dark orange | `#E04A0A` | Scroll-wheel groove, key indents; used only to express "the thickness of the plastic" |
| Screen black (surface) | `#0E0E0E` | The one and only screen, the bottom bar, physical keys |
| On-screen text | `#F2F0EB` | Body text inside the screen |
| On-screen secondary | `#8A8A86` | Captions and units inside the screen |
| LED orange | `#FF5B14` | The only color inside the screen: dot-matrix numerals, the last column of the trend chart, the cursor |
| Text on orange | `#000000` | All text, icon strokes, and section rules on orange |
| Secondary on orange | Black 58% (≈ `#6B2608`) | Captions, index numbers, and units on the orange background |
| Silkscreen rules | Black 100% 1pt / Black 22% 1pt | Heavy section rule / thin row divider |

Outside the screen there is only orange and black; inside the screen, only black, off-white, and LED orange. No blue, no green. The only gradient permitted is the cylindrical shading of the scroll wheel.

## 2. Typography

- The brand typeface is **Power Grotesk** (commercial, not bundled). Substitutes: the open-source **Space Grotesk** / **Familjen Grotesk**; on iOS, use **SF Pro** (heavy, tracking −0.5, monospaced digits).
- Chinese text uses **PingFang SC**: page titles Heavy 32–34, list item titles Semibold 16, body Regular 13–17.
- Silkscreen labels (TE-style): **SF Mono** 10.5pt uppercase, tracking +1.2, for index numbers 01–06, sources, and units.
- **Dot-matrix numerals**: inside the screen only, and only for a single hero number (a multiplier or a day count). 5×7 LED, dot pitch ≥ 7pt; unlit dots at 6% white appear only when the dot pitch is ≥ 7. Small dot-matrix type turns to mush and is prohibited in lists.
- Numerals on orange: SF Pro Heavy monospaced, black; multipliers at 22–24pt, with the × sign one size smaller.
- **One ellipsis per row, at most.** A list row holds only the name (bold) and a one-sentence subtitle (which may wrap to two lines). The explanation of why an item is rising belongs on the detail page.
- **No orphans.** If a Chinese subtitle wraps and the second line has fewer than 4 characters, set it on a single line and allow it to scale down to 85%. Slightly smaller is better than a two-character tail.
- The cursor is part of the text: append an inline block ▌ directly after the last character rather than adding a separate floating element.

## 3. Form

- **Device face (DeviceFace)**: outer frame = 12pt page margin. The screen on the left has a 24pt continuous-curvature corner radius and takes about 78% of the width. On the right, a 56pt column of orange body: a 40pt camera eye at the top, with a vertical scroll-wheel groove below (dark orange + horizontal ridges).
- **The screen must be full**: the hero dot-matrix number sits on the left, and the right side must carry a matching readout column (a large "to" value + a small "from" value) or a dot-matrix calendar, with the two groups bottom-aligned. No dead area wider than 1/3 of the screen may appear inside it.
- **LED trend chart**: a zero-based logarithmic scale (log1p(x)/log1p(max)), with at least 1 dot lit in every column. Only the last column (today) is LED orange; the rest are off-white. Never use the minimum value as the baseline — flat periods collapse into a row of dead dots.
- **Silkscreen list**: row height 72–78pt, with 1pt black 22% hairlines above and below; a Mono index number at the start of the row; a 36pt icon with a 1.5pt black stroke (like an inset part); a large multiplier on the right.
- Physical keys: black capsule, with text in off-white or LED orange. The round PTT key = black circle + dark orange inner ring + orange icon.
- Bottom bar: a black capsule seated on a solid orange "chin" (safeAreaInset); content never shows through behind the bottom bar. The selected item is preceded by a single LED orange dot.
- **Segmented control = one toggle switch**: a full-width rounded bar with a black stroke and no vertical dividers between segments (dividers squeeze long segment labels, such as "Chrome Extension"); segments are separated only by equal spacing. The selected segment has a solid black fill + LED orange text. It is no longer a string of separate capsules that overflows the screen.
- The row for **today's top item** in the list swaps its multiplier for a black key (black capsule + LED orange text), echoing the screen at the top.

## 4. Pages

- **boards**: silkscreen line (No.24 · date) + large title; device face = the day's top-gaining item (dot-matrix multiplier + readout column on the right + LED trend chart + name); segmented control = the toggle-switch bar; below, a 6-row silkscreen list, with the multiplier in today's top row shown as a black key.
- **detail**: back key + silkscreened source; title in black; device face = dot-matrix multiplier (left) + to/from readout column (right) + 14-column LED trend chart; the "why it's rising," "what it is," and "availability" sections are silkscreened on the orange with index numbers; black capsule CTA at the bottom.
- **ask**: device face = "the question on the screen": a large white title inside the screen + an inline orange cursor; breathing room in the middle; the suggestion list sits flush against the input bar, like a row of keys beside the PTT key; input capsule + round PTT key.
- **me**: device face = dot-matrix day count (left) + a 7×4 LED calendar grid (right, 24 cells lit, today's cell in orange); black sign-in key; silkscreen settings list; a spec nameplate anchored to the bottom (like the nameplate on the underside of the device).

## 5. Don'ts

- White text on orange; a second color inside the screen; more than one black screen on a page.
- Small dot-matrix type in lists.
- Glass effects or stacked drop shadows; treating orange as nothing more than a button color.

## 6. Chinese text and system implementation (tested on iOS 26.4)

- PingFang SC Heavy in black on the orange background is very stable; a 32pt page title is enough to anchor the whole screen. Use Semibold and lighter weights for white text inside the screen.
- SF Mono covers Latin characters and digits only. Chinese silkscreen labels fall back to PingFang, and the +1.2 tracking still holds.
- The dot matrix and LED trend chart are drawn entirely with `Canvas`, with no dependency on any dot-matrix font.
- Appearance is locked to light (`preferredColorScheme(.light)`): the black status-bar text sits on the orange, exactly the color of the body's silkscreen.
