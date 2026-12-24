// Waits until a login and a query go through the pooler. The last error is what is printed.
import { open } from "./pooled.ts";

const end = Date.now() + 90_000;
for (;;) {
  const { pool } = open({ connectTimeoutMs: 5000 });
  try {
    await pool.query("select 1");
    await pool.close();
    break;
  } catch (error) {
    await pool.close();
    if (Date.now() > end) {
      console.error(String(error));
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
process.exit(0);
