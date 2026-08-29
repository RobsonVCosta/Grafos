import { spawnSync } from "node:child_process";
import { config } from "../config.js";

const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: "inherit", env: process.env });
  if (result.status !== 0) process.exit(result.status || 1);
};

run(process.execPath, ["server/cli/db-local.js", "start"]);
run(process.execPath, ["server/cli/db-setup.js"]);
run(process.execPath, ["server/cli/db-migrate.js"]);
run(process.execPath, ["server/cli/db-seed.js"]);

try {
  const response = await fetch(new URL("/api/health/ready", config.appOrigin), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(1500)
  });
  if (response.ok) {
    const health = await response.json();
    if (health?.status === "ready") {
      console.log(`GraphFlow is already running on ${config.appOrigin}`);
      process.exit(0);
    }
  }
} catch {
  // No GraphFlow process is listening yet; start it below.
}

await import("../index.js");
