import type { CapabilitySet, EngineDescriptor, ServerFacts, WireSink } from "../../platform/contracts/index.ts";
import { pgCodecs } from "./codecs.ts";
import { PgCore } from "./core.ts";
import { pgErrors } from "./errors.ts";

export const postgresDescriptor: EngineDescriptor = {
  id: "postgres",
  class: "wire",
  contractVersion: "fs01c-provisional",
  transactions: { begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK" },
  errors: pgErrors,
  codecs: pgCodecs,
  capabilities(facts: ServerFacts): CapabilitySet {
    const major = parseInt(facts.params.server_version ?? facts.version, 10);
    return {
      pipelining: false,
      protocolPrepared: Number.isFinite(major) && major >= 8,
      interactiveTransactions: facts.observedTx !== "unknown",
      savepoints: false,
      returning: false,
      streamingResults: false,
      bulkLoad: false,
      notifications: false,
      changeStream: false,
      cancel: "none",
      int64: "bigint",
      multiResult: false,
    };
  },
};

export const newPgCore = (sink: WireSink): PgCore => new PgCore(sink, pgCodecs);
export { PgCore };
