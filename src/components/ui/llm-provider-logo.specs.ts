// @story 16.2
// Declarative inline SVG specifications for official LLM provider brand marks (zero external URLs).
import rawLogosJson from "./llm-provider-logos.json";

export const CANONICAL_LLM_PROVIDERS = [
  "antigravity",
  "openai",
  "google",
  "anthropic",
  "github-copilot",
  "opencode",
  "ollama",
  "openrouter",
  "deepseek",
  "typesafe",
  "mistral",
  "xai",
  "groq",
  "perplexity",
  "cohere",
  "bedrock",
  "azure",
  "together",
  "fireworks",
  "vertex",
  "nvidia",
  "qwen",
  "moonshot",
  "minimax",
  "meta",
  "vllm",
  "huggingface",
  "zhipu",
  "cursor",
  "vscode",
  "generic",
] as const;

export type CanonicalLlmProvider = (typeof CANONICAL_LLM_PROVIDERS)[number];

export interface SvgAstNode {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string | undefined>>;
  readonly children?: readonly SvgAstNode[];
}

export interface ProviderLogoSpec {
  readonly label: string;
  readonly viewBox: string;
  readonly nodes: readonly SvgAstNode[];
}

const PROVIDER_ALIAS_MAP: Readonly<Record<string, CanonicalLlmProvider>> = {
  "google-antigravity": "antigravity",
  antigravity: "antigravity",
  agy: "antigravity",
  openai: "openai",
  "openai-codex": "openai",
  codex: "openai",
  chatgpt: "openai",
  gpt: "openai",
  google: "google",
  gemini: "google",
  "google-gemini": "google",
  "google-ai": "google",
  "google-ai-studio": "google",
  "gemini-decision-1": "google",
  anthropic: "anthropic",
  claude: "anthropic",
  "claude-code": "anthropic",
  "github-copilot": "github-copilot",
  github: "github-copilot",
  copilot: "github-copilot",
  gh: "github-copilot",
  "gh-copilot": "github-copilot",
  opencode: "opencode",
  "open-code": "opencode",
  "opencode-cli": "opencode",
  ollama: "ollama",
  "ollama-enterprise": "ollama",
  byos: "ollama",
  openrouter: "openrouter",
  "open-router": "openrouter",
  deepseek: "deepseek",
  "deep-seek": "deepseek",
  typesafe: "typesafe",
  "typesafe-jev": "typesafe",
  mistral: "mistral",
  "mistral-ai": "mistral",
  mistralai: "mistral",
  xai: "xai",
  "x-ai": "xai",
  grok: "xai",
  groq: "groq",
  perplexity: "perplexity",
  pplx: "perplexity",
  cohere: "cohere",
  aws: "bedrock",
  bedrock: "bedrock",
  "aws-bedrock": "bedrock",
  "amazon-bedrock": "bedrock",
  azure: "azure",
  "azure-openai": "azure",
  "microsoft-azure": "azure",
  together: "together",
  "together-ai": "together",
  togetherai: "together",
  fireworks: "fireworks",
  "fireworks-ai": "fireworks",
  fireworksai: "fireworks",
  vertex: "vertex",
  "google-vertex": "vertex",
  "vertex-ai": "vertex",
  vertexai: "vertex",
  nvidia: "nvidia",
  "nvidia-nim": "nvidia",
  nim: "nvidia",
  qwen: "qwen",
  alibaba: "qwen",
  "alibaba-cloud": "qwen",
  "alibaba-qwen": "qwen",
  dashscope: "qwen",
  tongyi: "qwen",
  moonshot: "moonshot",
  "moonshot-ai": "moonshot",
  kimi: "moonshot",
  minimax: "minimax",
  "mini-max": "minimax",
  hailuo: "minimax",
  meta: "meta",
  "meta-llama": "meta",
  llama: "meta",
  vllm: "vllm",
  huggingface: "huggingface",
  "hugging-face": "huggingface",
  hf: "huggingface",
  zhipu: "zhipu",
  "zhipu-ai": "zhipu",
  zhipuai: "zhipu",
  glm: "zhipu",
  bigmodel: "zhipu",
  cursor: "cursor",
  "cursor-ide": "cursor",
  vscode: "vscode",
  "vs-code": "vscode",
  code: "vscode",
  custom: "generic",
};

export function normalizeLlmProvider(provider?: string | null): CanonicalLlmProvider {
  if (!provider) return "generic";
  const cleaned = String(provider).trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!cleaned) return "generic";
  const direct = PROVIDER_ALIAS_MAP[cleaned];
  if (direct) return direct;
  const prefix = cleaned.split("/")[0];
  return PROVIDER_ALIAS_MAP[prefix] ?? "generic";
}

function buildLogoSpecs(): Readonly<Record<CanonicalLlmProvider, ProviderLogoSpec>> {
  const table: Partial<Record<CanonicalLlmProvider, ProviderLogoSpec>> = {};
  const entries: Readonly<Record<string, ProviderLogoSpec>> = rawLogosJson;
  for (const key of CANONICAL_LLM_PROVIDERS) {
    table[key] = entries[key];
  }
  return table as Record<CanonicalLlmProvider, ProviderLogoSpec>;
}

export const LLM_PROVIDER_SVG_SPECS: Readonly<Record<CanonicalLlmProvider, ProviderLogoSpec>> =
  buildLogoSpecs();
