# Ace Hotel v2 · Portland Vintage Industrial × Typewriter and Vinyl

> An independent design language study, inspired by Ace Hotel (Portland). It describes only mood, proportion, type families, and open-source or system substitutes. It ships no commercial font files and uses no Ace Hotel trademarks, logos, official photography, murals, or artists' work.
> Version: v3.1 (finalized after the third design review; see "Evolution" at the end for changes by version)

## 0. Soul (in one sentence)

**A cream registration card typed at the front desk, a red rubber stamp pressed on top of it, and a metal key tag with a die-stamped number.**

Cover the logo and it still reads as Ace, because three things hold at once:
1. **Paper, not screen**: a wool-cream paper ground and carbon-black ink. The type is *struck* onto the page, not rendered.
2. **Die-stamped numbering**: room numbers, key tags, hand-stamped metal signage. The numerals are narrow, hard, and tall.
3. **A little disorder**: the rubber stamp sits 3° off, the ink is uneven, a vinyl record rests in the corner. A restrained, offhand quality, not a distress filter.

## 1. From Object to Screen

| Physical object (Ace Portland) | On-screen counterpart |
|---|---|
| Front-desk register, typewritten notes | All metadata set in a typewriter face: key on the left, value on the right, dot leaders between |
| Vintage key tag | Rank / number sits inside a dark rounded key tag with a punched hole |
| Rubber stamp (red ink) | The single most important number of the day (the multiple) is struck as a red stamp: double-rule frame, rotated −4°, ink at 90% |
| The in-room turntable and vinyl | The leaderboard is the track listing on the back of a record: SIDE A, A1–A6; the footer is a vinyl center label |
| Black-and-white photobooth prints | Every app icon is desaturated to black and white and framed as a white-bordered print |
| Die-stamped metal signage | Large headings and large numerals use a bold condensed face, uppercase with opened tracking |

## 2. Color (Light)

| Role | Hex | Notes |
|---|---|---|
| Ground · wool-cream paper | `#EDE6D6` | Full screen, with a very faint paper-grain noise |
| Surface · registration card | `#F7F2E6` | Cards sit one step brighter than the ground, with a 1px carbon-black hairline frame and no shadow |
| Text · carbon-black ink | `#1E1B17` | Body text, large headings |
| Secondary · ribbon gray | `#6B6457` | Typewriter captions and labels (≥ 5:1 on cream) |
| Accent · stamp red | `#B23A26` | The only accent; reserved for the stamp and one state |
| Oak | `#8A6A45` | Used very sparingly: vinyl label / key tag grommet ring |
| Wool mustard | `#C8922E` | Appears **only** in the blanket stripe |
| Pine green | `#2F4A3A` | Appears **only** in the blanket stripe |

Rules: red appears ≤ 2 times per screen. No gradients, no frosted glass, no soft shadows. Mustard and pine green live in exactly one component, the blanket stripe. Anywhere else, they turn the design into a reskin.

## 3. Typography (All System Fonts)

- **Typewriter layer** (metadata, Latin labels, dates, key–value pairs): American Typewriter (Regular / Semibold). Open-source substitutes: Special Elite, Courier Prime.
- **Stamped layer** (large numerals, key tag numbers, English masthead): DIN Condensed Bold, tracking +1. Open-source substitutes: Oswald, Barlow Condensed.
- **Chinese text**: PingFang SC. Semibold for headings, Regular for body; Chinese text is never distressed. Open-source substitute: Source Han Sans.
- English masthead text is all caps with tracking +3; Chinese text takes no added tracking.

## 4. Signature Components

- **RegisterCard**: cream-white surface, 1px carbon-black frame, a small typewriter label in the top-left corner (e.g. `NO. 01`).
- **KeyTag**: a carbon-black rounded rectangle (portrait, 44×60) with a cream punched hole at the top and a DIN number at the center.
- **Stamp**: a red double-rule rounded frame with a large DIN numeral, rotated −4°, opacity 0.9.
- **Leader**: key ······ value.
- **Print**: desaturated icon + 3pt white border + 1px hairline.
- **Tracklist**: A1 / A2… + title + leader + multiple.

## 5. The Four Screens (v3.1 Final)

- **boards**: stacked masthead (the app title + `APP NAME · DAILY REGISTER` | vertical rule | `NO.24` + date) → blanket stripe (its only appearance in the entire app) → typewriter segmented control (selected segment: black fill, cream text) → headline register card: key tag `ROOM 01` + the brand name die-stamped in DIN capitals + a one-line description, `6 → 2,935` set beside a 28pt log bar chart, and a single "why" line; a red `×489` stamp struck across the card's top-right border. → `SIDE A · BY MULTIPLE · 5 TRACKS` tracklist: A2–A6, each with a print icon + stamped brand name + description + a typewriter line stating the metric basis, and the DIN multiple on the right. The first screen shows A2–A5.
- **detail**: `← Boards` / `SIDE A · A5` typewriter row → key tag `ROOM 05` + brand name + description → register card (print + `3 → 31` + 64pt log bar chart + three leader rows for source / listing date / statistics; stamp struck across the border) → 01 Why it's rising / 02 What it is → black "View source · GOOGLE PLAY →" button.
- **ask**: `To the Front Desk · FRONT DESK` / `24 HRS` → three-line heavyweight heading + typewriter subheading → one full index card with a red margin rule: MEMO header, suggestions 01–03, blank ruled lines, and input row 04 (placeholder + typewriter cursor + a red-framed "SEND" stamp). The card runs all the way down to the bottom bar.
- **me**: `Guest · GUEST` / `CHECK-IN` → guest registration card (key tag `ROOM 00` + sign-in + phone number + verification code + red arrow) → register leader rows 01–03 → vinyl sleeve (the app title stacked across three lines + `SIDE A · 33⅓` + footer), with the record tilted 8° and sliding out, center label `APP NAME / 1.0.1 · A`.
- **Bottom bar (shared across three screens)**: an oak rail beneath a double header rule, with three small key tags hanging from it; the selected tag is solid carbon black.

## 4b. Added in v2 (from the first design review)

- **Split the brand name from the description**: list titles typically take the form "Brand name: description". Set the brand name before the colon in stamped DIN capitals, like a room door plate, and demote the description after the colon to a single supporting line. List items no longer truncate with "…", and each entry reads as a hanging door plate.
- **BlanketBand**: a set of horizontal stripes in black / red / mustard / pine green on the cream ground (ratio 6:2:3:2:6), 14pt tall. It appears **exactly once in the entire app, beneath the leaderboard masthead**. It is the source of warmth, not decorative trim.
- **Log-scale ink bars**: multiples routinely reach ×489, and a linear bar chart collapses into "13 flat lines + 1 red bar", a dead chart. All bar charts use a log scale, marked with a "LOG" corner label. The last bar (today) is red; the rest are carbon black.
- **The stamp must cross the line**: the stamp must be struck across the card's border, half inside and half outside, as if it were really pressed there. Seated neatly inside the card, it is just a red-outlined button.
- **Prints need paper tone**: after desaturating the icon, multiply a cream layer over it so white becomes aged photo-paper white, and use a 4pt white border. Otherwise an app icon with a pure white background becomes a blank square.
- **Key tags carry a room number**: a key tag always shows a small "ROOM" label plus a two-digit DIN number (signed out = `00`). Never place a lone symbol on it; a bare "—" reads as a phone icon.
- **The record goes in a sleeve**: the vinyl must not float alone on the page, where it looks like clip art. It slides 1/3 of the way out of a square paper sleeve, and the sleeve carries typewritten information.
- **Masthead = stacked nameplate**: the app title on the left, the date / issue number stacked in DIN on the right, a vertical rule between them. Do not set one oversized single-line title; that is the AI-template look.
- Leave no large dead white areas: on ask, the suggestion card follows the heading directly; on me, the sleeve fills the middle of the screen.

## 4c. Added in v3 (from the second design review)

- **First-screen density**: the leaderboard's headline card is ≤ 40% of screen height, and the first screen must show tracks A2–A4 in full. The bar chart in the headline card is ≤ 32pt tall; it only has to show that the item came out of nowhere, and it does not need to be read for values. The headline card no longer carries a separate print icon. The key tag is already its visual anchor, and two square anchors in one card compete.
- **Say each thing once**: the register on the detail screen lists only what the numbers area does not (source, listing date, statistical basis). It does not repeat "daily installs" or "peak 31".
- **Bottom bar = front-desk key rack**: the three destinations are three small key tags hanging beneath a thin rail. The selected tag is solid carbon black with cream text; unselected tags are hollow with a 1px stroke. Along the top edge runs a double rule, 2pt thick plus 0.5pt thin, like the header rule on hotel stationery. It is no longer a generic "number + label" tab bar.
- **Ask = one full index card**: suggestions and input share a single ruled card with a red margin rule. Three typed suggestions (01–03) come first, then blank ruled lines, and the final row (04) is the input row: typewriter placeholder text + a blinking typewriter cursor + a stamp-style "SEND" (red frame, rotated −3°). The card runs from below the heading down to the bottom bar, with no dead white.
- **The vinyl sleeve needs cover typography**: the sleeve front carries oversized stacked type in the manner of an Ace poster (the app title broken across three lines, carbon black, Heavy, tight leading), with `SIDE A · 33⅓` typewritten in a corner. The record's center label must carry text (APP NAME / 1.0.1), and the record is rotated 8° relative to the sleeve, as if just pulled out. The sleeve follows the settings rows directly and is not floated mid-screen with a Spacer.
- **Red audit**: each screen may use red only for the stamp (1 instance) + 1 of the following: today's bar / margin rule / send stamp / key rack selection dot.

## 4d. v3.1 Patch (from the third design review)

- **Oversized stacked type must never truncate**: all stacked sleeve / poster-style display text uses `fixedSize` and no negative line spacing (SwiftUI treats it as insufficient height and substitutes "…"). Compute container height as "font size × 1.32 × line count + the information above and below", and let the sleeve grow rather than clip. This was the cause of a stacked title line collapsing into an ellipsis in the third review.
- **The center label of a record emerging from its sleeve must be fully legible**: the record is exposed ≥ 45%, and the center label falls entirely outside the sleeve.

## 6. Don'ts

- Don't use the native iOS frosted-glass TabView appearance; the bottom bar is a thin rule on paper with typewriter labels.
- Don't use original full-color icons.
- Don't add cheap distressing such as coffee stains, torn paper, or tape.

## Evolution

- **v1 → v2** (first design review): the whole read as a "vintage newspaper / receipt template", with too few objects specific to Ace. Added the split brand name, blanket stripe, log bars, the border-crossing stamp, paper-toned prints, room-numbered key tags, the vinyl sleeve, and the stacked masthead; removed the dead white in the middle of ask and me.
- **v2 → v3** (second design review): the Ace objects held, but the headline card was too tall and the first screen showed only 2.5 tracks; the bottom bar was still a generic tab bar; ask had 400pt of dead white mid-screen; the record sleeve was empty at its center and the center label carried no text; the detail register repeated information. Added the first-screen density rule, the key-rack bottom bar, the full index card for ask (input row = row 04 on the card), oversized stacked type on the sleeve, say each thing once, and the red audit.
- **v3 → v3.1** (third design review): the first screen shows 4 tracks, and the key-rack bottom bar and the full index card both hold. The only hard defects were the stacked sleeve title on the me screen truncating to an ellipsis, and the sleeve swallowing one letter of the record's center label. Added two rules, "oversized stacked type must never truncate" and "center label fully exposed", then re-captured the screens after the fix.
