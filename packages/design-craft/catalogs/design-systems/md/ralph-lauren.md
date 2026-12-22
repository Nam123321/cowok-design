# Ralph Lauren v2 · Mobile Design Language (inspired by Ralph Lauren)

> Version: final · An independent design-language study, not an official specification. Contains no commercial font files, trademark graphics (the polo player, the Polo Bear, official logos), or official photography.

## 0. The Soul in One Sentence

**A members' register bound in deep navy cloth: warm cream paper, navy ink, a single fine gold rule, and every number set as if engraved on a club honours board.**

Cover the logo and what still reads as Ralph Lauren is not two swatches of navy and cream. It is the **ceremony of East Coast old money**:
- Club and college: honours boards, membership cards, the diagonal stripe of a tie (regimental / repp stripe), crest-like roundels.
- Tailoring and cloth: the woven label (the small navy tag inside a collar), hang tags, the fine check of tweed, the gold of silk thread.
- Print: the centered masthead of a catalogue or magazine, double rules, Roman numerals, large serif figures, generous white space.

Now carry that into an app with **no hero photography, only text and data**. The place a photograph would occupy goes to **typography, hairlines, woven labels, and numbers**. The numbers are the models in this editorial.

## 1. Color (five colors: paper → surface → ink → secondary → accent)

| Role | Name | Hex | Usage |
|---|---|---|---|
| Paper | Oxford Cream | `#F3EDE0` | The global page ground. Warm, not yellow. Never swap it for pure white |
| Surface | Vellum | `#FBF8F1` | Cards and register rows. One step lighter than the paper, defined by hairlines rather than shadows |
| Ink | Polo Navy | `#0E2340` | All headings, primary body text, primary buttons, and the full-page ground of the Ask screen |
| Secondary | Tweed Grey | `#5D584D` | Secondary text (≥ 5:1 on the cream ground) |
| Accent | Club Claret | `#7A1F2B` | Reserved for the growth multiple and the rare current state. ≤ 3 instances per screen |

Auxiliary color (outside the five): **Crest Gold `#A88A4A`**, used only for 0.5–1 pt hairlines, roundel strokes, and a single line within the stripe. Gold is **never a text color** (insufficient contrast on cream).

Prohibited: gradients, glassmorphism, colored shadows, a sixth color, saturated blue.

## 2. Typography (family names and system substitutes only)

| Use | Brand character | Available iOS system substitute |
|---|---|---|
| Large numerals, Latin mastheads | Classical Didone / modern serif | **Bodoni 72** (`BodoniSvtyTwoITCTT-Book/-Bold`) |
| Latin small-cap labels | Engraved small capitals | **Bodoni 72 Smallcaps** (`BodoniSvtyTwoSCITCTT-Book`), tracking +2~3 |
| Latin italic asides | Epistolary italic | **Baskerville Italic** |
| Chinese (CJK) text | A Songti-style serif is ideal, but the iOS Simulator does not ship one | **PingFang SC**: Semibold for headings, Regular for body, never Heavy |

Suggested open-source substitutes (for web and Android): Libre Bodoni, Libre Baskerville, Source Han Serif / Noto Serif SC.

Rules:
- CJK headings ≤ 30pt with a line height of 1.3. CJK body text takes no added tracking. **Masthead-style CJK titles (publication name, page name; ≤ 5 characters, centered) use Medium + tracking +4.** Semibold with no tracking reads on cream paper as a heavy black newspaper banner, not a catalogue.
- Latin micro-labels are always small caps with tracking, and always accompany a primary-language label. They never carry information on their own.
- Numerals are always Bodoni. Tabular figures are unnecessary: Bodoni's stroke contrast is the ornament.

## 3. Signature Components (when these appear, it *is* the brand)

1. **Masthead**: Centered. A line of Latin small caps on top (e.g. "THE DAILY REGISTER"), the publication title in the middle, date and issue number below, then an **Oxford double rule** (upper rule 1.5pt, lower rule 0.5pt, 2pt gap, navy).
2. **Repp Stripe**: A navy ground carrying "stripe groups" (a 6pt claret band flanked by a 1pt gold line on each side, with ≥ 24pt of navy between groups), at a 45° diagonal, 10pt high. It appears only 1–2 times in the entire app.
   - Lesson learned: a 22pt group spacing with a single gold line reads as hazard tape or a barcode. A tie's stripe is **sparse, grouped, and given room to breathe**.
   - Never run it full-bleed. Keep it inside the margins, inset 22pt on each side, like a neatly tied ribbon. No stroked frame may overlap the ribbon.
   - **The diagonal stripe lives only on navy surfaces** (the membership card sash). Laid as a horizontal band on cream paper, it reads as hazard tape however sparse it is. Slung diagonally across a navy card, it reads as tie silk.
   - Sash geometry: width ≥ 150pt, height 20–24pt, 45°, centered 40pt inside the card's top-right corner and clipped by the card edge. The sash must **cross the corner completely**. Showing only a fragment looks like a rendering error.
   - **The sash ground must separate from the card face**: on a navy card, use a **claret-ground** sash with a gold line along its top and bottom edges, and draw the fine navy diagonal stripes inside it in the sash's own coordinate space (so they remain diagonal after rotation). Rotating a navy-ground striped band by 45° merges the ground into the card and leaves only a few floating horizontal lines, which looks like a misaligned texture.
3. **Woven Label**: A small navy block with cream small-cap lettering and a single gold "stitch" dot at each end. Used for metric names (e.g. "Daily Installs") and sources.
4. **Roman Numbering, No. I**: Leaderboard ranks are always `No. I / II / III…`, set in Bodoni. Never Arabic numerals.
5. **Framed Plate**: The app icon sits inside a "mount": a 1pt navy outer frame + 3pt of white space + the image. Square corners or a 2pt micro-radius, like a small portrait framed in a gallery.
6. **Roundel**: A double ring of fine gold line with a Roman numeral or a single character at the center. Appears only on the Me screen and in the footer.
7. **Pinstripe Chart** (replaces the line chart): Trends are always drawn as evenly spaced thin vertical bars (bar width 2–3pt, like suit pinstripes) on a **logarithmic scale**, the last bar claret and the rest navy. A linear line chart on data such as 6→2,935 is a flat line hugging the floor with a needle at the end, leaving 80pt of dead space in the headline card.
8. **Rosette** (borrowed from equestrian ribbons): On the detail screen, the multiple sits inside a claret roundel with two swallowtail streamers, its numerals in cream Bodoni. It appears exactly once in the app. Leave ≥ 16pt between the lower edge of the streamers and the content below, so the streamers never stab into the pinstripe chart.
9. **Ribbon Marker**: A claret ribbon hangs from the top edge of the home screen's headline card, ending in a swallowtail cut (the same geometry as the Rosette streamers), 14pt wide and 40pt long, like the bookmark in a hardbound book. It replaces the horizontal stripe band on the home screen and is the home screen's only ceremonial element.

## 4. Layout and Proportion

- Horizontal page margins of 22pt. A catalogue-style **centered masthead**, with the content area left-aligned.
- Hierarchy comes from **type size and hairlines**, not card shadows. Shadows are disabled globally.
- Cards are square-cornered (0–2pt radius). A radius greater than 4pt is not Ralph Lauren.
- One "hero number" per screen, set at 56–76pt Bodoni. All other numbers ≤ 22pt. Bodoni carries a very tall line box at large sizes, so tighten the hero number by -8pt above and below. Otherwise a gap opens between the number and the chart beneath it.
- Rules: dividers are 0.5pt navy at 20% opacity, emphasis is 1pt navy, ornament is 0.75pt gold.

## 5. Four Screens

### boards (Leaderboard)
Masthead → category bar (centered, small-cap-style labels, with the current item underlined by a fine navy rule) → **No. I headline card** (the entry with the highest multiple: a Ribbon Marker hanging from the top edge, a Woven Label, the hero number ×489, a 14-day Pinstripe Chart, the title, and a one-line "why") → **register list** No. II–VI (Roman numeral / Framed Plate icon / title and source / Bodoni multiple at right).

### detail (Detail)
Top bar with "‹ Boards" and a centered small-cap title. Header: a large Framed Plate icon + source Woven Label + the name (the text before the colon) in large type + the subtitle (the text after the colon). **Immediately below sits a three-column "hang-tag spec strip"** (source / listed / metric, separated by thin vertical rules, with Latin small-cap labels above their values). A fact table at the very bottom of the page gets covered by the primary button, leaving only one row visible. Hero: `3 → 31` as a large left-aligned number, with the Rosette `×10` at its right (not floating alone in the center). A Pinstripe Chart for the trend. Two body paragraphs, each with a paired subhead: "Origin / Why now" and "Object / What it is". A navy primary button at the bottom.

### ask (Ask)
**The entire page is navy**, like opening the cloth cover of a hardbound book. **The status bar must switch to light content** (black text on navy is a hard failure). The title sits inside an "Ex Libris" bookplate frame of double gold rules, **centered**: a bookplate is a symmetrical ceremonial object, and left-aligned it reads as an ordinary card. Suggestions **do not use stroked boxes** (three outlined boxes make a generic dark-mode template). Set them as register rows instead: a gold Roman numeral + cream text + a fine gold divider. **The suggestion register sits directly above the input bar, in the thumb zone of the lower half of the screen.** The bookplate is **vertically centered** between the top bar and the register, with the empty space split evenly above and below. Space pooled beneath the register, or pooled entirely beneath the bookplate, is a dead zone either way. A cream input bar sits at the bottom. On navy, gold may be used for large numerals and numbering (≥ 18pt, contrast ≈ 4.6:1), but still never for body text.

### me (Me)
**Membership card**: a navy card face, a fine gold frame, **a striped sash slung across the top-right corner (clipped by the card edge)**, a Roundel, "Member · Not signed in", and a sign-in button. A horizontal band across the top gets overrun by the gold frame and leaves 70pt of emptiness in the middle of the card. Instead, sling the sash across the corner, place the Roundel at top left, keep the information compact, and hold the card height ≤ 190. **Never fabricate a membership number** ("No. 0000" is fake data). Keep only "Since MMXXVI". Register-style settings rows follow below. The footer does not repeat the Roundel (the card already has one). It uses only a short gold rule + the app title + Est.

## 6. Motion and Touch (descriptive)
A page-turn fade-in of 0.25s. On press, the card ground shifts from Vellum to Cream, with no scaling and no bounce. Old money doesn't bounce.

## 7. Anti-Patterns
- ❌ Placing the polo player, the bear, or official logos in the interface.
- ❌ Large-radius white cards with shadows (the generic AI template).
- ❌ Gold text, gold gradients, "luxury black and gold".
- ❌ Stripes across the full screen. The stripe is a tie, not a tablecloth. No horizontal striped bands on cream paper either (they read as hazard tape).
- ❌ Repeating the same ceremonial element on one screen (two roundels, two ribbons). Each screen gets at most one primary and one supporting ceremonial element.
- ❌ Emoji, or SF Symbols with multicolor fills.

## 8. Evolution Notes
- **First refinement**: the masthead title moved to Medium with tracking; the stripe became sparse stripe groups; the trend became a logarithmic Pinstripe Chart; the Rosette was added; the detail fact table moved up to become the hang-tag spec strip; the Ask screen gained a light status bar, register rows in place of outlined cards, and the bookplate frame; the membership card adopted the corner sash.
- **Second refinement**: the stripe left the cream pages, remaining only on the navy membership card with corrected sash geometry; the home screen gained the Ribbon Marker; the hero number's line box was tightened; the Rosette was given clearance; the Ask bookplate was centered and the suggestions moved down into the thumb zone; the membership card dropped the fake member number and the footer dropped the duplicate Roundel. A final review added two more corrections (the claret-ground sash and the vertically centered bookplate) before the specification was finalized.
