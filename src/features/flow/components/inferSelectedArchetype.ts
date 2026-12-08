// @story 17.2
// @implements AC-01, AC-05 (Component Archetype Inference Helper)
import type { ComponentArchetype } from "../../../lib/validations/material-vault";
import type { WordingSlotDto } from "../../../lib/validations/presentation";

const SLOT_KIND_ARCHETYPE: Partial<Record<WordingSlotDto["slotKind"], ComponentArchetype>> = {
  chart_json: "chart",
  metric: "kpi",
  image: "brand_asset",
};

const FF_ID_ARCHETYPE_PATTERNS: ReadonlyArray<readonly [string, ComponentArchetype]> = [
  ["chart", "chart"],
  ["table", "table"],
  ["kpi", "kpi"],
  ["cta", "button"],
  ["btn", "button"],
  ["icon", "icon"],
  ["logo", "icon"],
  ["nav", "nav"],
  ["hero", "hero"],
];

export function inferSelectedArchetype(ffId: string, slots: WordingSlotDto[]): ComponentArchetype {
  const slot = slots.find((s) => s.ffId === ffId);
  const bySlot = slot ? SLOT_KIND_ARCHETYPE[slot.slotKind] : undefined;
  if (bySlot) return bySlot;
  const lower = ffId.toLowerCase();
  const match = FF_ID_ARCHETYPE_PATTERNS.find(([needle]) => lower.includes(needle));
  return match ? match[1] : "card";
}
