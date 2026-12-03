# Pixel Grid, Canvas Smoothing Lock & Step-Motion Contract

## 1. Crisp Pixel Rendering (`AC-02`)
- **SVG Pixel Grids:** Use positive integer `viewBox="0 0 16 16"` (or `32 32`, `64 64`) with `shape-rendering="crispEdges"` and integer `<rect>` coordinates.
- **CSS Pixelated Surfaces:** Apply `image-rendering: pixelated; image-rendering: crisp-edges;` to every sprite container, canvas, or sprite-sheet element.
- **Integer Scaling Only:** Never apply fractional scaling (`scale(1.5)`, `scale(2.25)`, or fractional `ctx.scale(1.2, 1.2)`). Always use integer multiples (`1`, `2`, `3`, `4`).

## 2. `<canvas>` Pixel Smoothing Lock (`AC-05`, `EC-E15-10`)
Whenever rendering sprites on a 2D `<canvas>`:

```ts
const ctx = canvas.getContext('2d');
if (ctx) {
  ctx.imageSmoothingEnabled = false;
  const scale = Math.max(1, Math.floor(targetScale));
  ctx.drawImage(spriteSheet, frameIndex * frameWidth, 0, frameWidth, frameHeight, 0, 0, frameWidth * scale, frameHeight * scale);
}
```

## 3. Stepped Frame Animation (`AC-02`)
Use `steps(N, end)` so each keyframe snaps cleanly between sprite cells without sub-pixel interpolation:

```css
.pixel-sprite {
  width: 32px;
  height: 32px;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  animation: sprite-walk 800ms steps(4, end) infinite;
}

@keyframes sprite-walk {
  from { background-position: 0 0; }
  to { background-position: -128px 0; }
}
```

## 4. `@media print` & `prefers-reduced-motion` Frame-0 Freeze (`AC-05`, `EC-E15-10`)
Always include both guards so printed PDFs and reduced-motion sessions freeze crisply at frame `0`:

```css
@media print, (prefers-reduced-motion: reduce) {
  .pixel-sprite {
    animation: none !important;
    transition: none !important;
    transform: none !important;
    background-position: 0 0 !important;
  }
}
```
