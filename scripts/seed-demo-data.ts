/**
 * Thin entrypoint — real seed lives next to other API scripts.
 *
 *   pnpm seed:demo
 *   # or:
 *   pnpm --filter @ddcrm/api exec tsx scripts/seed-demo-data.ts
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const result = spawnSync(
  "pnpm",
  ["--filter", "@ddcrm/api", "exec", "tsx", "scripts/seed-demo-data.ts"],
  { cwd: root, stdio: "inherit", env: process.env },
);
process.exit(result.status ?? 1);
