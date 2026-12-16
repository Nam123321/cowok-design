// @story 16.2
import React, { useId } from "react";
import {
  LLM_PROVIDER_SVG_SPECS,
  normalizeLlmProvider,
  type CanonicalLlmProvider,
  type ProviderLogoSpec,
  type SvgAstNode,
} from "./llm-provider-logo.specs";

export type { CanonicalLlmProvider };
export { normalizeLlmProvider };

const DEFAULT_LOGO_SIZE = 18;
const FRAME_EXTRA_PX = 12;
const FRAME_RADIUS_PX = 8;

const WHITELISTED_SVG_TAGS = new Set<string>([
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "polyline",
  "line",
  "defs",
  "clipPath",
  "linearGradient",
  "radialGradient",
  "stop",
  "mask",
  "filter",
  "feGaussianBlur",
  "feFlood",
  "feBlend",
  "feComposite",
  "feOffset",
]);

export interface LlmProviderLogoProps {
  provider: string;
  size?: number;
  className?: string;
  showFrame?: boolean;
}

function scopeSvgAttr(key: string, val: string, uid: string): string {
  if (key === "id") return `${uid}-${val}`;
  if (key === "href" && val.startsWith("#")) return `#${uid}-${val.slice(1)}`;
  if (val.includes("url(#")) {
    return val.replace(/url\(#([^)]+)\)/g, (_m, ref) => `url(#${uid}-${ref})`);
  }
  return val;
}

function scopeNodeProps(
  attrs: Readonly<Record<string, string | undefined>>,
  uid: string,
  key: number
): Record<string, string | number> {
  const out: Record<string, string | number> = { key };
  for (const [attrKey, attrVal] of Object.entries(attrs)) {
    if (attrVal === undefined || attrKey.startsWith("on") || attrKey === "style") continue;
    out[attrKey] = scopeSvgAttr(attrKey, attrVal, uid);
  }
  return out;
}

function renderAstNode(node: SvgAstNode, uid: string, key: number): React.ReactElement | null {
  if (!WHITELISTED_SVG_TAGS.has(node.tag)) return null;
  const props = scopeNodeProps(node.attrs, uid, key);
  const children = node.children
    ?.map((child, idx) => renderAstNode(child, uid, idx))
    .filter((child): child is React.ReactElement => child !== null);
  return React.createElement(node.tag, props, ...(children ?? []));
}

const LogoSvg: React.FC<{
  canonical: CanonicalLlmProvider;
  spec: ProviderLogoSpec;
  size: number;
  uid: string;
  className?: string;
}> = ({ canonical, spec, size, uid, className }) => (
  <svg
    width={size}
    height={size}
    viewBox={spec.viewBox}
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
    data-provider={canonical}
    data-testid={`llm-provider-logo-${canonical}`}
    className={className}
    style={{ display: "inline-block", flexShrink: 0, color: "var(--text-primary)" }}
  >
    {spec.nodes.map((node, idx) => renderAstNode(node, uid, idx))}
  </svg>
);

export function LlmProviderLogo({
  provider,
  size = DEFAULT_LOGO_SIZE,
  className,
  showFrame = false,
}: LlmProviderLogoProps) {
  const rawId = useId();
  const uid = `llmlogo-${rawId.replace(/:/g, "")}`;
  const canonical = normalizeLlmProvider(provider);
  const spec = LLM_PROVIDER_SVG_SPECS[canonical] ?? LLM_PROVIDER_SVG_SPECS.generic;

  if (!showFrame) {
    return <LogoSvg canonical={canonical} spec={spec} size={size} uid={uid} className={className} />;
  }

  const frameSize = size + FRAME_EXTRA_PX;
  return (
    <span
      aria-hidden="true"
      data-provider-frame={canonical}
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: `${frameSize}px`,
        height: `${frameSize}px`,
        borderRadius: `${FRAME_RADIUS_PX}px`,
        backgroundColor: "var(--bg-subtle)",
        color: "var(--text-primary)",
        flexShrink: 0,
      }}
    >
      <LogoSvg canonical={canonical} spec={spec} size={size} uid={uid} />
    </span>
  );
}

export default LlmProviderLogo;
