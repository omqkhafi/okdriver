// Hrana over HTTP (`/v3/pipeline`). A stream is the baton. This file owns the transport and the token.
import type { SealedCredentials } from "../../platform/contracts/index.ts";
import { carrierFailure, serverFailure, type HranaCarrier, type HranaRequest, type HranaStream } from "./hrana.ts";

interface Reply {
  baton: string | null;
  results: ({ type: "ok"; response: unknown } | { type: "error"; error: { code?: string } })[];
}

export function httpCarrier(url: string, credentials: SealedCredentials): HranaCarrier {
  const endpoint = `${url.replace(/\/+$/, "")}/v3/pipeline`;
  async function post(body: unknown, signal: AbortSignal): Promise<Reply> {
    let response: Response;
    let parsed: Reply & { code?: string };
    try {
      const token = credentials.password();
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
        signal,
        // A redirect could send the token elsewhere, or over plaintext. `error` is not in every runtime.
        redirect: "manual",
      });
      if (response.status === 401 || response.status === 403) {
        await response.text().catch(() => {});
        throw carrierFailure("auth", "not-sent");
      }
      parsed = (await response.json()) as typeof parsed;
    } catch (e) {
      if (typeof e === "object" && e !== null && "classified" in e) throw e;
      // `fetch` does not say whether the request left.
      throw carrierFailure("connection", "unknown");
    }
    if (response.ok && Array.isArray(parsed?.results)) return parsed;
    throw typeof parsed?.code === "string" ? serverFailure(parsed.code) : carrierFailure("connection", "unknown");
  }

  return {
    async stream(): Promise<HranaStream> {
      let baton: string | null = null;
      let started = false;
      const exchange = async (requests: (HranaRequest | { type: "close" })[], signal: AbortSignal): Promise<Reply> => {
        // A stream the server closed is not opened again under the caller: that would be another one.
        if (started && baton === null) throw serverFailure("STREAM_EXPIRED");
        const reply = await post({ ...(baton === null ? {} : { baton }), requests }, signal);
        started = true;
        baton = reply.baton;
        return reply;
      };
      return {
        async send(request, last, signal) {
          const first = (await exchange(last ? [request, { type: "close" }] : [request], signal)).results[0];
          if (first === undefined) throw carrierFailure("protocol", "unknown");
          if (first.type === "error") throw serverFailure(first.error.code);
          return first.response;
        },
        async close(signal) {
          if (baton !== null) await exchange([{ type: "close" }], signal);
        },
      };
    },
    async close() {},
  };
}
