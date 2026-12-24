// The simulator on workerd (ADR 077): the same seeds as on the other runtimes, against the digest that
// Bun printed for this commit. No socket is opened: the network is the simulator's. Bundled first, as
// .github/workflows/ci.yml does, because workerd loads JavaScript only.
import { digest } from "../../tools/sim/digest.ts";

export default {
  async test(_controller: unknown, env: { EXPECTED: string }): Promise<void> {
    const expected = env.EXPECTED.split("\n");
    const found = (await digest()).split("\n");
    const differs = expected.findIndex((line, index) => line !== found[index]);
    if (differs !== -1 || found.length !== expected.length)
      throw new Error(`the trace differs from Bun's: expected "${expected[differs]}", got "${found[differs]}"`);
    console.log(`simulator ok: ${found.length - 1} traces equal to Bun's`);
  },
};
