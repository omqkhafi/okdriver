// The code above the contract. It runs unchanged against every target (rules.json).
import type { Effects, Rows, ServiceCore, ServiceFacts, ServiceTransaction, Statement } from "../../contracts/service-core.ts";
import { failure } from "./failure.ts";

/** What a capability model would publish, derived from facts only. */
export function capabilitySet(facts: ServiceFacts) {
  const c = facts.capabilities;
  return {
    interactiveTransactions: c.interactiveTransactions,
    atomicBatch: c.atomicBatch,
    cancel: c.cancel,
    abortReleasesCaller: c.abortReleasesCaller,
    int64: c.int64,
  };
}

export class Session {
  private constructor(private readonly core: ServiceCore, readonly facts: ServiceFacts) {}

  static async connect(core: ServiceCore, signal: AbortSignal): Promise<Session> {
    return new Session(core, await core.open(signal));
  }

  get capabilities() {
    return capabilitySet(this.facts);
  }
  query(statement: Statement, signal: AbortSignal): Promise<Rows> {
    return this.core.query(statement, signal);
  }
  run(statement: Statement, signal: AbortSignal): Promise<Effects> {
    return this.core.run(statement, signal);
  }
  batch(statements: readonly Statement[], signal: AbortSignal): Promise<readonly Effects[]> {
    return this.core.batch(statements, signal);
  }
  transaction(signal: AbortSignal): Promise<ServiceTransaction> {
    if (!this.capabilities.interactiveTransactions || this.core.openTransaction === undefined) {
      return Promise.reject(failure("capability", "not-sent", "interactive transactions are not available"));
    }
    return this.core.openTransaction(signal);
  }
  close(): Promise<void> {
    return this.core.close();
  }
}
