// PostgreSQL messages, protocol 3.0 and 3.2, read for a recording (ADR 079). Its own reader, not the one of
// `src/engines`. Every message is read to its last byte or nothing of it is written.
import { Body, Handles, Malformed, read, textOf, type Entry, type Raw, type Read, type Reader, type Shared } from "./body.ts";

const AUTHENTICATION: Readonly<Record<number, string>> = {
  0: "Ok",
  2: "KerberosV5",
  3: "CleartextPassword",
  5: "MD5Password",
  7: "GSS",
  8: "GSSContinue",
  9: "SSPI",
  10: "SASL",
  11: "SASLContinue",
  12: "SASLFinal",
};

/** Backend messages with no body. */
const BARE_SERVER: Readonly<Record<string, string>> = { I: "EmptyQueryResponse", "1": "ParseComplete", "2": "BindComplete", "3": "CloseComplete", n: "NoData", s: "PortalSuspended", c: "CopyDone" };
const BARE_CLIENT: Readonly<Record<string, string>> = { S: "Sync", H: "Flush", X: "Terminate", c: "CopyDone" };

const CLIENT: Readonly<Record<string, string>> = { ...BARE_CLIENT, Q: "Query", P: "Parse", B: "Bind", D: "Describe", E: "Execute", C: "Close", d: "CopyData", f: "CopyFail", F: "FunctionCall", p: "AuthResponse" };
const SERVER: Readonly<Record<string, string>> = {
  ...BARE_SERVER,
  R: "Authentication",
  K: "BackendKeyData",
  S: "ParameterStatus",
  Z: "ReadyForQuery",
  T: "RowDescription",
  D: "DataRow",
  C: "CommandComplete",
  t: "ParameterDescription",
  E: "ErrorResponse",
  N: "NoticeResponse",
  A: "NotificationResponse",
  G: "CopyInResponse",
  H: "CopyOutResponse",
  W: "CopyBothResponse",
  d: "CopyData",
  v: "NegotiateProtocolVersion",
  V: "FunctionCallResponse",
};

/** The first OID a server gives an object of its own making: it differs from one database to another. */
const FIRST_USER_OID = 16384;
/** The field codes of an error or notice. Any other is written as `?`. */
const ERROR_FIELDS = "SVCMDHPpqWstcdnFLR";

export class PostgresReader implements Reader {
  /** Until the first ReadyForQuery no length is written: names and the authentication exchange. */
  private login = true;
  private readonly statements = new Handles("stmt");
  private readonly portals = new Handles("portal");
  private readonly types = new Handles("type");
  private readonly tables = new Handles("table");

  private readonly shared: Shared;
  private readonly connection: number;

  constructor(shared: Shared, connection: number) {
    this.shared = shared;
    this.connection = connection;
  }

  cutName(up: boolean, type: string): string {
    if (type === "startup") return "Startup";
    if (type === "cancel") return "CancelRequest";
    if (type === "ssl") return "SSLRequest";
    return (up ? CLIENT : SERVER)[type] ?? "Unknown";
  }

  client(bytes: Uint8Array, length: number, whole: boolean, type: string): Read {
    if (type === "startup" || type === "cancel" || type === "ssl") return this.untyped(new Body(bytes), whole, type);
    const name = CLIENT[type];
    if (name === undefined) return this.unknown(bytes, type);
    const out = read(name, !this.login && type !== "p");
    if (!whole) return out;
    const b = new Body(bytes);
    b.take(5);
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    switch (type) {
      case "Q":
        add("sql", b.cstring());
        break;
      case "P":
        add("statement", this.named(this.statements, b.cstring()));
        add("sql", b.cstring());
        add("paramTypes", this.typeList(b));
        break;
      case "B": {
        add("portal", this.named(this.portals, b.cstring()));
        add("statement", this.named(this.statements, b.cstring()));
        add("paramFormats", this.shorts(b));
        add("values", this.values(b));
        add("resultFormats", this.shorts(b));
        break;
      }
      case "D":
      case "C": {
        const kind = b.u8();
        if (kind !== 0x53 && kind !== 0x50) throw new Malformed();
        add("kind", kind === 0x53 ? "S" : "P");
        add("name", this.named(kind === 0x53 ? this.statements : this.portals, b.cstring()));
        break;
      }
      case "E":
        add("portal", this.named(this.portals, b.cstring()));
        add("maxRows", b.u32());
        break;
      case "d":
      case "p":
        add("data", b.rest());
        break;
      case "f":
        add("text", b.cstring());
        break;
      case "F":
        add("function", b.u32());
        add("data", b.rest());
        break;
    }
    b.done();
    return out;
  }

  server(bytes: Uint8Array, length: number, whole: boolean, type: string): Read {
    if (type === "ssl-answer") {
      if (bytes[0] === 0x4e) return read("SSLResponse");
      // `S` or `G`: everything behind this byte is encrypted.
      throw new Malformed(bytes[0] === 0x53 || bytes[0] === 0x47 ? "encrypted" : "malformed");
    }
    const name = SERVER[type];
    if (name === undefined) return this.unknown(bytes, type);
    const out = read(name, !this.login);
    if (name === "ReadyForQuery") this.login = false;
    if (name === "Authentication") out.sized = false;
    if (!whole) return out;
    const b = new Body(bytes);
    b.take(5);
    const add = (field: string, value: Raw): void => void out.fields.push([field, value]);
    switch (type) {
      case "R": {
        const code = b.u32();
        const method = AUTHENTICATION[code];
        if (method === undefined) throw new Malformed();
        add("data", b.rest());
        return { ...out, name: `Authentication${method}`, rule: "Authentication" };
      }
      case "K": {
        const pid = b.u32();
        this.shared.backends.set(pid, `<pid:c${this.connection}>`);
        add("pid", `<pid:c${this.connection}>`);
        add("secret", b.rest());
        break;
      }
      case "S": {
        const key = b.cstring();
        const value = b.cstring();
        if (textOf(key) === "server_version") this.shared.version ??= textOf(value);
        add("name", key);
        add("value", value);
        break;
      }
      case "Z": {
        const status = String.fromCharCode(b.u8());
        if (!"ITE".includes(status)) throw new Malformed();
        add("status", status);
        break;
      }
      case "T": {
        const columns: Entry[] = [];
        for (let i = b.u16(); i > 0; i--) {
          const column = b.cstring();
          const table = b.u32();
          columns.push([
            ["name", column],
            ["table", table === 0 ? 0 : this.tables.of(table)],
            ["attribute", b.i16()],
            ["type", this.oid(b.u32())],
            ["size", b.i16()],
            ["modifier", b.i32()],
            ["format", b.u16()],
          ]);
        }
        add("columns", columns);
        break;
      }
      case "D":
        add("values", this.values(b));
        break;
      case "C":
        add("tag", b.cstring());
        break;
      case "t":
        add("paramTypes", this.typeList(b));
        break;
      case "E":
      case "N": {
        let present = "";
        const rest: number[] = [];
        for (let code = b.u8(); code !== 0; code = b.u8()) {
          const letter = String.fromCharCode(code);
          const value = b.cstring();
          present += ERROR_FIELDS.includes(letter) ? letter : "?";
          if (letter === "S") add("severity", value);
          else if (letter === "V") add("severityName", value);
          else if (letter === "C") add("code", value);
          // Everything else is the server's text: the message, the detail, the names of what it is about.
          else rest.push(...value, 0x20);
        }
        add("present", present);
        if (rest.length > 0) add("text", Uint8Array.from(rest));
        break;
      }
      case "A": {
        const pid = b.u32();
        add("pid", this.shared.backends.get(pid) ?? "<pid?>");
        add("channel", b.cstring());
        add("text", b.cstring());
        break;
      }
      case "G":
      case "H":
      case "W":
        add("format", b.u8());
        add("columnFormats", this.shorts(b));
        break;
      case "d":
        add("data", b.rest());
        break;
      case "v": {
        add("version", b.u32());
        const options: number[] = [];
        for (let i = b.u32(); i > 0; i--) options.push(...b.cstring(), 0x20);
        if (options.length > 0) add("options", Uint8Array.from(options));
        break;
      }
      case "V": {
        const size = b.i32();
        add("value", size < 0 ? null : b.take(size));
        break;
      }
    }
    b.done();
    return out;
  }

  private untyped(b: Body, whole: boolean, type: string): Read {
    if (!whole) throw new Malformed();
    b.u32();
    const code = b.u32();
    if (type === "ssl") {
      b.done();
      return read(code === 80877103 ? "SSLRequest" : "GSSENCRequest");
    }
    if (type === "cancel") {
      const out = read("CancelRequest", false);
      const pid = b.u32();
      out.fields.push(["pid", this.shared.backends.get(pid) ?? "<pid?>"], ["secret", b.rest()]);
      return out;
    }
    if (code >>> 16 !== 3) throw new Malformed();
    const params: Entry[] = [];
    for (let key = b.cstring(); key.length > 0; key = b.cstring())
      params.push([
        ["name", key],
        ["value", b.cstring()],
      ]);
    b.done();
    const out = read("Startup", false);
    out.fields.push(["protocol", `${code >>> 16}.${code & 0xffff}`], ["params", params]);
    return out;
  }

  private unknown(bytes: Uint8Array, type: string): Read {
    // A type is a letter or a digit. Anything else means the stream is not where it seems to be.
    if (!/^[A-Za-z0-9]$/.test(type)) throw new Malformed();
    const out = read("Unknown", !this.login);
    out.fields.push(["code", type.charCodeAt(0)], ["data", bytes.subarray(5)]);
    return out;
  }

  private named(handles: Handles, name: Uint8Array): string {
    // Kept as a key only: the recording holds the placeholder.
    return name.length === 0 ? "" : handles.of(String.fromCharCode(...name.subarray(0, 256)));
  }

  private oid(oid: number): number | string {
    return oid < FIRST_USER_OID ? oid : this.types.of(oid);
  }

  private typeList(b: Body): (number | string)[] {
    const out: (number | string)[] = [];
    for (let i = b.u16(); i > 0; i--) out.push(this.oid(b.u32()));
    return out;
  }

  private shorts(b: Body): number[] {
    const out: number[] = [];
    for (let i = b.u16(); i > 0; i--) out.push(b.u16());
    return out;
  }

  private values(b: Body): (Uint8Array | null)[] {
    const out: (Uint8Array | null)[] = [];
    for (let i = b.u16(); i > 0; i--) {
      const size = b.i32();
      out.push(size < 0 ? null : b.take(size));
    }
    return out;
  }
}
