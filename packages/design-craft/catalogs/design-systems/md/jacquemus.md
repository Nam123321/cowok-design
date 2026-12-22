# Jacquemus v2 · Sunlit Provence · Extreme Scale, Minimal Whitespace

> An independent design language study, inspired by Jacquemus. This is not an official Jacquemus specification. It ships with no commercial font files and uses no official photography, logos, or copyrighted imagery.

## 0. Soul

**Provence at noon: a limewashed wall bleached by the sun, with a single object in front of it — either absurdly large or endearingly small.**

Cover the logo and it still reads as Jacquemus, because four things hold at once:

1. **Sun-bleached color.** The warm white of a limewashed wall, linen, butter yellow, lavender, Mediterranean blue. Color is what sunlight does to an object, so every hue carries a slightly faded, powdery quality.
2. **Absurd proportion.** Le Chiquito is small enough to hang from one finger; the La Bomba straw hat is large enough to hide half a person. The composition is always "one very large or very small thing + a vast amount of whitespace". Never medium.
3. **The hard shadow of noon.** At midday in the south of France, shadow edges are sharp, never blurred. The object sits on a solid-color backdrop with one crisp cast shadow beside it.
4. **The skeleton of a fashion storefront.** A centered, wide-tracked masthead wordmark. A two-column product grid where each cell is "backdrop paper + small object", with one small line for the name and one line for the "price" beneath it. A product page that runs "large image → name / price → black pill primary button → expandable + rows". Color and a yellow circle alone are not enough: without this skeleton the result is just "a minimal app that uses a yellow circle", closer to a Memphis poster than to Jacquemus.

An app has no hero photography, only text and data. So: **treat data as the "object", treat each item as the "product", and treat the page as the "wall"**. Each screen holds exactly one giant. Everything else is small and quiet.

## 1. Color

| Role | Value | Notes |
|---|---|---|
| Wall `bg` | `#F7F2E8` | Sun-bleached limewash; warm white, not pure white |
| Surface `surface` | `#FFFCF6` | Input field fill |
| Ink `ink` | `#1E1B17` | Warm black; also the primary button fill |
| Secondary `sub` | `#6E665A` | Roughly 5:1 against the wall |
| Hairline `hair` | `#E2DACB` | 0.5 pt |
| Accent `soleil` | `#F2C230` | Sun yellow: **fill only** (the sun, the selected dot, the end of a curve), never a text color |

**Vitrine colors.** Each item gets its own sheet of "product photography backdrop paper", assigned in order:
butter `#F3E3A6`, lavender `#D9D0EA`, sky `#CFE0EF`, terracotta pink `#EFD3C4`, sage `#D8DEC6`, sand `#EADFCB`.

**The primary button is a warm-black pill with white text** (the tone of a storefront's "Add to bag"), not yellow. Giving yellow to a sign-in button immediately dilutes the singularity of the sun. On any one screen, yellow may appear only on "one sun" and "one small dot".

## 2. Typography

- **Latin / numerals: Helvetica Neue** (system font). Giant numerals in UltraLight; labels in Medium, all caps, with 2–3 pt tracking. Open-source alternatives: Inter (Thin for numerals), Work Sans.
- **CJK text: PingFang SC.** Light at large sizes, Regular for body, Medium at most for emphasis; never bold. Open-source alternative: Source Han Sans Light / Regular.
- **Bimodal type scale.** Each screen has exactly one "giant" (≥ 96 pt); everything else is ≤ 17 pt.
  - Exception: on the Ask screen, the question sentence may be set at 40–46 pt Light. It is the giant of that screen. Even at 34 pt, a Light question sentence already reads as "giant" on its own.
  - Giant text must use `fixedSize(vertical)` and **must never be truncated**. A 44 pt question squeezed by the content below it collapses from three lines to two and ends in "…", which is the most serious flaw this system can produce. Reduce the whitespace or drop to 42 pt before you ever truncate the giant.
- **Masthead wordmark.** The app title, centered, PingFang Medium 13 pt with 6 pt tracking, like the brand wordmark in a storefront's top bar. Place one very small utility label on each side (date / item count).
- **Small French eyebrows.** 10 pt, all caps (LE CLASSEMENT / LA COLLECTION / LA QUESTION / MOI). They are brand voice and are not translated. French is **for eyebrows only**: never use it for buttons or for any text the user must understand in order to act. A CONNEXION button leaves users unsure what tapping it will do.

## 3. Signature Components

1. **The Giant — Le Géant.** The single oversized element on each screen, set in UltraLight. It may be slightly cropped by the screen edge.
2. **The Sun — Le Soleil.** A solid, pure-yellow circle, 240–360 pt in diameter.
   - It **must be cropped by the physical edge of the screen** (background layer with `ignoresSafeArea`). It must never be cut to a straight edge by a container or the safe area. A vertical line sliced by a frame, or a horizontal line sliced by the safe area, looks like a rendering bug.
   - The sun may only cradle the giant. It **must never overlap any small tappable text**, such as a category label. Its lower edge must end at least 24 pt above the category bar.
   - There is an upper limit too: push the sun past the top of the screen and it swallows the last character of the centered masthead. **The band between the masthead and the category bar is the sun's entire territory.** On the Boards screen, the sun is ≈ 240 pt in diameter, sits just below the masthead, enters from the right screen edge, and cradles only the last digit of the giant. Only on screens without a masthead (Ask) may the sun rise from the top-right corner of the screen.
3. **The Vitrine — La Vitrine.** A vitrine-colored block + a small centered icon + a long shadow. The icon occupies only 24–30% of the block width. At 36% the grid feels crowded and no longer reads as a small object surrounded by whitespace in a product photograph.
   - **The Long Shadow — L'Ombre Longue.** A hard shadow that merely duplicates the icon toward the lower right reads as an ordinary UI drop shadow. Use instead a **solid long shadow that drags from the object all the way toward the lower right**: join the object and its copy translated by d with tangent lines to form one continuous shape (the convex hull), filled with ink at 9–11%, no blur. d = 0.6–0.9 × the object's side length. This is low afternoon sun casting a sharp diagonal shadow on a white wall, and it is the most distinctly southern-French stroke in the whole language. Every object (icons, the avatar sun) uses the long shadow; offset hard shadows are no longer used.
4. **The Product Grid — La Grille.** A two-column grid with a 12 pt gutter. Each cell is a square vitrine with two small lines of text beneath it: the name (14 pt) and a "price line" (a multiplier, ×N, in Helvetica Light 13 pt, the same color and size tier as the name), like a product name and price on a storefront. The grid replaces the generic "icon + title + subtitle" list.
5. **The Small Tag — Le Chiquito.** An outlined pill, 18 pt tall, with 9 pt all-caps text.
6. **The Number — N°.** `N°01`, set in Helvetica Neue Light.
7. **The Expandable Rows — Les Plus.** Detail information uses storefront-style accordion rows: a 0.5 pt hairline + a small heading on the left + a thin "+" / "−" on the right. The first two rows (why it's rising / what it is) are expanded by default; the third is collapsed.
   - "+" means "expand" and nothing else. Rows that navigate elsewhere (settings on the Me screen, suggestions on the Ask screen) use a thin arrow, "→". Using "+" for navigation is semantically wrong.
8. **The Warm-Black Pill Button.** 48 pt tall, fully rounded, ink fill, white text in PingFang Medium 14 pt.
9. **Bottom navigation.** Three text-only items, with a 5 pt sun-yellow dot beneath the selected one. The background must extend to the very bottom of the screen, so scrolling content never shows through below the navigation.

## 4. Layout

- Horizontal margins of 24 pt; at least 40 pt of whitespace between sections.
- No cards, no rounded white blocks, no soft shadows. Content is written directly on the wall and separated by whitespace and 0.5 pt hairlines.
- Corner radii: icons 22%; pill buttons fully rounded; vitrines and everything else 0.

## 5. Screens

- **Boards.** Centered masthead wordmark → eyebrow LE CLASSEMENT → a sun of about 240 pt entering from the right edge below the masthead, cradling only the last digit of a giant multiplier such as ×489 → one line of small text (name · daily installs 6 → 2,935) → text-only category switcher → two-column product grid (all 6 items).
- **Detail.** The "screenshot-worthy" moment of this screen is the icon and its long shadow inside a 4:3 butter-colored vitrine. Place one line of small text ("daily installs 3 → 31") to the right of the giant multiplier to anchor it, so the right half of the screen does not sit empty. Order: back + N°01/06 → 4:3 vitrine (not square, so the information below reaches the first screenful) → name + price line on the right (daily installs 31) → description → giant multiplier (the only giant on this screen) + a thin trend line (start and end values labeled in small text, yellow dot at the end) → expandable rows (why it's rising / what it is / listing and sources).
- **Ask.** The sun rises from the top-right corner of the screen → eyebrow → question sentence at 42 pt Light (`fixedSize`, never truncated) → small explanatory text → three suggestions as hairline-separated rows → at the bottom, a white pill input field + a yellow circular send button (the send button is the only second instance of yellow permitted on this screen).
- **Me.** Do not set the screen title as a giant; it reads as a placeholder. This is the **Chiquito screen**, and it uses "tiny" instead: in the middle of a broad expanse of wall sits a small lavender vitrine holding an even smaller sun as the avatar. Below it, a "Sign in" label + a warm-black pill button reading "Phone number + verification code"; then the settings rows; then a colophon at the bottom.
  - A small sun with only an offset hard shadow looks like an avatar placeholder. Give it the long shadow and it becomes a still life. Do not invent status copy such as "Not signed in"; use only the copy the product supplies. Settings rows use "→".

## 6. Don'ts

- A truncated giant.
- A sun overlapping text.
- "Hard shadows" made by offset duplication.
- Invented interface copy.
- Gradients.
- Frosted glass.
- Large soft shadows.
- Stacked colored cards.
- Emoji.
- Bold large CJK headings.
- Sun yellow on text or buttons.
- French buttons.
- A sun cut to a straight edge by a container.
