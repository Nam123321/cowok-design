# Recipe 04: Interactive Pricing Switcher, Modals & Animated Tabs (Pure CSS/DOM Craft)

## Declarative Interactive Controls (`data-cowok-motion="pricing-toggle"`, `"tabs"`, `"modal-open"`)

### 1. Pricing Toggle + Billing Labels
```html
<div data-cowok-motion="pricing-toggle" data-annual="true">
  <button type="button" data-cowok-billing="monthly" aria-pressed="false">Monthly</button>
  <button type="button" data-cowok-billing="annual" aria-pressed="true">Annual (-20%)</button>
  <span data-cowok-billing-label data-cowok-label-monthly="Billed monthly" data-cowok-label-annual="Billed annually">Billed annually</span>
  <span data-cowok-price data-cowok-price-monthly="$49" data-cowok-price-annual="$39">$39</span>
</div>
```

### 2. Paired Tabs
Every `[data-cowok-tab="<key>"]` inside `[data-cowok-motion="tabs"]` must pair with `[data-cowok-tab-panel="<key>"]` (or `[data-cowok-panel="<key>"]`). Inactive panels remain accessible in `@media print`.

### 3. Paired Modals
Every `[data-cowok-modal-open="<id>"]` (with optional `data-cowok-motion="modal-open"`) must pair with `[data-cowok-modal="<id>"]` containing a close button (`[data-cowok-modal-close]` or `[data-cowok-motion="modal-close"]`). Escape key and backdrop clicks close the dialog cleanly.
