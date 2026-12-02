# Recipe 06: HyperFrames Storyboard Scrubber, Play Control & Constellation Canvas (Zero GSAP)

## 1. Keyboard-Accessible Storyboard Stage
```html
<section data-cowok-storyboard="hero-flow" data-hf-stage="true">
  <div data-cowok-frame="0" data-open="true">Beat 1: Capture intent</div>
  <div data-cowok-frame="50" hidden>Beat 2: Synthesize architecture</div>
  <div data-cowok-frame="100" hidden>Beat 3: Verify interactive DOM</div>
  <div class="hf-controls">
    <button type="button" data-cowok-motion="hyperframes-play" aria-pressed="false" aria-label="Play storyboard">Play</button>
    <div
      data-cowok-motion="hyperframes-scrubber"
      role="slider"
      tabindex="0"
      aria-label="Storyboard timeline"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow="0"
    ></div>
  </div>
</section>
```
- **Keyboard Parity:** `ArrowLeft` / `ArrowRight` step by `5` (or `10` with Shift), `Home` jumps to `0`, `End` jumps to `100`, `Space` (`' '` or `code === 'Space'`) and `Enter` toggle playback.
- **Reduced Motion & Print:** Under `prefers-reduced-motion: reduce` or `@media print` / `beforeprint`, playback resolves immediately to the final readable state without trapping frames at `opacity: 0`.

## 2. High-Contrast Canvas 2D Constellation (`<canvas data-cowok-motion="constellation">`)
- Pure HTML5 Canvas 2D (`requestAnimationFrame` paused on `document.hidden` and `prefers-reduced-motion: reduce`) with crisp node contrast (`alpha >= 0.80`) and clear edge strokes (`alpha >= 0.30`) without external scripts.
