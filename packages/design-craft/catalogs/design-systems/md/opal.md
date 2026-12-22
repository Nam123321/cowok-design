# Opal — A Color-Shifting Stone in Deep-Space Black (inspired by Opal · v3)

> An independent design-language study inspired by the screen-time app Opal (opal.so / opalapp.com). No commercial font files are bundled, and no Opal logo, official gem renders, or photography are used; every gem is drawn procedurally.

## 0. Soul (in one sentence)
**A whole screen of quiet deep-space black, with a single gem giving off light.** Opal sells "taking your attention back," so the interface itself should look like attention taken back: almost nothing is lit, and the one thing that is lit is something you earned.

## 1. Observations (what stays recognizable with the logo covered)
- **Black, not gray.** The background is nearly pure black with the faintest cool violet. Cards are not "gray blocks one step lighter"; they are black glass, a touch brighter than the background, with a single highlight along the top edge.
- **The gem is the only color.** Opal's emblem is an opal: **a milky-white body set with sharp flakes of play-of-color** (pink, violet, ice blue, mint, pale gold), darkening at the edges because of its thickness. In the app, achievements are gems (milestones / gems), and during a focus session the gem glows in the Lock Screen Live Activity.
- **White capsule buttons.** The primary action is a solid white capsule with black text; the secondary action is a gray text link with no fill. On black, white is the strongest emphasis there is.
- **Numbers are very large and very thin.** Timers, scores, and time saved are set in large Thin/Light numerals; labels are small.
- **Shield-screen grammar.** Opal's most recognizable screen is the shield (the blocking screen): a gem dead center, one very large sentence that sounds like a person talking, one white capsule, and one line of gray secondary link. The subject is centered, with black left all around it.

## 2. Color
| Role | Value | Usage |
|---|---|---|
| Background · Void | `#07070A` | Full-screen background, with a very faint violet radial glow layered at the top (`#2A2140`, ≤ 30%) |
| Surface · Obsidian | `#121118` | Cards / row groups; a 0.5pt `white 10%` highlight on the top edge that fades out. No four-sided stroke |
| Text · Pearl | `#F3F1F6` | Titles, large numerals, primary button fill |
| Secondary · Smoke | `#8C8899` | Labels, captions, unselected states |
| Accent · Opal Lilac | `#B9A6FF` | The only color allowed in monochrome contexts (the small dot under the selected tab) |
| Play-of-color (gem only) | `#FF7EC8` `#9A86FF` `#55C8FF` `#5CF0B5` `#FFD36E` | The color flakes inside the gem; the gem's glow uses them at 30% |

**Rule 1 · One stone per screen.** Color comes only from the gem itself and the light at its foot. **Rings, progress indicators, and bars must never use a rainbow gradient** (lesson from v1: a rainbow ring reads as Apple's Activity rings, and Opal is lost in a second). The dial arc is pearl white, the gem rides the end of the arc, and light leaks out only from the gem.

## 3. Typography
- Latin / numerals: SF Pro Display (system); open-source alternatives Inter / Manrope. Large numerals use `.thin`, `monospacedDigit()`, tracking -1 to -2.
- **The multiplication sign `×` is set at only 45% of the numeral size, Light, top-aligned** (lesson from v1: a Thin `×` at full size looks like a cancel mark).
- Chinese: PingFang SC (system); open-source alternatives Source Han Sans / Noto Sans SC. Titles `.semibold`, body `.regular`, line spacing +5.
- Small labels: 11pt `.medium`. **Tracking is applied only to Latin letters and numerals (+1.6, uppercase); CJK labels get no tracking** (lesson from v1: a tracked CJK date label was pulled apart into scattered glyphs).
- Scale: large numerals 72–96pt / page title 30pt / statement 22–24pt / card title 16–17pt / body 15pt / labels 11–12pt.

## 4. Shape and Material
- Capsules: buttons, input fields, and segmented tracks are all Capsule. A segmented control is **one black-glass track with one white thumb**, 13pt, not a row of five large capsules.
- Card corner radius 22pt (continuous); dividers inside row groups are 0.5pt `white 6%`.
- App icons: a squircle with a 22.5% corner radius and a 0.5pt `white 12%` stroke. When a white-background icon is shown large, it must sit inside a black-glass bezel, never directly on the black background.
- Beneath the floating tab bar sits a black fade (a 130pt gradient followed by solid Void, **running all the way to the physical bottom edge of the screen**, not stopping at the safe area). Content scrolling under the tab bar must not be cut off mid-row, and no line of bright text may show through below the tab bar (lesson from the first v3 render).

## 5. Signature Components
1. **Opal Stone (the gem)**: neither a Siri bubble (v1) nor a mochi dusted with sprinkles (v2). An opal's play-of-color is **a few wide bands of color melting into one another, hidden beneath a milky layer**. Construction:
   - Silhouette: a slightly flattened pebble (width : height = 1 : 0.86).
   - Body: a milky-white radial gradient (top left `#FBF9FD` → edge `#BDB2D2`), darkening at the edge because of its thickness.
   - Play-of-color: **7–9 long, narrow bands** (length 45–75% of the gem size, width 14–24%), aligned along one shared diagonal "flow" (about -30°), blurred by 5–6% of the gem size so that neighboring bands melt together. Color weighting: ice blue, teal, and violet make up 70%; pink and gold get one band each, as the finishing spark of fire.
   - Milk haze: cover the whole stone with `white 28%`, then add a fading bloom of `white 85%` at the top left. The color must look as if it is **inside** the stone.
   - Highlights: one crisp white elliptical highlight at the top left plus one small bright point; a dark-violet inner shadow around the bottom edge; a stroke that is light on top and dark below.
   - Glow: a blurred pool of ice blue / violet light at 30% beneath it. The gem **must not extend beyond the container's inner padding**: when it sits at the end of a scale, reserve space for half its width.
2. **Tick Dial**: 60 fine ticks, with **progress expressed by lighting ticks**. Ticks already passed are Pearl 75%; ticks not yet reached are 12%. No solid arc is drawn (lesson from v2: a single complete arc still reads as an Activity ring). The gem rides on the tick ring (center radius = outer radius − 26pt) and must not push into the central text area. A large Thin numeral sits in the center. Appears only on boards.
3. **Tick Ruler**: the dial "unrolled" into a ruler. Between every two days sit 3 subdivision ticks of 4pt (white 10%); data tick heights are normalized by √ (so small values do not all hug the baseline); the last tick is Pearl, 3pt, with a small gem seated on top. Overall height ≤ 84pt, with half a gem's width reserved to the right of the ruler. Used on detail and me.
4. **Shield Statement**: one large sentence at 22–24pt (the why), left-aligned, as if someone were speaking to you; below it, one white capsule and one line of gray secondary link.
5. **White Capsule**: the solid white capsule primary button, black text at 16pt semibold, 54pt tall.
6. **Glass Tab Bar**: a floating capsule tab bar, black 60% + ultraThinMaterial; the selected item is white text with a small Lilac dot beneath it. Icons are thin-line SF Symbols (`chart.line.uptrend.xyaxis` / `sparkle` / `person`), not blocky bar charts (in v2 these smeared into "000").

## 6. Four-Screen Structure
- **boards**: date label + page title (the leaderboard name) + circular search button → segmented track → Hero: Tick Dial (lit ticks = log multiplier, the gem at the endpoint, center showing an eyebrow such as "Issue 24 · No. 1" + ×489 + from→to) + icon / name / subtitle → a row group for the other 5 ranked entries.
- **detail**: circular back / share buttons → icon (in a black-glass bezel) + name + subtitle → eyebrow "Daily installs · Google Play" → **the large numeral 31** (Thin 104pt) + a ×10 glass capsule + "from 3" → Tick Ruler (14 days, tight against the large numeral) → Shield Statement (the why, 22pt) → "What it is" (small card) → bottom white capsule + a gray secondary link, "Maybe later".
- **ask**: shield-screen grammar. Centered gem + glow → large headline (askHeadline) → subtitle → a row group of three suggestions → input capsule. The gem is at its largest on this screen (≥ 140pt); it is the "cover" of the whole app.
- **me**: page title → black-glass avatar + signed-out state + phone number + verification code → white capsule sign-in → streak card: a large Thin numeral on the left ("24 issues"), a gray "Latest issue · Nov 25" at the top right, and a Tick Ruler below (24 ticks of equal height, the gem seated on the last one) → row group → footer.

## 7. Don'ts
- No colored buttons, colored icons, or emoji.
- Play-of-color never goes on text, rings, or bars.
- No full-screen gradient backgrounds; no purple neon or cyberpunk styling; the gem must not turn into a smooth "AI orb".
- Do not pass off plain gray cards as black glass.
- Never leave a full band of empty black beneath the large numeral (lesson from the v2 detail screen): spacing between the numeral, the Tick Ruler, and the statement is ≤ 28pt, and empty black belongs only around the perimeter.

## 8. Iteration Log
- v1 → v2: the gem changed from a soft-focus bubble to "milky body + sharp color flakes + dark edge"; the rainbow ring went back to pearl white; the `×` was reduced; CJK text lost its tracking; the segmented control became a track; the detail screen moved to large numeral + tick band + Shield Statement; a black fade was added beneath the tab bar.
- v2 → v3: the gem changed from "30 color flakes" to "7–9 melting diagonal bands + milk haze"; the dial arc became lit ticks; the tick band became the Tick Ruler (subdivision ticks + √ normalization + half a gem's width reserved); the detail screen tightened the empty black between the large numeral and the Tick Ruler; the streak card on the me screen gained its top-right information; tab icons switched to thin-line symbols.
- v3 finishing: the tab bar fade now runs to the physical bottom edge; the dial's gem moved outward onto the tick ring, clear of the central eyebrow.

## 9. Known Issues (not yet verified in render)
- A white-background app icon is still slightly harsh against black. Either reduce the icon's brightness by 6% inside the black-glass bezel, or increase the bezel's inner padding.
- The 24 equal-height ticks on the me screen look like a barcode; once per-issue data exists, switch to heights based on the √ of each issue's view count.
- On boards, only the top entry has a gem. If a "gem cabinet" is built (multiple gems unlocked by milestone), only one gem may be lit per screen; the rest are dark, locked outlines.
