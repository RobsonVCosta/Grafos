import { seedProjectGraph } from "../seed.js";
import { closePool } from "../db.js";

try {
  const result = await seedProjectGraph();
  console.log(JSON.stringify(result, null, 2));
} finally {
  await closePool();
}

