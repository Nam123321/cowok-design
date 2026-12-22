---
name: mobile-ios-craft
description: Optional pack for SwiftUI, Expo, React Native, and mobile app screens enforcing safe areas, >=44pt touch targets, anti-slop craft floor, and transparent subscription paywall design.
---

# Mobile & iOS Craft Floor

Load `references/craft-floor.md` when authoring mobile app screens, onboarding flows, or subscription paywalls.

## Rules
1. Pair mobile-tagged design systems (`platforms: ["mobile"]` in `catalogs/design-systems/`) with real product IA; never drop functional features for aesthetics.
2. Always respect safe-area insets, keyboard avoidance, and `>=44x44pt` iOS / `>=48x48dp` Android touch targets.
3. Transparent paywalls only: show total renewal price clearly, offer restore purchases, and forbid fake countdowns or hidden billing.
4. Respect `prefers-reduced-motion` using `catalogs/motion-standard-core.md` and `catalogs/motion-feels.json`.
