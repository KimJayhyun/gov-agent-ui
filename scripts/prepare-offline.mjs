import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const lockfile = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
const cache = fileURLToPath(new URL("../package/npm-cache", import.meta.url));
const tarballs = [...new Set(Object.values(lockfile.packages).flatMap(
  ({ resolved }) => resolved ? [resolved] : [],
))];

function runNpm(args) {
  const result = spawnSync("npm", [...args, "--cache", cache, "--logs-max=0", "--update-notifier=false"], {
    cwd: project,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const batchSize = 24;
for (let index = 0; index < tarballs.length; index += batchSize) {
  const batch = tarballs.slice(index, index + batchSize);
  runNpm(["cache", "add", "--prefer-offline", ...batch]);
  console.log(`Cached ${index + batch.length}/${tarballs.length} package tarballs`);
}
runNpm(["cache", "verify"]);
