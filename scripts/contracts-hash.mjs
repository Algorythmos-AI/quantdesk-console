// Write or check contracts/contracts.lock.json: the sha256 of every contract file and of the bundle.
// The same lock format and bundle digest as quantdesk-core's scripts/contracts_hash.py.
//   node scripts/contracts-hash.mjs --write | --check
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "contracts");
const LOCK = "contracts.lock.json";
const sha = (b) => createHash("sha256").update(b).digest("hex");

export function fileHashes() {
  const out = {};
  for (const n of readdirSync(dir).filter((f) => f.endsWith(".schema.json")).sort()) out[n] = sha(readFileSync(join(dir, n)));
  return out;
}
export function bundleDigest(files) {
  const lines = Object.keys(files).sort().map((n) => `${n}  ${files[n]}\n`).join("");
  return sha(Buffer.from(lines, "utf8"));
}
export function drift() {
  let lock;
  try {
    lock = JSON.parse(readFileSync(join(dir, LOCK), "utf8"));
  } catch {
    return [`${LOCK} unreadable`];
  }
  if (typeof lock !== "object" || lock === null || typeof lock.files !== "object") return [`${LOCK} is not a lock file`];
  const want = lock.files;
  const have = fileHashes();
  const out = [];
  for (const n of Object.keys(have)) if (!(n in want)) out.push(`${n}: not in the lock`);
  for (const n of Object.keys(want)) if (!(n in have)) out.push(`${n}: in the lock but missing`);
  for (const n of Object.keys(have)) if (n in want && have[n] !== want[n]) out.push(`${n}: sha256 differs from the lock`);
  if (lock.bundle_sha256 !== bundleDigest(want)) out.push("bundle_sha256 does not match the lock's own file list");
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) {
    const files = fileHashes();
    const text = JSON.stringify({ algorithm: "sha256", bundle_sha256: bundleDigest(files), files }, null, 2) + "\n";
    writeFileSync(join(dir, LOCK), text);
    console.log(`wrote ${join(dir, LOCK)}`);
  } else {
    const p = drift();
    for (const x of p) console.error(`contract drift: ${x}`);
    if (p.length === 0) console.log("contracts match the lock");
    process.exit(p.length ? 1 : 0);
  }
}
