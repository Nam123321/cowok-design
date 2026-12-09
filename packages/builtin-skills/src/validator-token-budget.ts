// @story 08.1
// @implements AC-02, AC-03, AC-06
import { getEncoding, Tiktoken } from "js-tiktoken";

export const MAX_FRONTMATTER_TOKENS = 100;
export const MAX_FRONTMATTER_BYTES = 1024;
export const MAX_PRIMARY_GOAL_CHARS = 240;

let cachedCl100k: Tiktoken | null = null;

function getCl100kBpe(): Tiktoken {
  if (!cachedCl100k) cachedCl100k = getEncoding("cl100k_base");
  return cachedCl100k;
}

export function countExactCl100kTokens(text: string): number {
  return text ? getCl100kBpe().encode(text, [], []).length : 0;
}

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const bpeTokens = getCl100kBpe().encode(trimmed, [], []).length;
  const charEstimate = Math.ceil(Array.from(trimmed).length / 4);
  const wordEstimate = Math.ceil(trimmed.split(/\s+/).filter(Boolean).length * 1.33);
  return Math.max(bpeTokens, charEstimate, wordEstimate);
}
