---
name: leica-v2
version: 3
source: "The Leica camera body (M-series black-paint top plate, leatherette covering, chrome shutter button, lens front-ring engraving, focus and depth-of-field scales, rangefinder bright-line frames, and the red in-viewfinder metering LED), the Leica M Monochrom product line, the technical data pages on leica-camera.com, and the brand guide at brandguide.leica-camera.com (Leica Camera Red spot color, Corporate S typeface)"
appearance: dark
---

# Leica · Mobile Design Specification

An independent design-language study, inspired by Leica. It contains no commercial font files and does not use the Leica wordmark.

## 0. In One Sentence
**Build the phone as if it were an M: a smooth black-paint top plate over a grained leatherette body, white-paint engraving, a monochrome world in which only the subject inside the frame has color, and exactly one red dot per screen.**

## 1. What Makes It Recognizably Leica (in order of importance)
1. **Body construction**: the upper part of every screen is the "top plate" (smooth black paint, with a chamfer highlight along its bottom edge); the lower part is the "leatherette" (grained). It is never a flat dark background.
2. **Scales, not charts**: the focus-distance scale on a lens (logarithmic: 1 · 10 · 100 · 1K), depth-of-field brackets, fine tick marks with small numerals. All data should look like a scale engraved in metal.
3. **Monochrom**: every app icon except the subject inside the frame is desaturated to black and white. This is a product line Leica actually makes, not a filter gimmick.
4. **Rangefinder bright-line frame**: four white L-shaped corners frame the single subject on the screen, with a small number engraved at the top left (like the 35 / 50 frames in the viewfinder).
5. **One red dot**: exactly one area of pure red per screen, placed on "the identity of this screen" (before the app name in the masthead; on today's tick in the detail view). It is never a button color, a badge, or an unread indicator.
6. **Lens front ring**: circular engraving (product name · specification · serial number) surrounding glass with coating reflections, used as the identity avatar on the Profile screen.

## 2. Color
| token | value | usage |
|---|---|---|
| leather | #0B0B0B | Base color of the leatherette body, with grain layered on top |
| paint-hi / paint | #1A1A1A / #101010 | Top-plate black paint: a vertical sheen from top to bottom; must be distinguishable from the leatherette at a glance |
| chamfer | #3A3A38 | 1pt chamfer highlight along the bottom edge of the top plate |
| rule | #262626 | Hairlines |
| engrave | #ECEBE6 | White-paint engraving (slightly warm; never pure white) |
| engrave-2 | #9A9A94 | Secondary |
| engrave-3 | #5E5E59 | Labels, unselected states, fine scale ticks |
| chrome-hi / chrome-lo | #EDEDEA / #7E7E7A | Chrome: shutter button, front ring |
| coating | #3B2C6B → #1D4A3E | Lens-coating reflection; appears only inside the front-ring glass |
| red | #E3061A | The red dot; one per screen |

## 3. Typography
- CJK text: PingFang SC. Light for large titles, Regular for body; nothing heavier than Regular (no Semibold or above).
- Numerals: **Avenir Next Condensed** (bundled with iOS). The numerals on lenses and dials are narrow. UltraLight for large readouts; Regular 9–11pt for scale numerals.
- Small Latin labels: Helvetica Neue Medium, all caps, tracking +1.6 (a neutral, German-flavored stand-in for the brand guide's Corporate S).
- For the multiplier "×", see "Multiplier readout" in §4.
- Reference font family names only, and use only fonts bundled with iOS; do not package or distribute any commercial font files. Substitutes on other platforms: Avenir Next Condensed → Barlow Condensed / Roboto Condensed (open source); Helvetica Neue → Inter / Roboto; PingFang → Noto Sans SC / Source Han Sans.

## 4. Signature Components
- **Top plate**: a vertical paint-hi → paint gradient (the sheen of black paint) that also fills the top safe area. The bottom edge is 1pt chamfer + 1pt pure black, like the seam between the top plate and the body. The bottom tab bar is its symmetrical counterpart, the "base plate".
- **Leatherette**: leather plus two layers of random grain (light 4% / dark 50%), grain size 0.6–1.6pt. The texture should be visible to the naked eye at 1x without interfering with text.
- **Distance scale (logarithmic)**: major ticks at 1 · 10 · 100 · 1K · 10K carry numerals, with fine ticks for 2–9 in between. A 2pt "depth-of-field bracket" spans start to end, with a 7pt short tick hanging down at each end. All apps share the same 1–10K scale, so the position and length of the bracket are directly comparable (one app may span 6 to 2,935 while another covers only 3 → 31).
- **14-day tick row**: used on the detail screen. 1pt vertical lines, with today's line the brightest; the red dot sits beneath it.
- **Bright-line frame**: as described above. L-corners 18pt, line width 1pt, engrave at 70%. **The frame holds the complete "subject": icon + name + multiplier + scale.** The top entry of the ranking and the detail screen use the same subject component; never frame only a number or a lone icon.
- **Multiplier readout**: the "×" is 0.6 times the numeral size, in engrave-2, top-aligned with the numerals (like the 1: prefix on a lens). At no size may it shrink until it reads as a gray dot.
- **Rangefinder patch**: the slightly warm bright patch at the center of the viewfinder. **No stroke** (a 0.5pt border in an earlier pass made it look like an image placeholder that had failed to load). Use only a warm-white 7% fill with a 6pt blurred edge, and faintly overlay a double image of the screen's title glyph offset by 3pt, like an out-of-focus ghost.
- **Front-ring engraving**: one line on the upper arc (app title · maker name) and one line on the lower arc, set upright and readable (version · Nr.), each spanning no more than 140°. Latin glyph advance is calculated at 0.6em, periods at 0.3em (0.72em in an earlier pass was too loose and looked like a typewriter). The outer edge carries a ring of 0.5pt radial knurling (the grip pattern of a focus ring).
- **Shutter button**: chrome outer ring + recessed chrome face + two fine thread lines + a dark cable-release socket at the center. The arrow is engraved inside the socket (dark socket, thin white arrow), not placed on the outer face of the button. No red.
- **Buttons**: square corners, 1pt engrave stroke + engrave text + a thin arrow "→" on the right (like the text links on the official website). The solid white bar from the previous version looked too much like a template and is prohibited; pill shapes are prohibited.

## 5. Screens
- **Ranking**: the top plate holds the masthead (red dot + app title, date, Nr. 024) and the category dial (selected item in white text with a 1pt white line beneath). On the leatherette: the bright-line-framed subject (Nr.1: color icon + name + ×489 + distance scale), followed by rows 2–6 with black-and-white icons, and on the right the multiplier and a small "start → end" caption.
- **Detail**: the top plate holds Back, the source, and Nr. 5/6. The subject sits inside the bright-line frame (color icon + name + purpose on one line; beneath it the multiplier and start/end values; beneath that the 14-day tick row + red dot + distance scale). Below come two paragraphs of body text and a Technische Daten specification table. The name is not repeated outside the frame.
- **Ask**: looking through the viewfinder. Beneath the top plate, a large bright-line frame fills the upper half of the screen, with the large title inside it and, along the bottom of the frame, a single line styled like the viewfinder's information readout (the Ask subtitle). Outside the frame are three suggestions numbered 01/02/03, and at the very bottom the input row + shutter button, separated by a 12pt gap and not sharing a single line. In the previous version, 40% of the upper half was empty; that was the most serious problem of that round.
- **Profile**: the lens front ring serves as the avatar (diameter 250, engraving on the upper and lower arcs + knurling), followed by the sign-in note + outlined button and the settings rows, each row ending in a thin "›". The whole group is vertically centered between the top plate and the footer; do not pile 300pt of empty space beneath the settings rows.

## 6. Prohibited
Pill buttons, rounded cards with shadows, colored tags, red buttons, unread red dots, gradient backgrounds (chrome and lens coating excepted), emoji.

## 7. Typesetting Details (from visual review)
- When CJK text is mixed with condensed numerals, set the numerals +1pt. Numerals in a date may use the condensed face, but "Google Play" in the specification table must not (Latin words use the system font); only numerals, × and → use the condensed face.
- Scale numerals are 10pt engrave-3, in the same color family as the ticks; readout numerals are always two levels brighter than labels.

## 8. Known Open Issues
- Color icons remain the only "foreign color": Monochrom solves only the list, and a white-background app icon in the framed subject is still glaring against the black body. Worth trying: a 1pt chrome border around the subject icon, or 92% brightness.
- Dark only. There is no "silver body" version for the system light mode (Leica's silver top plate + black leatherette is a natural light scheme).
- The category dial is still an ordinary text tab; it has not been made into a true shutter-speed dial (untested; if built, the selected indicator may only be a white line, never red, or it breaks the one-red-dot-per-screen rule).

## 9. Evolution
- v1 → v2: v1 was merely a clean dark template in which only the bright-line frame and the red dot remained of Leica. Added the body construction (top plate / leatherette), the logarithmic distance scale, Monochrom desaturation, the lens front ring, and the cable-release socket; moved the red dot from the "record button" to the identity position; switched numerals to a condensed face.
- v2 → v3: added the black-paint sheen to the top plate; the bright-line frame now consistently holds the "subject" (on the detail screen, the icon and multiplier are no longer half a screen apart); reworked the Ask screen as a viewfinder; moved the shutter-button arrow into the socket; split the front-ring engraving into upper and lower arcs + knurling; changed sign-in to an outlined button; enlarged and top-aligned the multiplier ×; Latin words no longer use the condensed face.
- Minor fixes within v3: removed the stroke from the rangefinder patch in favor of a soft glow + double image; tightened the Latin letterspacing on the front ring; vertically centered the Profile screen content as a whole and enlarged the lens to 250.
