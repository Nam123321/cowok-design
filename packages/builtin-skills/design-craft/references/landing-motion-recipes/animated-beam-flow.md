# Recipe 01: Animated SVG Beam Flow (MIT Craft Pattern)

## Declarative Live Preview HTML
```html
<svg viewBox="0 0 640 220" width="100%" aria-label="Architecture Beam">
  <defs>
    <linearGradient id="beam-grad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="transparent"/>
      <stop offset="50%" stop-color="var(--action-primary, #0057FF)"/>
      <stop offset="100%" stop-color="transparent"/>
    </linearGradient>
  </defs>
  <path d="M90 110 C220 110, 220 48, 320 48 S420 110, 550 110" fill="none" stroke="var(--border-default)" stroke-width="1.5" opacity="0.5"/>
  <path d="M90 110 C220 110, 220 48, 320 48 S420 110, 550 110" fill="none" stroke="url(#beam-grad)" stroke-width="2.5" stroke-dasharray="44 180" data-cowok-motion="beam"/>
</svg>
```
## CSS Animation Fallback
`@keyframes cowokBeam { to { stroke-dashoffset: -224; } } [data-cowok-motion="beam"] { animation: cowokBeam 2.4s linear infinite; }`
