// @vitest-environment jsdom
// @story 16.2
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LlmProviderLogo, normalizeLlmProvider } from "../LlmProviderLogo";
import { CANONICAL_LLM_PROVIDERS } from "../llm-provider-logo.specs";

describe("LlmProviderLogo official brand SVG registry", () => {
  it("normalizes OpenCode aliases cleanly instead of falling back to generic", () => {
    expect(normalizeLlmProvider("opencode")).toBe("opencode");
    expect(normalizeLlmProvider("OpenCode")).toBe("opencode");
    expect(normalizeLlmProvider("opencode-cli")).toBe("opencode");
    expect(normalizeLlmProvider("github-copilot")).toBe("github-copilot");
    expect(normalizeLlmProvider("agy")).toBe("antigravity");
  });

  it("renders valid SVG trees across all 29 canonical providers with zero script tags", () => {
    for (const provider of CANONICAL_LLM_PROVIDERS) {
      const { container, unmount } = render(<LlmProviderLogo provider={provider} size={20} />);
      const svg = screen.getByTestId(`llm-provider-logo-${provider}`);
      expect(svg.getAttribute("data-provider")).toBe(provider);
      expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg.style.color).toBe("var(--text-primary)");
      expect(svg.querySelector("path, rect, circle, g")).toBeTruthy();
      expect(container.querySelector("script, image")).toBeNull();
      unmount();
    }
  });

  it("scopes SVG mask, filter, and gradient IDs uniquely across multiple mounted antigravity logos", () => {
    const { container } = render(
      <div>
        <LlmProviderLogo provider="google-antigravity" size={18} />
        <LlmProviderLogo provider="agy" size={18} />
      </div>
    );
    const masks = Array.from(container.querySelectorAll("mask"));
    const gs = Array.from(container.querySelectorAll("g[mask]"));
    expect(masks.length).toBe(2);
    expect(gs.length).toBe(2);
    expect(masks[0].getAttribute("id")).toBeTruthy();
    expect(masks[0].getAttribute("id")).not.toBe(masks[1].getAttribute("id"));
    expect(gs[0].getAttribute("mask")).toBe(`url(#${masks[0].getAttribute("id")})`);
    expect(gs[1].getAttribute("mask")).toBe(`url(#${masks[1].getAttribute("id")})`);
  });
});
