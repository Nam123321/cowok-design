// @story 16.4
// @implements AC-01, AC-02 (3-Tier Governance Catalog State Hook)
import { useCallback, useEffect, useState } from "react";
import type { CraftGovernanceClient } from "../../../api/craft-governance";
import type { OptionalPeerCatalogMeta } from "../../../lib/validations/ai-harness";

export type GovernanceCatalogPort = Pick<CraftGovernanceClient, "getSkillsCatalog">;

export function useGovernanceCatalog(
  port: GovernanceCatalogPort,
  projectId: string,
  sceneviewOptIn: boolean
) {
  const [peers, setPeers] = useState<OptionalPeerCatalogMeta[]>([]);
  const [tier1Hash, setTier1Hash] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await port.getSkillsCatalog({ projectId, includeSceneviewWeb: sceneviewOptIn });
      setPeers(res.data.optionalPeers);
      setTier1Hash(res.data.tier1IndexSha256);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load governance catalog");
    } finally {
      setLoading(false);
    }
  }, [port, projectId, sceneviewOptIn]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  return { peers, tier1Hash, loading, error };
}
