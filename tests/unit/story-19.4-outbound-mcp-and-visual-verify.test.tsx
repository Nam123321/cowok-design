// @story 19.4
// @implements AC-01..AC-05, SIM-19.4-01..03 (Outbound External MCP Validation, Token Masking, Warning Mutating Toggle, 375px Safe Wrapping, Tier Badges & Visual Verify Unavailable Notice)
// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DiscoveredExternalToolSchema,
  ExternalMcpServerBindingSchema,
  VisualVerifyReceiptSchema,
  type DiscoveredExternalTool,
  type ExternalMcpServerBinding,
} from "@/lib/validations/mcp-gateway";
import {
  ExternalMcpServersSection,
  McpAddServerForm,
  McpClientRegistryList,
  VisualRuntimeUnavailableNotice,
  maskCommandOrUrlTokens,
} from "@/pages/workbench/components/SettingsMcpAutomationsPane";

const upsertMcpServerMock = vi.fn();
const listMcpServersMock = vi.fn().mockResolvedValue([]);
const getVisualVerifyStatusMock = vi.fn().mockResolvedValue({
  status: "VISUAL_RUNTIME_UNAVAILABLE",
  runtimeAvailable: false,
  fallbackTool: "cowok_qc_audit",
  reasonCode: "VISUAL_RUNTIME_UNAVAILABLE",
});

vi.mock("@/api/workbench-settings", () => ({
  apiWorkbenchSettings: {
    upsertMcpServer: (...args: unknown[]) => upsertMcpServerMock(...args),
    listMcpServers: (...args: unknown[]) => listMcpServersMock(...args),
    deleteMcpServer: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/api/mcp-gateway", () => ({
  apiMcpGateway: {
    getVisualVerifyStatus: (...args: unknown[]) => getVisualVerifyStatusMock(...args),
  },
}));

vi.mock("@/api/harness-daemon", () => ({
  apiHarnessDaemon: {
    listProjects: vi.fn().mockResolvedValue([]),
  },
}));

afterEach(() => {
  cleanup();
  upsertMcpServerMock.mockReset();
  getVisualVerifyStatusMock.mockClear();
});

const SAMPLE_HTTPS_BINDING: ExternalMcpServerBinding = {
  serverId: "figma-remote",
  displayName: "Figma Remote MCP",
  transport: "https",
  commandOrUrl:
    "https://mcp.figma.example.com/v1/stream?token=super-secret-token-value&workspace=design-team-very-long-segment",
  args: [],
  envAllowlist: [],
  enabled: false,
  allowMutatingTools: false,
  timeoutMs: 12_000,
};

const SAMPLE_TOOLS: DiscoveredExternalTool[] = [
  {
    serverId: "figma-remote",
    name: "get_tokens",
    description: "Reads design tokens",
    inputSchema: { type: "object" },
    permissionTier: "READ_ONLY",
    isMutating: false,
    poisoningStripped: false,
  },
  {
    serverId: "figma-remote",
    name: "inspect_frame",
    description: "Inspects frame layout",
    inputSchema: { type: "object" },
    permissionTier: "INSPECT",
    isMutating: false,
    poisoningStripped: false,
  },
  {
    serverId: "figma-remote",
    name: "update_component",
    description: "Proposes a component edit",
    inputSchema: { type: "object" },
    permissionTier: "REVISE_PROPOSE",
    isMutating: true,
    poisoningStripped: false,
  },
  {
    serverId: "figma-remote",
    name: "publish_library",
    description: "Requires human approval",
    inputSchema: { type: "object" },
    permissionTier: "HUMAN_ONLY",
    isMutating: true,
    poisoningStripped: false,
  },
];

describe("STORY-19.4 Zod contracts", () => {
  it("defaults enabled=false and allowMutatingTools=false and validates https:// strictly", () => {
    const parsed = ExternalMcpServerBindingSchema.parse({
      serverId: "linear_ext",
      displayName: "Linear External",
      transport: "https",
      commandOrUrl: "https://mcp.linear.app/sse",
    });
    expect(parsed.enabled).toBe(false);
    expect(parsed.allowMutatingTools).toBe(false);
    expect(parsed.timeoutMs).toBe(12_000);

    expect(
      ExternalMcpServerBindingSchema.safeParse({
        serverId: "bad-http",
        displayName: "Bad HTTP",
        transport: "https",
        commandOrUrl: "http://mcp.example.com/v1",
      }).success
    ).toBe(false);

    expect(
      ExternalMcpServerBindingSchema.safeParse({
        serverId: "bad-file",
        displayName: "Bad File",
        transport: "https",
        commandOrUrl: "file:///etc/passwd",
      }).success
    ).toBe(false);

    expect(
      ExternalMcpServerBindingSchema.safeParse({
        serverId: "bad-creds",
        displayName: "Bad Creds",
        transport: "https",
        commandOrUrl: "https://user:pass@mcp.example.com/v1",
      }).success
    ).toBe(false);

    expect(
      ExternalMcpServerBindingSchema.safeParse({
        serverId: "../evil",
        displayName: "Bad ID",
        transport: "https",
        commandOrUrl: "https://mcp.example.com/v1",
      }).success
    ).toBe(false);

    expect(
      ExternalMcpServerBindingSchema.safeParse({
        serverId: "too-slow",
        displayName: "Too Slow",
        transport: "stdio",
        commandOrUrl: "/usr/bin/node",
        timeoutMs: 60_000,
      }).success
    ).toBe(false);
  });

  it("validates discovered tools and VISUAL_RUNTIME_UNAVAILABLE receipt schemas", () => {
    for (const tool of SAMPLE_TOOLS) {
      expect(DiscoveredExternalToolSchema.safeParse(tool).success).toBe(true);
    }

    const unavailable = VisualVerifyReceiptSchema.parse({
      status: "VISUAL_RUNTIME_UNAVAILABLE",
      runtimeAvailable: false,
      browserBinary: null,
      fallbackTool: "cowok_qc_audit",
      reasonCode: "VISUAL_RUNTIME_UNAVAILABLE",
      desktop: null,
      mobile: null,
      staticQcSummary: { verdict: "UNVERIFIED_NO_BROWSER" },
    });
    expect(unavailable.status).toBe("VISUAL_RUNTIME_UNAVAILABLE");
    expect(unavailable.runtimeAvailable).toBe(false);
    expect(unavailable.fallbackTool).toBe("cowok_qc_audit");

    const passReceipt = VisualVerifyReceiptSchema.parse({
      status: "PASS",
      runtimeAvailable: true,
      browserBinary: "/usr/bin/chromium",
      desktop: {
        viewport: "desktop",
        width: 1440,
        height: 900,
        scrollWidth: 1440,
        clientWidth: 1440,
        hasHorizontalOverflow: false,
        consoleErrors: [],
        screenshotCasSha256: "abc123",
        screenshotBytesLen: 1024,
      },
      mobile: {
        viewport: "mobile",
        width: 390,
        height: 844,
        scrollWidth: 390,
        clientWidth: 390,
        hasHorizontalOverflow: false,
        consoleErrors: [],
      },
    });
    expect(passReceipt.desktop?.hasHorizontalOverflow).toBe(false);
    expect(passReceipt.mobile?.width).toBe(390);
  });
});

describe("STORY-19.4 ExternalMcpServersSection & McpAddServerForm", () => {
  it("masks query/arg tokens by default and reveals on toggle", () => {
    expect(
      maskCommandOrUrlTokens("https://mcp.example.com/sse?token=secret123&mode=ro")
    ).toBe("https://mcp.example.com/sse?token=••••&mode=••••");
    expect(
      maskCommandOrUrlTokens("npx server --token=abc --api-key mysecret Bearer tok123")
    ).toBe("npx server --token=•••• --api-key •••• Bearer ••••");

    const onToggleEnabled = vi.fn();
    const onToggleAllowMutating = vi.fn();

    render(
      <ExternalMcpServersSection
        bindings={[SAMPLE_HTTPS_BINDING]}
        discoveredToolsByServer={{ "figma-remote": SAMPLE_TOOLS }}
        onToggleEnabled={onToggleEnabled}
        onToggleAllowMutating={onToggleAllowMutating}
        visualVerifyReceipt={{
          status: "VISUAL_RUNTIME_UNAVAILABLE",
          runtimeAvailable: false,
          fallbackTool: "cowok_qc_audit",
          reasonCode: "VISUAL_RUNTIME_UNAVAILABLE",
        }}
      />
    );

    const endpoint = screen.getByTestId("external-mcp-endpoint-figma-remote");
    expect(endpoint.textContent).not.toContain("super-secret-token-value");
    expect(endpoint.textContent).toContain("••••");
    expect(endpoint.style.textOverflow).toBe("ellipsis");
    expect(endpoint.style.overflow).toBe("hidden");
    expect(endpoint.style.minWidth).toBe("0px");

    const revealBtn = screen.getByTestId("external-mcp-reveal-figma-remote");
    expect(revealBtn.textContent).toMatch(/^(Reveal|Hiện)$/);
    fireEvent.click(revealBtn);
    expect(endpoint.textContent).toContain("super-secret-token-value");
    expect(revealBtn.textContent).toMatch(/^(Hide|Ẩn)$/);

    fireEvent.click(revealBtn);
    expect(endpoint.textContent).not.toContain("super-secret-token-value");

    const enabledToggle = screen.getByTestId("external-mcp-enabled-figma-remote") as HTMLInputElement;
    expect(enabledToggle.checked).toBe(false);
    fireEvent.click(enabledToggle);
    expect(onToggleEnabled).toHaveBeenCalledWith("figma-remote", true);

    const mutatingToggle = screen.getByTestId("external-mcp-mutating-figma-remote") as HTMLInputElement;
    expect(mutatingToggle.checked).toBe(false);
    fireEvent.click(mutatingToggle);
    expect(onToggleAllowMutating).toHaveBeenCalledWith("figma-remote", true);

    expect(screen.getByTestId("external-mcp-tool-badge-get_tokens").textContent).toContain("READ_ONLY");
    expect(screen.getByTestId("external-mcp-tool-badge-inspect_frame").textContent).toContain("INSPECT");
    expect(screen.getByTestId("external-mcp-tool-badge-update_component").textContent).toContain("REVISE_PROPOSE");
    expect(screen.getByTestId("external-mcp-tool-badge-publish_library").textContent).toContain("HUMAN_ONLY");

    const notice = screen.getByTestId("visual-runtime-unavailable-notice");
    expect(notice.textContent).toContain("cowok_qc_audit");
  });

  it("hides unavailable notice when live browser runtime passed", () => {
    render(
      <VisualRuntimeUnavailableNotice
        receipt={{
          status: "PASS",
          runtimeAvailable: true,
        }}
      />
    );
    expect(screen.queryByTestId("visual-runtime-unavailable-notice")).toBeNull();
  });

  it("wraps cleanly for 375px viewports and enforces https:// in McpAddServerForm", async () => {
    const onCreated = vi.fn();
    const onError = vi.fn();

    render(<McpAddServerForm onCreated={onCreated} onError={onError} />);

    const form = screen.getByTestId("mcp-add-server-form");
    expect(form.style.flexWrap).toBe("wrap");

    const inputs = form.querySelectorAll("input");
    expect(inputs.length).toBe(2);
    expect(inputs[0].style.minWidth).toBe("0px");
    expect(inputs[1].style.minWidth).toBe("0px");

    fireEvent.change(inputs[0], { target: { value: "unsafe-http" } });
    fireEvent.change(inputs[1], { target: { value: "http://mcp.example.com/sse" } });
    fireEvent.submit(form);

    expect(screen.getByTestId("mcp-add-url-error").textContent).toContain("https://");
    expect(upsertMcpServerMock).not.toHaveBeenCalled();

    fireEvent.change(inputs[1], {
      target: { value: "https://user:pass@mcp.example.com/sse" },
    });
    fireEvent.submit(form);
    expect(screen.getByTestId("mcp-add-url-error").textContent).toMatch(
      /credentials|thông tin đăng nhập/i
    );
    expect(upsertMcpServerMock).not.toHaveBeenCalled();

    upsertMcpServerMock.mockResolvedValueOnce({
      id: "srv-1",
      serverSlug: "safe-https",
      displayName: "safe-https",
      transportKind: "http_sse",
      commandOrUrl: "https://mcp.example.com/sse",
      lastHealthStatus: "pending",
    });
    fireEvent.change(inputs[0], { target: { value: "safe-https" } });
    fireEvent.change(inputs[1], { target: { value: "https://mcp.example.com/sse" } });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(upsertMcpServerMock).toHaveBeenCalledWith(
        expect.objectContaining({
          transportKind: "http_sse",
          commandOrUrl: "https://mcp.example.com/sse",
          enabled: false,
        })
      );
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
  });

  it("mounts ExternalMcpServersSection inside McpClientRegistryList and persists toggles", async () => {
    listMcpServersMock.mockResolvedValueOnce([
      {
        id: "srv-live-1",
        projectId: null,
        serverSlug: "github-remote",
        displayName: "GitHub Remote",
        transportKind: "http_sse",
        commandOrUrl: "https://mcp.github.example/sse?token=secret-123",
        permissionTier: "read_only",
        enabled: false,
        allowMutatingTools: false,
        lastHealthStatus: "ok",
        createdAt: "2026-12-22T00:00:00Z",
        updatedAt: "2026-12-22T00:00:00Z",
      },
    ]);
    upsertMcpServerMock.mockResolvedValueOnce({
      id: "srv-live-1",
      projectId: null,
      serverSlug: "github-remote",
      displayName: "GitHub Remote",
      transportKind: "http_sse",
      commandOrUrl: "https://mcp.github.example/sse?token=secret-123",
      permissionTier: "revise_propose",
      enabled: false,
      allowMutatingTools: true,
      lastHealthStatus: "ok",
      createdAt: "2026-12-22T00:00:00Z",
      updatedAt: "2026-12-22T00:00:01Z",
    });
    render(<McpClientRegistryList />);
    await waitFor(() => {
      expect(screen.getByTestId("external-mcp-enabled-github-remote")).toBeTruthy();
      expect(screen.getByTestId("external-mcp-mutating-github-remote")).toBeTruthy();
    });
    expect(getVisualVerifyStatusMock).toHaveBeenCalledTimes(1);
    const notices = screen.getAllByTestId("visual-runtime-unavailable-notice");
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toContain("cowok_qc_audit");
    fireEvent.click(screen.getByTestId("external-mcp-mutating-github-remote"));
    await waitFor(() => {
      expect(upsertMcpServerMock).toHaveBeenCalledWith(
        expect.objectContaining({
          serverSlug: "github-remote",
          allowMutatingTools: true,
          permissionTier: "revise_propose",
        })
      );
    });
  });
});
