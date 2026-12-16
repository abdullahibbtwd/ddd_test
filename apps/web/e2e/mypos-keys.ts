import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Throw-away RSA key pair for the myPOS e2e flow (never a real credential).
 *
 * The API runs with a config pack built from it, so the checkout form is signed
 * with `privateKey` and the spec can play "myPOS" by signing the webhook with
 * the same key (the pack's `pc` is the matching public key). Persisted so the
 * Playwright config (API server env) and the spec (worker) agree on one pair.
 */
const CACHE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../node_modules/.cache/ddcrm-e2e/mypos-keys.json",
);

export const MYPOS_E2E_CHECKOUT_URL = "https://www.mypos.com/vmp/checkout-test/";

export type MyposE2eKeys = { privateKey: string; publicKey: string; configPack: string };

export function loadMyposE2eKeys(): MyposE2eKeys {
  if (existsSync(CACHE)) {
    return JSON.parse(readFileSync(CACHE, "utf8")) as MyposE2eKeys;
  }
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const configPack = Buffer.from(
    JSON.stringify({
      sid: "000000000000010",
      cn: "61938166610",
      pk: privateKey,
      pc: publicKey,
      idx: 1,
    }),
  ).toString("base64");
  const keys = { privateKey, publicKey, configPack };
  mkdirSync(path.dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(keys), "utf8");
  return keys;
}
