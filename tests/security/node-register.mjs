// Resolves `bun:test` to node-test.mjs.
import { registerHooks } from "node:module";

const shim = new URL("node-test.mjs", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "bun:test" ? { url: shim, shortCircuit: true } : next(specifier, context)) });
