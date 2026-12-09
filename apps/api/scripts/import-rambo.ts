/**
 * RamboBook Phase 1 import CLI.
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts --file path/to.xlsx --mode dry-run
 *   pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts --file path/to.xlsx --mode commit
 *   pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts --mode commit --batch <uuid>
 *   pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts --mode rollback --batch <uuid>
 *
 * dry-run always creates an ImportBatch. commit without --batch runs dry-run then commit.
 * Review CSV is written to ./import-review-<batchId>.csv (and printed path).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { runWithActorContextAsync } from "../src/audit/actor-context";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { ImportService } from "../src/import/import.service";
import { geocodeMissingSites } from "../src/import/nominatim-geocoder";
import { createAppPrisma } from "../src/prisma/create-prisma";
import type { PrismaService } from "../src/prisma/prisma.service";

type Mode = "dry-run" | "commit" | "rollback" | "geocode";

function usage(): never {
  console.error(
    "Usage:\n" +
      "  import-rambo --file <path.xlsx> --mode dry-run|commit [--skip-geocode]\n" +
      "  import-rambo --mode commit|rollback --batch <uuid> [--skip-geocode]\n" +
      "  import-rambo --mode geocode [--batch <uuid>]\n" +
      "  import-rambo --file <path.xlsx> --mode commit   # dry-run then commit + geocode",
  );
  process.exit(1);
}

function parseArgs(argv: string[]): {
  file: string | null;
  mode: Mode;
  batch: string | null;
  skipGeocode: boolean;
} {
  let file: string | null = null;
  let mode: Mode | null = null;
  let batch: string | null = null;
  let skipGeocode = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--file") {
      file = argv[++i] ?? null;
    } else if (arg === "--mode") {
      const next = argv[++i];
      if (
        next === "dry-run" ||
        next === "commit" ||
        next === "rollback" ||
        next === "geocode"
      ) {
        mode = next;
      } else {
        usage();
      }
    } else if (arg === "--batch") {
      batch = argv[++i] ?? null;
    } else if (arg === "--skip-geocode") {
      skipGeocode = true;
    } else if (arg === "--help" || arg === "-h") {
      usage();
    }
  }

  if (!mode) usage();
  if (mode === "dry-run" && !file) usage();
  if (mode === "rollback" && !batch) usage();
  if (mode === "commit" && !batch && !file) usage();

  return { file, mode, batch, skipGeocode };
}

async function main(): Promise<void> {
  loadEnvFiles();
  const env = parseEnv();
  const { file, mode, batch, skipGeocode } = parseArgs(process.argv.slice(2));

  const prisma = createAppPrisma(env.DATABASE_URL);
  const imports = new ImportService(prisma as unknown as PrismaService);

  try {
    await runWithActorContextAsync(
      {
        source: "cli",
        actorUserId: null,
        actorLabel: "cli:import-rambo",
        requestId: null,
        ip: null,
      },
      async () => {
        if (mode === "dry-run") {
          const absolute = resolve(file!);
          const buffer = readFileSync(absolute);
          const summary = await imports.dryRun(buffer, basename(absolute));
          const csv = await imports.buildReviewCsv(summary.id);
          const csvPath = resolve(`import-review-${summary.id}.csv`);
          writeFileSync(csvPath, csv, "utf8");
          console.log(JSON.stringify(summary, null, 2));
          console.log(`Review CSV: ${csvPath}`);
          return;
        }

        if (mode === "rollback") {
          const summary = await imports.rollback(batch!);
          console.log(JSON.stringify(summary, null, 2));
          return;
        }

        if (mode === "geocode") {
          const geo = await geocodeMissingSites(prisma, {
            batchId: batch ?? undefined,
          });
          console.log("Geocode:", JSON.stringify(geo, null, 2));
          return;
        }

        // commit
        let batchId = batch;
        if (!batchId) {
          const absolute = resolve(file!);
          const buffer = readFileSync(absolute);
          const dry = await imports.dryRun(buffer, basename(absolute));
          batchId = dry.id;
          const csv = await imports.buildReviewCsv(batchId);
          const csvPath = resolve(`import-review-${batchId}.csv`);
          writeFileSync(csvPath, csv, "utf8");
          console.log("Dry-run:", JSON.stringify(dry, null, 2));
          console.log(`Review CSV: ${csvPath}`);
        }

        const summary = await imports.commit(batchId);
        console.log(JSON.stringify(summary, null, 2));

        if (!skipGeocode) {
          const geo = await geocodeMissingSites(prisma, { batchId });
          console.log("Geocode:", JSON.stringify(geo, null, 2));
        }
      },
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
