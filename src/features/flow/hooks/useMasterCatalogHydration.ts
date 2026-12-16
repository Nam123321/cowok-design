// @story 17.2
// @implements AC-01, AC-05 (Master FX Catalog Hydration Hook)
import { useEffect, useState } from "react";
import { apiMaterials } from "../../../api/materials";
import {
  DEFAULT_MASTER_FX_CATALOG,
  type CatalogMaterialItem,
  type ComponentArchetype,
  type EditPlaneSurface,
} from "../../../lib/validations/material-vault";

export function useMasterCatalogHydration(surface: EditPlaneSurface, archetype: ComponentArchetype) {
  const [masterCatalog, setMasterCatalog] = useState<readonly CatalogMaterialItem[]>(DEFAULT_MASTER_FX_CATALOG);
  const [customizedKit, setCustomizedKit] = useState<CatalogMaterialItem[] | undefined>(undefined);
  const [, setHydrationError] = useState<string | null>(null);
  useEffect(() => {
    if (typeof fetch !== "function") return;
    let cancelled = false;
    const loadCatalog = async () => {
      try {
        const res = await apiMaterials.getMaterialsCatalog({ surface, archetype });
        if (cancelled) return;
        setHydrationError(null);
        if (res.data.masterCatalog.length > 0) {
          const byId = new Map<string, CatalogMaterialItem>();
          for (const item of DEFAULT_MASTER_FX_CATALOG) byId.set(item.id, item);
          for (const item of res.data.masterCatalog) byId.set(item.id, item);
          setMasterCatalog(Array.from(byId.values()));
        }
        if (res.data.customizedKit.length > 0) setCustomizedKit(res.data.customizedKit);
      } catch (err) {
        if (!cancelled) setHydrationError(err instanceof Error ? err.message : "catalog_fallback");
      }
    };
    void loadCatalog();
    return () => { cancelled = true; };
  }, [archetype, surface]);
  return { masterCatalog, customizedKit };
}
