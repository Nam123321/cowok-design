// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCachedWorkbenchSessionsForTests,
  resolveHumanSessionHeader,
} from "@/lib/daemon-workbench-session";
import { QcRunRequestSchema } from "@/lib/validations/visual-qc";

describe("daemon-client single-flight workbench session resolution", () => {
  const prevRoot = process.env.UXUI_OS_WORKSPACE_ROOT;
  let tmpDir: string | null = null;

  afterEach(() => {
    clearCachedWorkbenchSessionsForTests();
    vi.restoreAllMocks();
    if (prevRoot === undefined) {
      delete process.env.UXUI_OS_WORKSPACE_ROOT;
    } else {
      process.env.UXUI_OS_WORKSPACE_ROOT = prevRoot;
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("deduplicates concurrent workbench-session mint calls per tenant/role/port and isolates different principals", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowok-singleflight-"));
    const cowokDir = path.join(tmpDir, ".cowok-design");
    fs.mkdirSync(cowokDir, { recursive: true });
    fs.writeFileSync(path.join(cowokDir, "workbench-human.secret"), "test-secret-0123456789abcdef", "utf8");
    process.env.UXUI_OS_WORKSPACE_ROOT = tmpDir;

    let callSeq = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      callSeq += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ sessionToken: `tok-${callSeq}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const lock = {
      pid: 12345,
      host: "127.0.0.1",
      port: 49991,
      daemon_nonce: "nonce-1",
      hmac_key_hex: "00112233",
      schema_version: 48,
    };

    const batchA = await Promise.all(
      Array.from({ length: 10 }, () =>
        resolveHumanSessionHeader(lock, tmpDir!, {
          method: "POST",
          isHumanWorkbench: true,
          bffSessionToken: "bff-a",
          principal: { tenantId: "local-default", userId: "op-1", role: "editor" },
        })
      )
    );
    expect(batchA).toEqual(Array(10).fill("tok-1"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const otherTenant = await resolveHumanSessionHeader(lock, tmpDir!, {
      method: "POST",
      isHumanWorkbench: true,
      bffSessionToken: "bff-b",
      principal: { tenantId: "tenant-two", userId: "op-1", role: "editor" },
    });
    expect(otherTenant).toBe("tok-2");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("accepts optional sessionId on QcRunRequestSchema without strict drift", () => {
    const parsed = QcRunRequestSchema.parse({
      projectId: "proj-1",
      targetId: "CAP-123",
      html: "<main><h1>Test</h1></main>",
      sessionId: "sess-abc-123",
    });
    expect(parsed.sessionId).toBe("sess-abc-123");
  });
});
