---
name: celine-v2
version: 3
inspired_by: "Celine (Hedi Slimane era, 2018–): the accent-free, ultra-condensed bold black uppercase wordmark, the pure white online store, black-and-white photography, single products on a grey plate, very small uppercase navigation. An independent design-language study, not an official specification"
appearance: light
colors:
  white: "#FFFFFF"   # The only background. Pure white, neither warm nor cool — go warm and it becomes Aesop/Muji
  plate: "#F2F2F2"   # Display plate: the light grey plane behind product imagery, reserved for places where something is "set down"
  ink: "#000000"     # Pure black. Type, rules, and buttons are all this colour
  ink-2: "#767676"   # Secondary text (unselected navigation, captions)
  rule: "#000000"    # A rule is a black line, 0.5pt
type:
  wordmark: "SF Pro Compressed Bold (.width(.compressed)), all caps, tracking -0.5; fallbacks: Helvetica Neue Condensed Bold / Oswald / Barlow Condensed"
  numerals: "Same as wordmark: all key figures are set in Compressed Bold"
  micro: "Helvetica Neue Regular/Medium 10–11pt, all caps, tracking +1.2; fallbacks: Inter / the Neue Haas family"
  chinese: "PingFang SC Regular / Medium; never heavier than Semibold"
radius: 0
shadow: none
---

# CELINE · Mobile Design Specification (v3)

## 0. In One Sentence
**A pure white gallery: each product is set alone on a light grey display plate, with a line of very small uppercase labelling beneath it; the whole room has exactly one piece of enormous, ultra-condensed black type.**

## 1. Four Things You'd Recognise with the Logo Covered
1. **Ultra-condensed bold black capitals.** The soul of the wordmark is "narrow, black, tight": compressed letterforms, tightened tracking, all caps, no ornament. We use it for the app title and for key figures.
2. **Extreme contrast of scale.** Enormous condensed type against 10pt uppercase micro text, with almost no intermediate sizes between them. This is more Celine than any colour.
3. **Pure white + pure black + one light grey plate.** There is no fourth colour. Product imagery (here, app icons) is always desaturated to black and white, like Slimane's black-and-white photography.
4. **Online-store product labels.** Image on top, two lines of small text below — the name in capitals, the price on its own line. Our "price" is the growth multiple.

## 2. Colour
- The background is #FFFFFF only. The display plate #F2F2F2 is used only for the rectangles that hold icons.
- Black #000000 is the only emphasis: selected states, buttons, figures, rules.
- **Every app icon gets `.grayscale(1)`.** This is the rule of the gallery: all exhibits are unified as black-and-white prints.
- Prohibited: colour, gradients, shadows, frosted glass, rounded cards.

## 3. Typography
- Masthead wordmark (the app title): Compressed Bold, filling roughly 70% of the available width, centred.
- Key figure (×489): Compressed Bold, with only one oversized instance per screen (≥ 120pt).
- Micro capitals (navigation, labels, numbering, buttons): Helvetica Neue 10–11pt, tracking +1.2.
- CJK body text: PingFang Regular 13–14, line spacing +5. CJK headings: PingFang Medium 17–20.
- **Condensed black CJK (added in v2):** CJK type has no Compressed width, so use PingFang Semibold scaled horizontally to 0.80, tracking -0.5, line height 1.05×. It is reserved for the single "monument" on each screen (the Ask screen's title). CJK body text is never compressed.

## 4. Components
- **Masthead:** first row, "11.25 WED" on the left and "N° 24" on the right, in micro capitals; second row, the centred wordmark; below it, one row of category navigation.
- **Category navigation:** a centred row of micro text. The selected item is black with a 1pt black line beneath it; the rest are ink-2. No pills.
- **Display plate:** a square-cornered #F2F2F2 rectangle with the icon centred (desaturated, 22% corner radius, ≤ 44pt). The icon's area never exceeds 1/12 of the plate.
- **Product label:** 12pt below the plate. Line one, the brand name (the part of the title before the colon, in uppercase Latin or its original script) in micro Medium; line two, a description of what the product does at 13pt; line three, the multiple (styled like a price).
- **Black key:** a full-width, square-cornered black button with white micro capitals, height 52.
- **Accordion row:** a micro-capital title with a "+" on the right, and 0.5pt black rules above and below.
- **Tab bar:** three text-only items; the selected one is black with an underline. White background, with a 0.5pt rule above. No icons.

## 5. The Four Screens
- **Boards:** masthead wordmark (the monument) → categories → category title "TRENDING (6)" → two-column grid of display plates, N°01–06, with multiples styled like prices.
- **Detail:** "← Boards" + "N° 01 / 06" → full-width display plate (176 high, 44pt exhibit) → name / description → monument multiple (a small × hung at the top + Compressed figure at 132), flanked by three lines of micro text, "Daily installs / 3 → 31 / 14 days · source" → black hairline bar chart + baseline → accordion rows ("Why it's rising" expanded by default) → a black key on a white plate pinned to the bottom, "Ask about this product".
- **Ask:** large condensed black title (the monument) → three suggestions (number + title + description, separated by black rules) → an underlined input at the bottom + a black square send button.
- **Me:** sign-in form (two underlined fields + black key) → settings rows (no "+") → an enormous wordmark in the footer (the monument, like a website footer).

## 6. Lessons from v1 → v2 (Written as Rules)
1. **Exhibits must never be blurry.** Source icons are only 132px, which is 44pt at @3x. Every icon is ≤ 44pt. However large the display plate, the exhibit stays at 44pt — **small exhibit, large wall**. That is what makes it feel like a gallery; enlarging the image does not.
2. **One monument per screen.** Boards = the masthead wordmark; Detail = the multiple; Ask = the condensed black title; Me = the footer wordmark. Everything else is ≤ 20pt. In v1, the Boards screen had two monuments, the wordmark and a ×10, and they cancelled each other out.
3. **The Boards screen is an online-store listing page:** wordmark → categories → category title "TRENDING (6)" → two-column grid of display plates, starting from N°01, with no special hero image. The multiple sits in the label as small as a price (Helvetica Medium 11).
4. **Charts are black lines, not grey dots.** Every bar is pure black at 1pt, with a 0.5pt baseline at the bottom; minimum height 2pt; today's bar is 2pt, with its figure marked above it. Grey bars on a white background look like dashed-line debris.
5. **The black key is pinned to the bottom** (the store's ADD TO BAG): on the Detail screen, "Ask about this product" is fixed above the tab area and does not scroll away.
6. **"+" belongs only to expandable accordion rows.** Navigation rows carry nothing on the right, or secondary information only.

## 7. Lessons from v2 → v3 (Written as Rules)
1. **Typesetting the multiple:** the "×" must not be the same size as the figure — in Compressed Bold, × is a heavy, clumsy cross. Reduce the × to 40% of the figure's size and top-align it to the figure's cap height (like a currency symbol in a price). The figure itself is set in Compressed Bold. Only the figure is the monument.
2. **The pinned black key brings its own white plate:** the black key sits in a bottom bar with a white background and a 0.5pt black rule above it. First-screen content must finish cleanly above the black key; a line of body text cut in half is not allowed (the first screen of Detail must show one complete paragraph of "Why it's rising").
3. **A monument needs a line of small text close beside it:** leave no large blank area to the right of the multiple on the Detail screen. The three micro lines, "Daily installs / 3 → 31 / 14 days", stack vertically against the multiple's baseline and form a single group with the monument.
4. **A uniform page margin of 16,** a grid gutter of 2, and grid labels inset by 10. The left edge of every screen aligns to the same line.
5. **The grid's "price line":** the multiple in Helvetica Medium 11, black + two spaces + "3 → 31" in ink-2, like a price followed by a size.
6. **Forms:** micro-capital field name above, underlined input below. Do not write a heading that repeats the button. Sign-in = two underlined fields, "Phone number" and "Verification code (right side: Get code)", + the black key.
7. **The centre of gravity on Ask:** the condensed black title begins at roughly 1/5 of the screen height; the suggestion list follows 40pt below the description; the input row is pinned to the bottom.

## 8. v3 Final Review: What Is Settled and What Is Left for the Next Version
- Settled: the store-style two-column display plates, one monument per screen, the top-hung ×, condensed black CJK titles, black hairline bar charts, the black key on a white plate, underlined forms. All four screens share the same 16pt left edge and 0.5pt black rules, and remain recognisable with the wordmark covered, from "pure white + grey plate + 10pt capitals" alone.
- Outstanding: a white-background app icon has weak contrast on the #F2F2F2 plate — the next version may give exhibits a 0.5pt #E0E0E0 outline, but no shadow. On Ask, roughly 1/6 of the screen is still blank between the suggestion list and the input row; it fills naturally when there is more content (a conversation history), and should not be padded for the sake of a screenshot.
- Will not do: compress CJK body text; set the × at the same size as the figure; place a second monument on the Boards screen.

## 9. Prohibited
Colour, emoji, filled SF Symbols icons, rounded cards, shadows, long centred passages of CJK text, bold CJK body text.
