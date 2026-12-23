// libSQL server: the URL's scheme picks the carrier.
import type { SealedCredentials, ServiceEngine } from "../../platform/contracts/index.ts";
import { classify, hranaCore } from "./hrana.ts";
import { httpCarrier } from "./hrana-http.ts";
import { wsCarrier } from "./hrana-ws.ts";
import { claims, serviceEngine } from "./shared.ts";

/**
 * A caller's abort releases the caller only: over HTTP the statement was not applied and over
 * WebSocket it was (FS-23), so nothing is promised. The end of a transaction is asked for after an error.
 */
export const libsqlCapabilities = claims({ cancel: "local-only", int64: "bigint", interactiveTransactions: true, implicitCommitDetection: "partial" });

export interface LibsqlOptions {
  /** Needed for an `http` or `ws` URL: a URL's form alone never turns TLS off (ADR 068). */
  readonly tls?: "disable" | undefined;
}

/** A message names no part of the URL: it may hold a secret. */
function carrierFor(url: string, { tls }: LibsqlOptions): typeof httpCarrier {
  let parsed: URL | undefined;
  try {
    parsed = new URL(url);
  } catch {}
  if (parsed === undefined || parsed.username !== "" || parsed.password !== "" || parsed.search !== "" || parsed.hash !== "") {
    throw new TypeError("libsql: the URL must hold a scheme, a host and a path only; give the token as `token`");
  }
  const plain = parsed.protocol === "http:" || parsed.protocol === "ws:";
  if (!plain && parsed.protocol !== "https:" && parsed.protocol !== "wss:") throw new TypeError("libsql: the URL scheme must be http, https, ws or wss");
  if (plain !== (tls === "disable")) throw new TypeError('libsql: an http or ws URL needs `tls: "disable"`, and an https or wss URL takes none');
  return parsed.protocol.startsWith("http") ? httpCarrier : wsCarrier;
}

export function libsqlEngine(url: string, options: LibsqlOptions = {}): ServiceEngine {
  const carrier = carrierFor(url, options);
  return serviceEngine("libsql", libsqlCapabilities, (credentials: SealedCredentials) => hranaCore(carrier(url, credentials)), classify);
}
