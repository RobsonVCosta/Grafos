import { spawnSync } from "node:child_process";

for (const args of [["server/cli/prepare-test-db.js"], ["--test", "tests/integration/api.test.js"]]) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env: process.env });
  if (result.status !== 0) process.exit(result.status || 1);
}
