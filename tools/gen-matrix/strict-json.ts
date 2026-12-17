// JSON.parse keeps the last of two equal keys without a word, and so does Bun.YAML.parse. A feature
// record with a duplicate key would then pass its schema with half of its content gone. This
// parser reports every duplicate key by JSON Pointer, so a check can fail it (ADR 054).
import type { Json } from "../schema/validate.ts";

export interface DuplicateKey {
  /** JSON Pointer to the object that has the key twice. */
  path: string;
  key: string;
}

export type StrictParse = { ok: true; value: Json; duplicates: DuplicateKey[] } | { ok: false; message: string };

const escapeSegment = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1");

export function parseStrictJson(text: string): StrictParse {
  let value: Json;
  try {
    value = JSON.parse(text) as Json;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  // The text is valid JSON now, so the scanner below only has to find keys.
  const duplicates: DuplicateKey[] = [];
  let at = 0;
  const skip = (): void => {
    while (at < text.length && " \t\r\n".includes(text[at] as string)) at++;
  };
  const readString = (): string => {
    const start = at;
    at++; // opening quote
    while (text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
    at++;
    return JSON.parse(text.slice(start, at)) as string;
  };
  const readValue = (path: string): void => {
    skip();
    const c = text[at];
    if (c === "{") {
      at++;
      const seen = new Set<string>();
      skip();
      if (text[at] === "}") {
        at++;
        return;
      }
      for (;;) {
        skip();
        const key = readString();
        if (seen.has(key)) duplicates.push({ path, key });
        seen.add(key);
        skip();
        at++; // colon
        readValue(`${path}/${escapeSegment(key)}`);
        skip();
        if (text[at++] === "}") return;
      }
    } else if (c === "[") {
      at++;
      skip();
      if (text[at] === "]") {
        at++;
        return;
      }
      for (let index = 0; ; index++) {
        readValue(`${path}/${index}`);
        skip();
        if (text[at++] === "]") return;
      }
    } else if (c === '"') {
      readString();
    } else {
      while (at < text.length && !",]} \t\r\n".includes(text[at] as string)) at++;
    }
  };
  readValue("");
  return { ok: true, value, duplicates };
}
