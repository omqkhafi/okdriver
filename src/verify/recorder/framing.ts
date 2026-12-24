// Where one protocol message ends and the next begins, for PostgreSQL and the MySQL protocol, plaintext
// only. Deliberately not the readers of `src/engines`: one bug must not hide in both. The fault proxy and
// the wire recorder both cut their streams here (ADR 079). It keeps the header bytes of the message being
// read and nothing else of the stream: a message is a type and a length.

export type Protocol = "postgres" | "mysql";
/** `up`: client to server. `down`: server to client. */
export type Direction = "up" | "down";

export interface Message {
  /** PostgreSQL: the type byte, or `startup`, `cancel`, `ssl`. MySQL: `greeting`, `err`, `command:03`, `packet:2`. */
  readonly type: string;
  /** Bytes, header included. */
  readonly length: number;
}

/** What the two directions of one connection have to know of each other. */
export interface Link {
  /** The client asked for TLS or GSS: the server answers with one bare byte. */
  bare: boolean;
}

export class Framer {
  /** Messages completed. The one being read has this index. */
  index = 0;
  /** Stream offset at which the message being read begins. */
  start = 0;
  /** Its total length, once its header is read. */
  length: number | undefined;
  /** The message being read, or the last one, declares a length no message of the protocol has. */
  bad = false;
  /** Of the message whose header is read, or the last one. */
  type = "";
  private readonly head: number[] = [];
  private seen = 0;
  /** PostgreSQL up: the startup messages have no type byte. */
  private untyped: boolean;

  private readonly protocol: Protocol;
  private readonly direction: Direction;
  private readonly link: Link;

  constructor(protocol: Protocol, direction: Direction, link: Link) {
    this.protocol = protocol;
    this.direction = direction;
    this.link = link;
    this.untyped = protocol === "postgres" && direction === "up";
  }

  /** Bytes of the message being read that are still to come, once its header is read. */
  get remaining(): number | undefined {
    return this.length === undefined ? undefined : this.length - this.seen;
  }

  /** Takes the next byte of the stream. Returns the message that this byte completes. */
  push(byte: number): Message | undefined {
    this.seen++;
    if (this.length === undefined) {
      this.head.push(byte);
      this.header();
    }
    return this.complete();
  }

  /** Takes `count` bytes of the body at once: at most `remaining`. */
  skip(count: number): Message | undefined {
    this.seen += count;
    return this.complete();
  }

  private complete(): Message | undefined {
    if (this.length === undefined || this.seen < this.length) return undefined;
    const message = { type: this.type, length: this.length };
    this.index++;
    this.start += this.length;
    this.seen = 0;
    this.length = undefined;
    this.head.length = 0;
    return message;
  }

  private header(): void {
    const h = this.head;
    if (this.protocol === "mysql") {
      if (h.length < 4) return;
      const payload = h[0]! | (h[1]! << 8) | (h[2]! << 16);
      // The first payload byte is read for a type only where it is no value of a row: see below.
      if (payload > 0 && h.length < 5) return;
      const sequence = h[3]!;
      const first = payload > 0 ? h[4]! : -1;
      if (this.direction === "up") this.type = sequence === 0 && first >= 0 ? `command:${first.toString(16).padStart(2, "0")}` : `login:${sequence}`;
      // 0xff is no first byte of a row, so it names an error. Any other byte of a reply may be data.
      else this.type = this.index === 0 ? "greeting" : first === 0xff ? "err" : `packet:${sequence}`;
      this.length = 4 + payload;
      return;
    }
    if (this.direction === "down" && this.link.bare) {
      this.link.bare = false;
      this.type = "ssl-answer";
      this.length = 1;
      return;
    }
    if (this.untyped) {
      if (h.length < 8) return;
      const code = int32(h, 4);
      if (code === 80877103 || code === 80877104) {
        this.type = "ssl";
        this.link.bare = true;
      } else {
        this.type = code === 80877102 ? "cancel" : "startup";
        this.untyped = false;
      }
      this.bad = int32(h, 0) < 8;
      this.length = Math.max(8, int32(h, 0));
      return;
    }
    if (h.length < 5) return;
    this.type = String.fromCharCode(h[0]!);
    this.bad = int32(h, 1) < 4;
    this.length = Math.max(5, 1 + int32(h, 1));
  }
}

const int32 = (h: readonly number[], o: number): number => ((h[o]! << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) >>> 0;
