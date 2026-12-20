import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function main() {
  const { tsImport } = await import("tsx/esm/api");
  const bridgeMod = await tsImport(
    path.join(REPO_ROOT, "src/features/flow/utils/html-sandbox-bridge.ts"),
    import.meta.url,
  );
  const source = bridgeMod.buildStaticExternalBridgeScriptSource();
  const outPath = path.join(REPO_ROOT, "public/cowok-sandbox-bridge.js");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, source, "utf8");
  console.log(`Generated ${path.relative(REPO_ROOT, outPath)} (${Buffer.byteLength(source, "utf8")} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
