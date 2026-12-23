// What the driver holds of a caller's credentials (ADR 068). The password is in a `#` field, which no
// inspection, serializer or copy reads; only the engine's authentication step asks for it.
import type { Credentials, SealedCredentials } from "./contracts/index.ts";

const PRINTED = "[credentials]";

class Sealed implements SealedCredentials {
  readonly user: string;
  declare readonly database?: string;
  readonly #password: string | undefined;

  constructor(c: Credentials) {
    this.user = c.user;
    if (c.database !== undefined) this.database = c.database;
    this.#password = c.password;
  }

  password(): string | undefined {
    return this.#password;
  }

  toJSON(): string {
    return PRINTED;
  }

  /** Node's `util.inspect` and `console.log`, and Bun's `Bun.inspect` and `console.log`. */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return PRINTED;
  }
}

export const seal = (credentials: Credentials): SealedCredentials => new Sealed(credentials);
