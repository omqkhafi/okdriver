// The event contract every core in this study implements. Byte arguments come as (buf, off, len): a window on `buf` that is valid only
// during the call (the lifetime rule of research/fs-03). `len` is -1 for a NULL column. Strings are decoded UTF-8.
export interface Events {
  authenticationOk(): void;
  authenticationCleartextPassword(): void;
  authenticationMD5Password(buf: Uint8Array, off: number, len: number): void;
  authenticationSASL(): void;
  authenticationSASLMechanism(mechanism: string): void;
  authenticationSASLContinue(buf: Uint8Array, off: number, len: number): void;
  authenticationSASLFinal(buf: Uint8Array, off: number, len: number): void;
  authenticationUnknown(code: number, buf: Uint8Array, off: number, len: number): void;
  parameterStatus(name: string, value: string): void;
  backendKeyData(pid: number, secret: number): void;
  readyForQuery(status: number): void;
  rowDescription(count: number): void;
  rowDescriptionField(name: string, tableOid: number, column: number, typeOid: number, typeSize: number, typeMod: number, format: number): void;
  dataRow(count: number): void;
  dataRowColumn(buf: Uint8Array, off: number, len: number): void;
  commandComplete(commandTag: string): void;
  errorResponse(): void;
  errorResponseField(code: number, value: string): void;
  noticeResponse(): void;
  noticeResponseField(code: number, value: string): void;
  parseComplete(): void;
  bindComplete(): void;
  unknownMessage(tag: number, buf: Uint8Array, off: number, len: number): void;
}

export const EVENT_NAMES = [
  'authenticationOk', 'authenticationCleartextPassword', 'authenticationMD5Password', 'authenticationSASL', 'authenticationSASLMechanism',
  'authenticationSASLContinue', 'authenticationSASLFinal', 'authenticationUnknown', 'parameterStatus', 'backendKeyData', 'readyForQuery',
  'rowDescription', 'rowDescriptionField', 'dataRow', 'dataRowColumn', 'commandComplete', 'errorResponse', 'errorResponseField',
  'noticeResponse', 'noticeResponseField', 'parseComplete', 'bindComplete', 'unknownMessage',
] as const satisfies readonly (keyof Events)[];

/** What every core module exports. */
export interface CoreLike { push(chunk: Uint8Array): void; readonly midMessage: boolean }
export type CoreCtor = new (sink: Events) => CoreLike;
