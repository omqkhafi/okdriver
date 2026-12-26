// What `traces.ts` is told to do, and what its setup makes up. Apart and without imports, so that
// tools/traces can name them without the drivers' types.
export interface TraceScript {
  readonly engine: "postgres" | "mysql" | "mariadb";
  readonly scenario: string;
  /** The proxy: everything recorded goes through it. */
  readonly host: string;
  readonly port: number;
  /** The server itself, for the setup, which is never recorded (ADR 079 decision 4). */
  readonly direct: { readonly host: string; readonly port: number; readonly user: string; readonly database: string };
}

/** Made up, and searched for in every trace (tools/traces/traces.test.ts). */
export const PASSWORDS = {
  scram: "okd-trace-pw-scram",
  md5: "okd-trace-pw-md5",
  cleartext: "okd-trace-pw-clear",
  sha2: "okd-trace-pw-sha2",
  native: "okd-trace-pw-native",
  sha256: "okd-trace-pw-sha256",
  ed25519: "okd-trace-pw-ed25519",
  parsec: "okd-trace-pw-parsec",
} as const;
