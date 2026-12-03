// @story 16.3
// @implements AC-03 (Non-blocking Tournament -> /learn Signal Proposal Bridge)
import { apiPluginCenter } from "../../api/plugin-center";

const MAX_PROMPT_SNIPPET_LEN = 120;

export function emitTournamentLearnSignal(params: {
  projectId: string;
  kind: "winner" | "reroll";
  runId: string;
  variantId: string;
  prompt: string;
  borrowedFromVariantId?: string | null;
}): void {
  const cleanPrompt = params.prompt.trim().slice(0, MAX_PROMPT_SNIPPET_LEN) || "Design tournament";
  const borrowNote = params.borrowedFromVariantId ? ` + borrow:${params.borrowedFromVariantId}` : "";
  const insight =
    params.kind === "winner"
      ? `Tournament winner ${params.variantId}${borrowNote} selected for: ${cleanPrompt}`
      : `Tournament reroll triggered for: ${cleanPrompt}`;
  apiPluginCenter
    .proposeLearnFromChat({
      projectId: params.projectId.trim() || "default-project",
      insight,
      sourceTrigger: "tournament",
      sourceEvidence: `tournament:${params.kind}:${params.runId}:${params.variantId}`,
    })
    .catch(() => undefined);
}
