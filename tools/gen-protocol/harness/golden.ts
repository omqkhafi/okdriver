// fixtures/golden.json: the SHA-256 of what the hand-written cores told their sink on each stream of the
// equality tests, recorded from them before they were deleted (ADR 070). A change of what a core means
// changes a hash: record it again in that change, with its reason.
import { createHash } from "node:crypto";
import recorded from "../fixtures/golden.json" with { type: "json" };

export const golden: Readonly<Record<string, string>> = recorded;
export const hashed = (trace: readonly string[]): string => createHash("sha256").update(trace.join("\n")).digest("hex");
