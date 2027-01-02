import fs from "node:fs";
import { runBatch } from "./batch.js";

if (fs.existsSync(".env")) process.loadEnvFile();

try {
  await runBatch();
  process.exit(0);
} catch (err) {
  console.error("Fatal error:", err);
  process.exit(1);
}
