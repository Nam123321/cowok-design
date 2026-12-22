# Mobile Craft Floor (MIT-Adapted)

*Adapted under MIT from `komako-workshop/stringers` (`a15c61f7`). User briefs and confirmed `DESIGN.md` override defaults — except items marked **Hard Ban**.*

## Verify
1. **Product over skin:** Preserve scannable lists, forms, and dashboards. Never invent fake metrics or remove core actions.
2. **Token discipline:** Pull all colors, surfaces, radii, and type scales from centralized semantic tokens (`DESIGN.md`). Support Light/Dark cleanly when requested.
3. **Mobile boundaries:** Respect safe-area insets, keyboard avoidance, and bottom pinned bars. Touch targets `>= 44×44pt` (iOS) / `>= 48×48dp` (Android).
4. **Contrast & crisp icons:** Body text `>= 4.5:1`, large text/icons `>= 3:1`. Use one consistent outline icon family; never use emoji as UI icons.
5. **Real states & copy restraint:** Provide realistic sample data and explicit `DEFAULT`, `LOADING`, `EMPTY`, and `ERROR` states. Keep captions concise.

## Hard Bans (never ship)
- Nested card boxes (cards inside cards).
- Small white text (`< 17pt`) on bright/saturated fills.
- Decorative crown / diamond / sparkle clichés to signal "Pro".
- Fake urgency countdowns, fabricated ratings/user counts, or hidden paywall renewal prices.

## Lazy Defaults (refuse unless explicitly requested)
- Generic blue→purple decorative gradients.
- Colored rounded-square icon tiles on every list row.
- Repeating identical icon + title + subtitle SaaS cards on mobile screens.
- Decorative progress rings or eyebrow micro-labels stacked above every heading.
- Identical corner radii on every chip, button, and container.
