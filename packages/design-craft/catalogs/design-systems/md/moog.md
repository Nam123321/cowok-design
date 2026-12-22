# Moog · Mobile Design Language v3

> An independent design language study, inspired by Moog's analog synthesizers (the Minimoog Model D, semi-modulars such as the Mother-32, and modular systems).
> Describes font families and open-source/system alternatives only. Contains no commercial font files and uses no official logos, official photography, or product imagery.

## 0. Soul (in one sentence)
A matte black panel held between two walnut cheeks; white silkscreen explains every knob, and numbers aren't written down, they are **dialed in**.

Cover the logo and it still reads as Moog, because these four things are present at once:
1. **Walnut + black panel**: Wood is the enclosure; black is the working surface. Wood lives only at the edges and never enters the content area.
2. **Silkscreen legend**: Cream white, all caps, small, tracked out, condensed. Section names sit in the middle of a horizontal rule, like OSCILLATOR BANK on a panel.
3. **Knob + scale**: A black skirted knob, a single white pointer, and a scale ring printed on the panel. Value = pointer position.
4. **Waveform**: A thin monochrome line, like the symbols on an oscilloscope or a waveform selector, not a colorful chart.

## 1. Color (dark, the only mode)
| Role | Hex | Notes |
|---|---|---|
| Panel base | `#0F0E0D` | Matte black with a touch of warmth; not pure OLED black |
| Module surface | `#191715` | Raised modules, the input bar, the bottom bar |
| Silkscreen text | `#EDE6D6` | Cream white; all body text and legends |
| Secondary silkscreen | `#8C857A` | Captions, reasons, units |
| Hairline | `#2B2825` | Section rules, scale baselines |
| Rocker orange | `#E8742A` | The orange rocker switches of the Model D's modulation routing. **At most two instances** per screen: the current selection + the latest data point (the v2 detail page used three: the knob marker, the waveform end dot, and the "TODAY" label; the label reverts to the secondary color) |
| Walnut | `#5B3620 → #7A4A2B` | Cheeks only, with vertical grain |

Forbidden: colorful gradients, glassmorphism, neon glow, blue-violet hues.

## 2. Typography
- CJK text: PingFang SC (system). Titles in Semibold, body in Regular, generous line spacing (+4).
- Silkscreen legend: SF Pro **Condensed** Semibold, all caps, tracking +1.4, 9–11pt. Open-source alternatives: Barlow Condensed / Archivo Narrow.
- Readout numerals: SF Pro **Condensed** Light/Regular, large, `monospacedDigit`; set the `×` sign one weight lighter. Open-source alternative: Barlow Condensed Light.
- No serifs, no monospaced code faces, no handwriting faces.

## 3. Signature Components
- **Cheek**: Two **12pt** walnut strips, one on each side of the screen, full height, with vertical grain (procedural fine lines that must be visible, never blurred into flat brown). A 1px bright line on the outer edge (chamfer highlight) and a 1px black seam on the inner edge. The 8pt cheeks of v1 were swallowed by the phone's corner radius and read as a brown border, not a cabinet.
- **Grain restraint**: Wood grain = low-contrast fine lines + a few wide, faint bands of color (figure). The nameplate texture in v2 was too high in contrast and read as a barcode or stock wood texture. Dark grain α ≤ 0.4, light grain α ≤ 0.18.
- **WoodRail** (v3, replaces the v2 "wood nameplate" card): On the me page, walnut becomes a **full-width front rail** sitting directly above the bottom bar, like the wooden strip in front of a synthesizer keyboard. The footer line and version number are engraved on it in cream silkscreen. It is the only wood in the entire app that enters the content area, and it is anchored to the bottom, never floating mid-screen. The footer text is not repeated elsewhere.
- **SectionLegend**: `——— TODAY'S MOVERS · 6 ———`, text centered, hairlines on both sides.
- **PanelSection** (new in v2, replaces cards): No fill, a 1pt `#3A3631` outline, with the silkscreen title **set into a break in the middle of the top border**, like the frame that groups a set of knobs on a modular panel. Large rounded, filled cards (the generic dark-theme template) are forbidden. Corner radius 3pt maximum.
- **Knob**: Black body (radial gradient #2B2826 → #0A0909) + knurled skirt (fine radial lines) + white pointer; the outer scale ring sits on the panel (short cream ticks). Values use a logarithmic scale from ×1 → ×1000 across a 270° sweep. Small knobs (<60pt) draw only 4 major ticks (1 / 10 / 100 / 1K); the 31 ticks of v1 and the 10 ticks of v2 both read as a dashed ring. On large knobs, the 270° gap below the scale ring is empty, so the layout must reclaim that space (negative margin) and not leave a void at the bottom of the section frame.
- **RangeSelector**: The segmented control, built as the Model D's RANGE knob. 5 stops are **evenly distributed across the upper half-circle, -90°…+90°**; left-side labels are right-aligned, right-side labels are left-aligned, the top label is centered, all at a uniform radius; one tick per stop. The current stop's tick and label use rocker orange.
- **Scope**: A recessed black window (`#080807`) + a very faint grid, a 1.5pt cream trend line, and an orange dot on the final step.
- **Jack**: An outer metal ring + black hole, used as the endpoint for ordered options; output labels are reversed out (black text on cream).
- **Rocker**: The primary action, built as a cream rectangular rocker, corner radius 4, black text.
- **RockerBar** (new in v2): The bottom bar is a row of small Model D–style rocker switches (24×14, upper half lit and lower half dark to indicate pressed). Unselected switches are cream, the selected one is rocker orange, and labels sit below the switches. This is the Model D panel's "one orange rocker in a row of white ones."
- **PatchBay** (v3): Suggestions are laid out as a Mother-32–style patch bay: three columns, **silkscreen above, jacks below**, with the reversed-out index number at the very top. v2 placed the jack at the left of each row, so the cable could only cross rows 2 and 3 or dive into the cheek, which read as a bug.
- **PatchCable**: An orange cable hangs from the jack in column 1, drooping naturally, and plugs into the IN jack at the left end of the input bar. The area beneath the cable must be empty panel; it never overlaps text. Three stroke layers: a 7pt dark orange edge + 5pt orange + a 1.2pt highlight; black plugs at both ends.
- **Multiplier sign ×**: In a condensed face, × collapses into the letter x. The multiplier sign must be set separately: regular width, 0.5× the readout font size, secondary color.

## 4. Layout
- Outer margin = cheek 12 + 16. 24 between modules.
- One instrument per row (a knob or a waveform); don't stack small widgets.
- Type hierarchy: page titles at 30–34pt Semibold; readouts at 40–64pt Condensed Light.

## 5. The Four Pages
- **boards**: The list fades into the panel color where it scrolls under the bottom bar. A silkscreen row at the top (date · weekday) + a large readout on the left (e.g., "24") + the RangeSelector on the right; a SectionLegend below. The first item is wrapped in a PanelSection (icon/name → knob + readout → Scope → reason). Every other row: icon + name/subtitle + a data line (secondary color, never tertiary; v1 was too dim), with a small knob + × multiplier on the right.
- **detail**: Back button + source silkscreen; icon and name; inside a PanelSection, a large knob (logarithmic scale, with numerals) + a readout such as ×10; a 14-day Scope (silkscreen at both ends of the axis: 14 DAYS AGO / TODAY); why it's rising / what it is / listing details; a Rocker button at the bottom, with a 24pt fade to the panel color above it so body text is never cut off abruptly.
- **ask**: A three-line page title; a subtitle; a three-column PatchBay of suggestions; empty panel below, letting the cable hang from jack 1 to the IN jack at the left end of the input bar; the input bar + a square orange send button. Don't add an invented legend that repeats the subtitle.
- **me**: Sign-in in a PanelSection (no fill); settings rows; the WoodRail at the bottom, sitting on the bottom bar.

## 6. Material Red Lines
- Shadows are hand-drawn radial gradients only; no Canvas filters.
- No fake screws, no fake leather, no overdone skeuomorphic highlights. Wood grain appears only on the cheeks + the me page WoodRail.

## 7. Version History
- v1: Set the tone (black panel + walnut cheeks + silkscreen + logarithmic knob + stepped waveform).
- v2 (after the first review round): Cheeks widened to 12pt; cards replaced by PanelSection; RangeSelector stops evenly distributed; fewer ticks on small knobs; RockerBar; multiplier sign set separately; patch cable; wood nameplate.
- v3 (after the second review round): ask page moved to PatchBay + hanging cable; small knobs keep only 4 major ticks; large knobs reclaim the lower gap; grain contrast reduced; wood nameplate replaced by the bottom-anchored WoodRail; orange back to two instances; fades above the bottom bar and CTA.

## 8. Open Issues (start here for the next version)
- detail: The PanelSection around the large knob still has roughly 25pt of empty space at the bottom. The knob canvas should be cropped to the actual bounding box of the scale ring, not patched with a negative margin.
- boards: At 44pt, a small knob with 4 major ticks looks like four corner marks. Next, try drawing only the two ends (1 and 1K) + the pointer, or move the scale to a half-ring outside the knob.
- me: There is still a large stretch of empty panel between the settings rows and the WoodRail. Either enlarge the PanelSection, or raise the WoodRail to 48pt below the settings rows; it need not sit on the bottom bar.
- RangeSelector: The longest stop label sits only about 4pt from the right cheek; stop labels need to be pulled inward based on their actual width.
