// @story 17.2
// @implements AC-01, AC-05 (Stage Material Vault Persistence Hook)
import { useCallback, useEffect, useState } from "react";
import { apiMaterials } from "../../../api/materials";
import type {
  CatalogMaterialItem,
  ComponentArchetype,
  EditPlaneSurface,
} from "../../../lib/validations/material-vault";

function useVaultCatalogLoader(opts: {
  projectId: string | undefined;
  surface: EditPlaneSurface;
  archetype: ComponentArchetype;
  setProjectMaterials: React.Dispatch<React.SetStateAction<CatalogMaterialItem[]>>;
  setUserGlobalMaterials: React.Dispatch<React.SetStateAction<CatalogMaterialItem[]>>;
  setVaultError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const { projectId, surface, archetype, setProjectMaterials, setUserGlobalMaterials, setVaultError } = opts;
  useEffect(() => {
    if (typeof fetch !== "function") return;
    let cancelled = false;
    const loadVault = async () => {
      try {
        const res = await apiMaterials.getMaterialsCatalog({ projectId, surface, archetype });
        if (cancelled) return;
        setVaultError(null);
        setProjectMaterials(res.data.projectMaterials);
        setUserGlobalMaterials(res.data.userGlobalMaterials);
      } catch (err) {
        if (!cancelled) setVaultError(err instanceof Error ? err.message : "vault_load_failed");
      }
    };
    void loadVault();
    return () => { cancelled = true; };
  }, [archetype, projectId, setProjectMaterials, setUserGlobalMaterials, setVaultError, surface]);
}

export function useStageMaterialVault(projectId: string | undefined, surface: EditPlaneSurface, archetype: ComponentArchetype) {
  const [projectMaterials, setProjectMaterials] = useState<CatalogMaterialItem[]>([]);
  const [userGlobalMaterials, setUserGlobalMaterials] = useState<CatalogMaterialItem[]>([]);
  const [, setVaultError] = useState<string | null>(null);
  useVaultCatalogLoader({ projectId, surface, archetype, setProjectMaterials, setUserGlobalMaterials, setVaultError });

  const onSaveProjectMaterial = useCallback(
    async (item: { slug: string; title: string; materialKind: "fx_combo" | "icon_svg"; payloadJson: Record<string, unknown> }) => {
      if (!projectId) return;
      try {
        const res = await apiMaterials.saveProjectMaterial({
          projectId,
          slug: item.slug,
          title: item.title,
          plainDescription: item.title,
          promptTerm: item.slug,
          materialKind: item.materialKind,
          fxChannel: "combo",
          allowedContexts: [archetype],
          payloadJson: item.payloadJson,
        });
        setVaultError(null);
        setProjectMaterials((prev) => [res.data, ...prev.filter((m) => m.slug !== res.data.slug)]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setVaultError(msg);
        throw err;
      }
    },
    [archetype, projectId]
  );

  const onSaveUserGlobalMaterial = useCallback((item: CatalogMaterialItem) => {
    void apiMaterials.saveUserGlobalMaterial({ slug: item.slug || item.id, title: item.title || item.id, plainDescription: item.plainDescription || item.promptTerm, promptTerm: item.promptTerm, materialKind: item.materialKind ?? "fx_single", fxChannel: item.fxChannel, allowedContexts: item.allowedContexts, payloadJson: item.payloadJson ?? item.payload ?? { cssVars: item.cssVars ?? {} }, sourceProjectId: projectId }).then((res) => setUserGlobalMaterials((prev) => [res.data, ...prev.filter((m) => m.slug !== res.data.slug)])).catch((err) => setVaultError(String(err)));
  }, [projectId]);

  const onSubmitTabularIntake = useCallback((req: Parameters<typeof apiMaterials.submitTabularIntake>[0]) => apiMaterials.submitTabularIntake(req), []);
  return { projectMaterials, userGlobalMaterials, onSaveProjectMaterial, onSaveUserGlobalMaterial, onSubmitTabularIntake };
}
