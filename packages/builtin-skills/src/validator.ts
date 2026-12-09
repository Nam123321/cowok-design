// @story 08.1
// @implements AC-02, AC-03, AC-06
import { parseDocument, isAlias, isMap, isPair, isSeq } from "yaml";
import {
  MAX_FRONTMATTER_BYTES,
  MAX_FRONTMATTER_TOKENS,
  estimateTokenCount,
} from "./validator-token-budget";
import {
  type ParsedFrontmatterFields,
  buildCoreTokenCheckYaml,
  extractFrontmatterFields,
} from "./validator-fields";

export {
  MAX_FRONTMATTER_BYTES,
  MAX_FRONTMATTER_TOKENS,
  MAX_PRIMARY_GOAL_CHARS,
  countExactCl100kTokens,
  estimateTokenCount,
} from "./validator-token-budget";

export interface ValidationResult {
  valid: boolean;
  tokens: number;
  bytes?: number;
  error?: string;
  fields?: ParsedFrontmatterFields;
}

function extractBoundedFrontmatter(rawContent: string): string | null {
  const lines = rawContent.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.length < 3 || lines[0] !== "---") return null;
  const closeIdx = lines.indexOf("---", 1);
  return closeIdx === -1 ? null : lines.slice(1, closeIdx).join("\n").trim();
}

function findUnsafeYamlAstConstruct(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  if (isAlias(node)) return "Unsafe YAML construct disallowed: aliases (*)";
  const tagged = node as { anchor?: string; tag?: string };
  if (tagged.anchor) return "Unsafe YAML construct disallowed: anchors (&)";
  if (tagged.tag && !tagged.tag.startsWith("tag:yaml.org,2002:")) {
    return `Unsafe YAML construct disallowed: custom tag (${tagged.tag})`;
  }
  const children = isMap(node)
    ? node.items.flatMap((p) => (isPair(p) ? [p.key, p.value] : []))
    : isSeq(node)
      ? node.items
      : [];
  for (const child of children) {
    const err = findUnsafeYamlAstConstruct(child);
    if (err) return err;
  }
  return null;
}

/** Validates agentskills.io YAML frontmatter against strict YAML 1.2, 1024-byte, and 100-token budgets. */
export function validateSkillFrontmatter(rawContent: string): ValidationResult {
  const yamlBody = extractBoundedFrontmatter(rawContent);
  if (yamlBody === null) return { valid: false, tokens: 0, error: "Frontmatter must start and end with '---' delimiters" };
  const byteLen = Buffer.byteLength(yamlBody, "utf8");
  if (byteLen > MAX_FRONTMATTER_BYTES) {
    return { valid: false, tokens: 0, bytes: byteLen, error: `Frontmatter exceeds ${MAX_FRONTMATTER_BYTES}-byte hard ceiling: ${byteLen} bytes` };
  }
  const doc = parseDocument(yamlBody, { strict: true, uniqueKeys: true, merge: false, schema: "core", customTags: [] });
  if (doc.errors.length > 0 || doc.warnings.length > 0) {
    return { valid: false, tokens: 0, bytes: byteLen, error: `YAML parse error: ${doc.errors[0]?.message || doc.warnings[0]?.message || "Invalid YAML frontmatter"}` };
  }
  const unsafeErr = findUnsafeYamlAstConstruct(doc.contents);
  if (unsafeErr || !isMap(doc.contents)) return { valid: false, tokens: 0, bytes: byteLen, error: unsafeErr ?? "Frontmatter must be a YAML mapping" };

  const tokens = estimateTokenCount(buildCoreTokenCheckYaml(doc, yamlBody));
  if (tokens > MAX_FRONTMATTER_TOKENS) {
    return { valid: false, tokens, bytes: byteLen, error: `Frontmatter exceeds 100-token budget: ${tokens} tokens estimated (limit: 100)` };
  }
  const parsed = extractFrontmatterFields(doc);
  if (parsed.error) return { valid: false, tokens, bytes: byteLen, error: parsed.error };
  return { valid: true, tokens, bytes: byteLen, fields: parsed.fields };
}
