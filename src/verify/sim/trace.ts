// What happened in a run, as canonical text: virtual time, connection, direction and what. No query text,
// parameter or cell value is ever given to it: message types, lengths, call names and error fields only.

export class Trace {
  private readonly lines: string[] = [];

  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  /** `>` client to server, `<` server to client, `-` neither. */
  add(connection: number | undefined, direction: ">" | "<" | "-", what: string): void {
    this.lines.push(`${this.now()} ${connection === undefined ? "-" : `c${connection}`} ${direction} ${what}`);
  }

  get text(): string {
    return `${this.lines.join("\n")}\n`;
  }
}

/** SHA-256, in hex. */
export async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
