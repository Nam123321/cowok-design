// @story 08.1
// @implements AC-02, AC-03, AC-06
import { parseDocument, stringify, isMap, isPair, isScalar, isSeq } from "yaml";
import { MAX_PRIMARY_GOAL_CHARS } from "./validator-token-budget";

const ROUTING_V2_KEYS = new Set([
  "primary_goal",
  "deliverable_kinds",
  "tags",
  "positive_triggers",
  "anti_triggers",
]);

export interface ParsedFrontmatterFields {
  name?: string;
  version?: string;
  description?: string;
  entry_point?: string;
  risk_tier?: number;
  capabilities_required?: string[];
  tags?: string[];
}

function getStrictString(
  map: ReturnType<typeof parseDocument>["contents"],
  keys: string[],
): { value?: string; error?: string } {
  if (!isMap(map)) return {};
  for (const key of keys) {
    const pair = map.items.find((p) => isPair(p) && isScalar(p.key) && String(p.key.value) === key);
    if (!pair || !isPair(pair)) continue;
    if (!isScalar(pair.value) || typeof pair.value.value !== "string") {
      return { error: `Field '${key}' must be a string` };
    }
    const trimmed = pair.value.value.trim();
    if (!trimmed) return { error: `Field '${key}' must not be empty` };
    return { value: trimmed };
  }
  return {};
}

function getStringList(
  doc: ReturnType<typeof parseDocument>,
  keys: string[],
): { values: string[]; error?: string } {
  for (const key of keys) {
    const node = doc.get(key, true);
    if (node === undefined) continue;
    if (!isSeq(node)) return { values: [], error: `Field '${key}' must be a YAML sequence` };
    const out: string[] = [];
    for (const item of node.items) {
      if (!isScalar(item) || typeof item.value !== "string" || !item.value.trim()) {
        return { values: [], error: `Field '${key}' items must be non-empty strings` };
      }
      out.push(item.value.trim());
    }
    return { values: out };
  }
  return { values: [] };
}

function parseRiskTier(doc: ReturnType<typeof parseDocument>): { value?: number; error?: string } {
  const tierNode = doc.get("risk_tier", true);
  if (tierNode === undefined) return {};
  const rawTier = isScalar(tierNode) ? tierNode.value : tierNode;
  if (typeof rawTier !== "number" || !Number.isInteger(rawTier) || rawTier < 1 || rawTier > 3) {
    return { error: "Invalid risk_tier: must be integer 1, 2, or 3" };
  }
  return { value: rawTier };
}

function validateRoutingV2Fields(doc: ReturnType<typeof parseDocument>): string | undefined {
  if (!isMap(doc.contents)) return undefined;
  const goalRes = getStrictString(doc.contents, ["primary_goal"]);
  if (goalRes.error) return goalRes.error;
  if (goalRes.value && Array.from(goalRes.value).length > MAX_PRIMARY_GOAL_CHARS) {
    return `Field 'primary_goal' exceeds ${MAX_PRIMARY_GOAL_CHARS}-char ceiling`;
  }
  for (const listKey of ["deliverable_kinds", "positive_triggers", "anti_triggers"]) {
    const res = getStringList(doc, [listKey]);
    if (res.error) return res.error;
  }
  return undefined;
}

export function buildCoreTokenCheckYaml(
  doc: ReturnType<typeof parseDocument>,
  rawYamlBody: string,
): string {
  if (!isMap(doc.contents)) return rawYamlBody;
  const hasRoutingV2 = doc.contents.items.some(
    (p) => isPair(p) && isScalar(p.key) && ROUTING_V2_KEYS.has(String(p.key.value)),
  );
  if (!hasRoutingV2) return rawYamlBody;
  const coreEntries: Record<string, unknown> = {};
  for (const pair of doc.contents.items) {
    if (!isPair(pair) || !isScalar(pair.key)) continue;
    const key = String(pair.key.value);
    if (!ROUTING_V2_KEYS.has(key)) {
      coreEntries[key] = doc.get(key, false);
    }
  }
  return stringify(coreEntries).trim();
}

export function extractFrontmatterFields(
  doc: ReturnType<typeof parseDocument>,
): { fields?: ParsedFrontmatterFields; error?: string } {
  const nameRes = getStrictString(doc.contents, ["name", "id", "title"]);
  const descRes = getStrictString(doc.contents, ["description", "desc"]);
  const verRes = getStrictString(doc.contents, ["version"]);
  const entryRes = getStrictString(doc.contents, ["entry_point"]);
  const entryNode = doc.get("entry_point", true);
  const emptyEntryErr =
    entryNode !== undefined && !entryRes.error && !entryRes.value ? "Field 'entry_point' must not be empty" : undefined;
  const capsRes = getStringList(doc, ["capabilities_required", "capabilities", "permissions"]);
  const tagsRes = getStringList(doc, ["tags"]);
  const tierRes = parseRiskTier(doc);
  const v2Err = validateRoutingV2Fields(doc);
  const firstErr =
    nameRes.error ??
    (!nameRes.value ? "Missing required field in frontmatter: name" : undefined) ??
    descRes.error ??
    (!descRes.value ? "Missing required field in frontmatter: description" : undefined) ??
    verRes.error ??
    entryRes.error ??
    emptyEntryErr ??
    capsRes.error ??
    tagsRes.error ??
    tierRes.error ??
    v2Err;
  if (firstErr) return { error: firstErr };
  return {
    fields: {
      name: nameRes.value,
      version: verRes.value,
      description: descRes.value,
      entry_point: entryRes.value,
      risk_tier: tierRes.value,
      capabilities_required: capsRes.values,
      tags: tagsRes.values,
    },
  };
}
