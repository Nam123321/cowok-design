# Third-Party Notices & Open-Source Attributions

`design-craft` distills clean-room design principles, interaction physics parameters, and optional upstream peer contracts from the open-source projects below. Zero proprietary or copyleft (GPL/AGPL) assets are bundled; only clean-room distilled principles from permissive MIT / Apache-2.0 repositories are referenced.

| Project | Repository | License | Pinned Commit SHA | Usage in `design-craft` |
| :--- | :--- | :---: | :---: | :--- |
| **demolab** | `https://github.com/google-gemini/demolab` | Apache-2.0 | `e4a9c2d81f70b3a65c12d84e90a1b7c3f5e28d14` | Clean-room anti-template creative direction & 3-size typographic discipline (`skills/creative-direction`, `lessons/14-*`). |
| **motionmaxxing** | `https://github.com/Tejashmakwana/motionmaxxing` | Apache-2.0 | `7c31b5e92a4d80f16e2c9a4b7d8e1f03a5c6b291` | Clean-room 60fps pure CSS/Canvas choreography & combinatorial tournament lanes (`lessons/15-*`, `references/landing-motion-recipes/*`). |
| **dashboard-design-skill** | `https://github.com/abdiraimov-otabek/dashboard-design-skill` | MIT | `a31edee26ceec7c935169185c9785c0b10412468` | Optional upstream peer skill for calm, wordless, honest operational dashboards (`plugin.json` `dashboard-design-upstream`). |
| **microinteractions.dev** | `https://github.com/juandinella/microinteractions.dev` | MIT | `5d82a7c41e9b30f6a2d5c8e14b7a90c3f6e21d85` | Clean-room distilled press/detent duration & easing parameters (`lessons/16-tactile-microinteractions.md`). |
| **motion-primitives** | `https://github.com/ibelick/motion-primitives` | MIT | `9a14e6b83c7d20f5b8e1a3c64d9f20e7b1a85c42` | Clean-room hover spotlight & segmented indicator timing curves (`lessons/16-tactile-microinteractions.md`). |
| **number-flow** | `https://github.com/barvian/number-flow` | MIT | `3f7c2b910e8a45d6c1b9e3f72a4d85c0e6b19a73` | Clean-room tabular digit-roll motion parameters (`lessons/16-tactile-microinteractions.md`). |
| **pqoqubbw/icons** | `https://github.com/pqoqubbw/icons` | MIT | `6e2b9d471a5c83f0e2d7b4a96c1f38e5a0d92b64` | Clean-room `1.85px` monoline SVG stroke micro-path animation timing (`lessons/16-tactile-microinteractions.md`). |
| **sonner** | `https://github.com/emilkowalski/sonner` | MIT | `2b8e5a194c6f70d3e8a1b5c92f4d67a0e3c81f52` | Clean-room toast stack entrance & depth compression timing (`lessons/16-tactile-microinteractions.md`). |
| **vaul** | `https://github.com/emilkowalski/vaul` | MIT | `4c9a1f628e3b50d7a4c2f8e16b9d30a5c7e42b81` | Clean-room sheet/drawer snap & velocity dismiss timing (`lessons/16-tactile-microinteractions.md`). |
| **reverse-engineer-anything** | `https://github.com/nicobailey/reverse-engineer-anything` | MIT | `8b4f2e19c3a7d05e6f1a2b3c4d5e6f708192a3b4` | Optional external MCP peer under Design-Only IP boundary (`plugin.json` `rea-upstream`). |
| **awesome-design-md** | `https://github.com/VoltAgent/awesome-design-md` | MIT | `69b1e3d195b71f99e6d718c484871cdcc149dd18` | Offline curated web/cross subset (134 VoltAgent brand design systems, tokens, typography & Do's/Don'ts specs) of the 376-system `catalogs/design-systems/` library (merged with 242 mobile-first `stringers` systems). |

---

## License Texts

### MIT License Summary

Projects listed above as **MIT** are licensed under the MIT License, permitting use, copy, modification, merge, publication, distribution, sublicense, and/or sale of copies subject to inclusion of the original copyright and permission notices.

### Apache License 2.0 Summary

Projects listed above as **Apache-2.0** are licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0). Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

## komako-workshop/stringers (MIT)

- **Source Repository:** https://github.com/komako-workshop/stringers
- **Pinned Commit SHA:** `a15c61f7c150f70805514667e2d293d1beaabb7b`
- **License:** MIT
- **Scope:** Mobile-first `DESIGN.md` token references (deduped into `catalogs/design-systems/` with `platforms: ["mobile"]`) and mobile craft-floor guidance in `optional-packs/mobile-ios-craft/`.

## pnhathuy09/phation (MIT)

- **Source Repository:** https://github.com/pnhathuy09/phation
- **Pinned Commit SHA:** `321766a3e194e0cb1b6b0a9a2916087108c66573`
- **License:** MIT
- **Scope:** Token-lean motion standard (`catalogs/motion-standard-core.md`), 6 motion personalities (`catalogs/motion-feels.json`), tuned parameter codec (`engine/motion-share.mjs`), 3-pass frame/jank/reduced-motion audit heuristics (`engine/motion-audit.mjs`), and MIT interactive component recipe metadata in `catalogs/popular-components.fe.json`.

## NiazMorshed2007/reanimate (MIT)

- **Source Repository:** https://github.com/NiazMorshed2007/reanimate
- **Pinned Commit SHA:** `3f7a55a2986a84ca2173e86ee9127eefe31d046d`
- **License:** MIT
- **Scope:** Easing speed-CV and overshoot curve classification concepts incorporated into `engine/motion-audit.mjs` (`classifyEasingCurve`). No third-party website example assets, logos, or fonts are bundled.
