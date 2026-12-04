/**
 * Thin wrapper — prefer the package script:
 *
 *   pnpm import:rambo -- --file path/to.xlsx --mode dry-run
 *   pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts --file … --mode …
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const apiScript = resolve(__dirname, "../apps/api/scripts/import-rambo.ts");
const result = spawnSync(
  "pnpm",
  ["--filter", "@ddcrm/api", "exec", "tsx", "scripts/import-rambo.ts", ...process.argv.slice(2)],
  {
    stdio: "inherit",
    cwd: resolve(__dirname, ".."),
    shell: process.platform === "win32",
  },
);

if (result.error) {
  console.error(result.error.message);
  console.error(`Or run directly: pnpm --filter @ddcrm/api exec tsx ${apiScript}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
