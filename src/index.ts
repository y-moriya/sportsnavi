import dotenv from "dotenv";
import { runBatch } from "./batch.js";

dotenv.config();

try {
  await runBatch();
  process.exit(0);
} catch (err) {
  console.error("Fatal error:", err);
  process.exit(1);
}
