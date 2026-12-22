---
version: v3
name: Penguin Classics · Three-Band Cover
description: "An independent design language inspired by Penguin Classics paperbacks (unofficial). The top of every screen is a 1935-style three-band cover: an orange masthead, a white title band, and an orange price band of equal height. Gill Sans sets Latin text, Baskerville sets every numeral, and PingFang SC sets CJK text. The only curve is the publisher's horizontal-ellipse cartouche."
colors:
  primary: "#1C1A17"
  accent: "#E87722"
  light:
    paper: "#F1EADB"        # Ground: aged paperback stock (detail inner pages)
    band-white: "#FBF8F1"   # Surface: the white middle band / main content background
    ink: "#1C1A17"          # Text: warm ink black
    secondary: "#6B6358"    # Secondary: lead grey-brown, ≈5.6:1 on band-white
    rule: "#1C1A17"         # Band boundaries and heading rules, 0.75pt
    hairline: "#D8CFBD"     # Between entries, 0.5pt
    orange: "#E87722"       # Penguin orange ≈ Pantone 158 C (fiction): the bands
    orange-deep: "#B9561A"  # Orange text on white: book numbers, cartouche text, small labels
    genre: ["#E87722", "#1F7A4D", "#2C6E9B", "#B8336A", "#5E4B8B"]  # Feed / Apps / GitHub / Chrome Extensions / Web
typography:
  cartouche: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 17px, letterSpacing: 1.5px }
  cover-title-latin: { fontFamily: "Gill Sans Bold (GillSans-Bold, preinstalled on iOS)", fontSize: 38px, lineHeight: 1.0 }
  cover-title-cjk: { fontFamily: "PingFang SC", fontWeight: 700, fontSize: 30–32px, lineHeight: 1.35 }
  row-title-latin: { fontFamily: "GillSans-SemiBold", fontSize: 19px }
  caps-label: { fontFamily: "GillSans-SemiBold", fontSize: 11px, letterSpacing: 2.2px, case: UPPER }
  figure: { fontFamily: "Baskerville-Bold (preinstalled on iOS)", fontSize: 24–38px, lineHeight: 1.0 }
  figure-sub: { fontFamily: "Baskerville / Baskerville-SemiBold", fontSize: 12–24px }
  book-no: { fontFamily: "Baskerville-Italic", fontSize: 15–24px }
  body: { fontFamily: "PingFang SC", fontWeight: 400, fontSize: 15px, lineHeight: 1.55 }
  blurb: { fontFamily: "PingFang SC", fontWeight: 300, fontSize: 19px, lineHeight: 1.6 }
  label: { fontFamily: "PingFang SC", fontWeight: 600, fontSize: 12.5px, letterSpacing: 0, color: orange-deep }
rounded:
  everything: 0px
  cartouche: "Horizontal ellipse (Ellipse), the only curve"
---

# Penguin Classics · Three-Band Cover (v3)

> An independent design language study, inspired by Penguin Classics, Edward Young's three-band cover of 1935, and Jan Tschichold's *Penguin Composition Rules* of 1946–49. This document names only font families and system substitutes: Gill Sans, Baskerville, and PingFang SC are all preinstalled on iOS, and **no font files are bundled**. The interface never draws the penguin mark and never uses official cover illustration or photography.

## 1. Soul: What Stays Recognizable with the Logo Covered

1. **Three bands, top and bottom equal in height.** One solid color band, one white band, and one more band of the same color and height. This proportion carries most of the recognition: the top and bottom bands must be equally thick, and the white band in the middle is the widest.
2. **Color is category.** Orange = fiction, green = crime, blue = Pelican non-fiction, cerise = travel, purple = essays. Readers know the category from the color alone.
3. **The horizontal-ellipse cartouche.** A white horizontal ellipse sits at the center of the color band and holds the publisher's name. It is the only curve in the entire system.
4. **Two typefaces, two jobs.** Covers use a humanist sans (Gill Sans); inner pages and numerals use an old-style serif (Baskerville). In the app: Latin titles and uppercase labels are set in Gill, and **every numeral is set in Baskerville**.
5. **Book numbers.** Every Penguin has a number, and the sense of order comes from it. A leaderboard rank is a book number, set in Baskerville Italic as *No. 1*.
6. **Paper, not screen.** Paper tones, ink black, 0.75pt rules. No shadows, frosted glass, gradients, or rounded cards.

## 2. Translation: An App with No Hero Imagery, Only Text and Data

- **The top of every screen is a cover.** Masthead = the upper color band (the status bar lives inside it); title band = the white band; price band = the lower color band. On the leaderboard screen the lead entry grows directly out of the masthead. **Do not build a separate card with its own color bands**: a card that carries its own bands puts four blocks of orange on one screen.
- **The bottom tab bar is the back-cover band.** A solid orange band with text only and no icons. The selected item sits on a white horizontal ellipse with deep-orange text, so it reads as a cartouche on the band. Every screen is therefore orange / white / orange.
- **The multiplier is the price tag.** `×489` is set in Baskerville Bold inside the white ellipse on the price band, like the "6d" in the corner of an old cover.
- **The app icon is an illustration tipped into the book.** Square corners, a 0.5pt ink frame, placed immediately left of the title, and roughly as tall as the title's letter height.
- **Band color follows the segment.** Feed = orange, Apps = green, GitHub = blue, Chrome Extensions = cerise, Web = purple. Switching segments recolors the masthead, the price band, and the tab band together. The segment bar draws a 3pt color bar under the selected item only. **Never draw a five-color rainbow.**

## 3. Layout

- Horizontal margins are 20pt (28pt for the bookplate and row items).
- Every band boundary gets a 0.75pt ink rule; entries are separated by a 0.5pt hairline; no other dividing device is used.
- The cover area is centered. The list area is left-aligned, with the book number in its own column on the left.
- Tracking is applied only to uppercase Latin letters (2.2pt) and the cartouche (1.5pt). **Lines that contain numerals get no tracking**: Gill's "1" has no flag, so a spaced-out "11" reads as "I I".
- The small text under the masthead is always a publication dateline, such as "25 November · Wednesday · 24 entries". On the detail screen it becomes the source. Never invent a slogan.
- Empty space needs an identity. The space at the bottom of a page holds the colophon; it should never read as "nothing more here".

## 4. Components

| Component | Spec |
|---|---|
| Masthead | Orange ground, including the status bar; a white horizontal-ellipse cartouche at center (PingFang SC 17 Semibold, deep-orange text) with a 30pt white hairline on each side; a dateline below; a 0.75pt ink rule along the bottom edge |
| TitleBand | White ground; a line reading "*No. 1* · GOOGLE PLAY" at the top; the icon side by side with the title in Gill Bold 38; subtitle in 16 Medium; a 36pt short rule; listing date in 12.5, secondary color |
| PriceBand | Orange ground, height ≥100pt (equal to the masthead); the multiplier in Baskerville Bold inside a white ellipse; "Daily installs" and "6 → 2,935" in Baskerville on the right; a 0.75pt ink rule along the top edge |
| CatalogueRow | Book number in Baskerville Italic (deep orange) ｜ 34pt framed icon ｜ title in Gill + subtitle + two lines of rationale ｜ multiplier in Baskerville Bold on the right, with a from → to line beneath |
| TabBand | Orange ground, text only (PingFang SC 15 Semibold, tracking 2); the selected item is a white ellipse; an ink rule along the top edge |
| TypeBars | 14 vertical ink bars like a row of metal type, with the current day's bar in orange; an ink baseline beneath; only the first and last values are labeled |
| Blurb | An orange Baskerville opening quotation mark (“) hung on the left; body text in PingFang SC Light 19 |
| Section | A deep-orange PingFang SC 12.5 Semibold label, followed by a hairline running to the right edge |
| Bookplate | Double-rule frame (outer 1.5 / inner 0.75, gap 4); EX LIBRIS in capitals; "This book belongs to" in PingFang SC Light 24; a single signature line; sign-in is an orange ellipse with white text |
| ColourKey | Five color bars of equal width with segment names, telling the reader that color = category |
| Colophon | A centered 36pt short rule + one line in ink + one line in the secondary color |

## 5. The Four Screens

- **boards**: masthead → lead title band → price band (the three together form one cover) → segments → ink rule → catalogue rows → tab band.
- **detail**: the masthead cartouche holds *No. 5*, with Back on the left and the source beneath → title band → price band → paper-toned inner page: the blurb (why today), a description of what the item is, and the type bars (last 14 days) → colophon.
- **ask**: the masthead carries an "Ask" cartouche → a centered headline in the middle of the white band (PingFang SC Bold 32), followed by a short rule and a subtitle → "Contents": Roman numerals I / II / III in Baskerville, with a Baskerville arrow on the right → an input row in a 0.75pt ink frame, with an orange horizontal ellipse as the send button.
- **me**: the masthead carries a "Me" cartouche → bookplate (sign-in) → contents-style row items with dot leaders (numeric values in Baskerville) → colour key → colophon.

## 6. Don't

- Rounded cards, circular buttons, drop shadows, gradients, frosted glass, system blue, or the iOS Liquid Glass tab bar.
- More than one complete three-band set on a screen, or more than three orange blocks (masthead, price band, tab band).
- Numerals set in Gill Sans, or tracking on any text that contains numerals.
- Relying on a Songti typeface: Songti SC is not preinstalled on iOS and silently falls back to PingFang SC.
- The penguin silhouette or any official logo, official cover illustration or photography, or commercial font files.

## 7. Revision History (Three Rounds of On-Device Review)

- **v1**: Introduced "the whole screen is a cover", with the lead entry as a cover card carrying its own top and bottom bands. On-device review found:
  - Four blocks of orange on one screen made it read as an "orange theme skin".
  - Gill's "1" turned ×10 into ×I0 and No. 1 into No. I.
  - Inline sparklines looked like broken baselines.
  - The five short color bars under the segments looked like candy.
  - "ASK THE LIBRARY" was invented filler copy.
  - The send button was a perfect circle.
- **v2**: The masthead became the lead entry's upper band. All numerals moved to Baskerville, with book numbers in italic. Inline sparklines were removed. Only the selected segment is colored. Tab icons were dropped, leaving text cartouches. The chart became type bars. On-device review found:
  - The price band was only half the height of the masthead, so the proportion was wrong.
  - The Songti typeface was not installed and fell back to PingFang SC.
  - Labels containing numerals were tracked out again.
  - The bottoms of the detail and "Me" screens sat empty.
- **v3**: The price band grew to ≥100pt, equal to the masthead. The blurb switched to PingFang SC Light with a hung orange Baskerville quotation mark. All labels are set at 0 tracking. Added the colophon, the colour key, and the "Contents" list on the Ask screen.
- **Known open issues in v3**:
  - The "Chrome Extensions" label in the colour key is too long and crowds "Web". Next revision: wrap it to two lines or shorten it to "Extensions".
  - There is still too much space above the Ask headline. The headline can move up to the top third of the white band.
  - On the detail screen, the colophon is cut in half by the tab band on the first screenful. The page scrolls, but it makes for a poor screenshot.
  - In the 14-day data, days near 0 render as short dashes that read like punctuation. Give every bar a 2pt minimum height and reduce its opacity.
