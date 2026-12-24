using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    (name = "main", worker = .mainWorker),
  ],
);

const mainWorker :Workerd.Worker = (
  modules = [
    (name = "worker", esModule = embed "../../.build/sim/worker.mjs"),
  ],
  # Fixed and no later than the pinned workerd release (see package.json).
  compatibilityDate = "2026-11-01",
  bindings = [
    (name = "EXPECTED", text = embed "../../.build/sim/bun.digest"),
  ],
);
