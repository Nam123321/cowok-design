// @story 17.5
// @implements AC-04 (Stage Active Element [data-ff-id] Selection Hook — isolated under pages/workbench/hooks)
import { useEffect, useState } from "react";

/** Tracks active `[data-ff-id]` element selection events dispatched by the Edit Plane & Canvas stage. */
export function useStageActiveElementSelection(selectedNodeId?: string | null) {
  const [activeElementFfId, setActiveElementFfId] = useState<string | null>(null);
  useEffect(() => {
    setActiveElementFfId(null);
  }, [selectedNodeId]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSelect = (ev: Event) => {
      const ffId = (ev as CustomEvent<{ ffId?: string }>).detail?.ffId?.trim();
      if (ffId) setActiveElementFfId(ffId);
    };
    const onClear = () => setActiveElementFfId(null);
    window.addEventListener("cowok:active-element-selected", onSelect);
    window.addEventListener("cowok:active-element-cleared", onClear);
    return () => {
      window.removeEventListener("cowok:active-element-selected", onSelect);
      window.removeEventListener("cowok:active-element-cleared", onClear);
    };
  }, []);
  const clearActiveElementFfId = () => {
    setActiveElementFfId(null);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cowok:active-element-cleared"));
  };
  return { activeElementFfId, clearActiveElementFfId };
}
