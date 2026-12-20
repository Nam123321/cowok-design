import { defineConfig } from "vitest/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_FS_ALLOW = Array.from(
  new Set([__dirname, os.tmpdir(), fs.realpathSync(os.tmpdir())])
);

export default defineConfig({
  server: {
    fs: {
      allow: TEST_FS_ALLOW,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@cowok-design/shared-types": path.resolve(__dirname, "./packages/shared-types/src/index.ts"),
      "@cowok-design/builtin-skills": path.resolve(__dirname, "./packages/builtin-skills/src/index.ts"),
      "@cowok-design/ui-shell": path.resolve(__dirname, "./packages/ui-shell/src/index.ts"),
    },
  },
  test: {
    globalSetup: ["./vitest.globalSetup.ts"],
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.agent/**", "**/.worktrees/**"],
  },
});
