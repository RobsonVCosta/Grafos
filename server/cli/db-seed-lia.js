import { seedLiaProduction } from "../lia-seed.js";
import { closePool } from "../db.js";

try {
  const result = await seedLiaProduction({
    ownerPassword: process.env.LIA_OWNER_PASSWORD,
    teamPassword: process.env.LIA_TEAM_PASSWORD
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await closePool();
}

