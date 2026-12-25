// Looks for a secret in a text: as it is, in hex, in base64 at each of the three alignments, and in
// pieces. It knows nothing of the recorder.
const bytesOf = (secret: string | Uint8Array): Uint8Array => (typeof secret === "string" ? new TextEncoder().encode(secret) : secret);
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const base64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const latin1 = (b: Uint8Array): string => String.fromCharCode(...b);
const utf8 = new TextDecoder();

/** Every window of `size` characters, or the whole where it is shorter. */
function pieces(form: string, size: number): string[] {
  if (form.length <= size) return [form];
  return Array.from({ length: form.length - size + 1 }, (_, i) => form.slice(i, i + size));
}

/** The forms of `secret` found in `text`, by name. Empty: none. A secret under 4 bytes is not looked for. */
export function found(text: string, secret: string | Uint8Array): string[] {
  const b = bytesOf(secret);
  if (b.length < 4) return [];
  const out = new Set<string>();
  const look = (name: string, form: string, size: number): void => {
    if (pieces(form, size).some((piece) => text.includes(piece))) out.add(name);
  };
  look("raw", latin1(b), 8);
  look("raw", utf8.decode(b), 8);
  look("hex", hex(b), 16);
  look("hex", hex(b).toUpperCase(), 16);
  for (let shift = 0; shift < 3; shift++) {
    const whole = base64(Uint8Array.of(...new Uint8Array(shift), ...b));
    // The characters that also hold a neighbour's bits differ with the neighbour: left out.
    const inner = whole.replace(/=+$/, "").slice(Math.ceil((shift * 4) / 3), -2);
    if (inner.length >= 6) look("base64", inner, 11);
  }
  return [...out];
}

/** The names of the secrets found. */
export const leaked = (text: string, secrets: Readonly<Record<string, string | Uint8Array>>): string[] => Object.entries(secrets).flatMap(([name, secret]) => found(text, secret).map((form) => `${name} (${form})`));

export function random(length = 24): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => alphabet[b % alphabet.length]).join("");
}
