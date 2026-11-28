# Recipe 04: Interactive Pricing Switcher & Animated Tabs (MIT Craft Pattern)

## Declarative Interactive Controls (`data-cowok-motion="pricing-toggle"` & `"tabs"`)
```html
<div data-cowok-motion="pricing-toggle">
  <button type="button" data-cowok-billing="monthly">Monthly</button>
  <button type="button" data-cowok-billing="annual" aria-pressed="true">Annual (-20%)</button>
  <span data-cowok-price data-monthly="$49" data-annual="$39">$39</span>
</div>
```
Tabs with `data-cowok-motion="tabs"`, `[data-cowok-tab="slug"]`, and `[data-cowok-panel="slug"]` toggle active views instantly in the sandbox with smooth fade/slide and zero untrusted script tags.
