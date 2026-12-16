import { describe, expect, it } from "vitest";
import {
  DEFAULT_ADMIN_DAEMON_PORT,
  DEFAULT_ADMIN_PORT,
  DEFAULT_DEV_MFA_CODE,
  PROHIBITED_PORTS,
  parseLaunchArgs,
} from "../../scripts/launch-superadmin-portal.mjs";

describe("SuperAdmin portal CLI trigger argument & port guards", () => {
  it("uses isolated default ports and dev operator defaults", () => {
    const parsed = parseLaunchArgs([], {});
    expect(parsed.port).toBe(DEFAULT_ADMIN_PORT);
    expect(parsed.daemonPort).toBe(DEFAULT_ADMIN_DAEMON_PORT);
    expect(parsed.mfaCode).toBe(DEFAULT_DEV_MFA_CODE);
    expect(parsed.portalUrl).toBe(`http://127.0.0.1:${DEFAULT_ADMIN_PORT}/admin`);
    expect(parsed.allowlist).toContain("ops-admin@cowok.design=SUPER_ADMIN");
  });

  it("supports custom ports, operator email, workspace, and lifecycle flags", () => {
    const parsed = parseLaunchArgs(
      [
        "--port",
        "4490",
        "--daemon-port=4491",
        "--email",
        "founder@cowok.design",
        "--mfa",
        "654321",
        "--open",
        "--skip-build",
        "--check-only",
      ],
      {}
    );
    expect(parsed.port).toBe(4490);
    expect(parsed.daemonPort).toBe(4491);
    expect(parsed.operatorEmail).toBe("founder@cowok.design");
    expect(parsed.allowlist).toContain("founder@cowok.design=SUPER_ADMIN");
    expect(parsed.mfaCode).toBe("654321");
    expect(parsed.openBrowser).toBe(true);
    expect(parsed.skipBuild).toBe(true);
    expect(parsed.checkOnly).toBe(true);
    expect(parsed.portalUrl).toBe("http://127.0.0.1:4490/admin");
  });

  it("rejects all prohibited workspace ports on either UI or daemon port", () => {
    for (const badPort of PROHIBITED_PORTS) {
      expect(() => parseLaunchArgs(["--port", String(badPort)], {})).toThrow(/Prohibited/i);
      expect(() => parseLaunchArgs(["--daemon-port", String(badPort)], {})).toThrow(/Prohibited/i);
    }
  });

  it("rejects colliding UI and daemon ports or malformed MFA codes", () => {
    expect(() => parseLaunchArgs(["--port", "4390", "--daemon-port", "4390"], {})).toThrow(
      /different ports/i
    );
    expect(() => parseLaunchArgs(["--mfa", "123"], {})).toThrow(/6 digits/i);
  });
});
