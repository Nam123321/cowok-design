# Recipe 02: Asymmetric Bento Grid & Pointer Spotlight (MIT Craft Pattern)

## Declarative Live Preview HTML
```html
<section class="bento-grid" data-cowok-motion="stagger">
  <article class="bento-card bento-wide" data-cowok-motion="spotlight" data-cowok-delay="0">
    <h3>Live Flow Architecture</h3>
    <p>Asymmetric feature spotlight with CSS --mx / --my radial tracking driven safely by Host Bridge.</p>
  </article>
  <article class="bento-card" data-cowok-motion="spotlight" data-cowok-delay="60">
    <div class="stat-num" data-cowok-motion="counter" data-target="98.7">0</div>
    <span>Token Reduction</span>
  </article>
</section>
```
## CSS Spotlight Layer
`.bento-card { position: relative; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-default); border-radius: 16px; transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1); }`
`.bento-card::after { content: ""; position: absolute; inset: 0; pointer-events: none; background: radial-gradient(380px circle at var(--mx, 50%) var(--my, 50%), rgba(0,87,255,0.09), transparent 60%); opacity: var(--spotlight-on, 0); transition: opacity 200ms ease; }`
`.bento-card:hover { --spotlight-on: 1; transform: translateY(-2px); }`
