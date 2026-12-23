// Hrana over HTTP (/v3/pipeline). The stream is the baton. This file owns the transport and the auth.
import { failure, isServiceError } from "../platform/failure.ts";
import { hranaError, type HranaBatch, type HranaBatchResult, type HranaCarrier, type HranaResult, type HranaStmt, type HranaStream } from "./hrana.ts";

export interface HttpOptions { readonly url: string; readonly token?: string }

export function httpCarrier(o: HttpOptions): HranaCarrier {
  async function post(body: unknown, signal: AbortSignal): Promise<{ baton: string | null; results: any[] }> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${o.url}/v3/pipeline`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(o.token === undefined ? {} : { authorization: `Bearer ${o.token}` }) },
        body: JSON.stringify(body),
        signal,
      });
      text = await response.text();
    } catch (e) {
      if (signal.aborted) throw failure("cancelled", "unknown", "aborted while in flight");
      throw failure("connection", "unknown", e instanceof Error ? e.message : String(e));
    }
    if (response.status === 401) throw failure("auth", "not-sent", text);
    if (!response.ok) {
      let parsed: { message?: string; code?: string } = {};
      try {
        parsed = JSON.parse(text);
      } catch {}
      if (parsed.code !== undefined) throw hranaError({ message: parsed.message ?? text, code: parsed.code });
      throw failure("connection", "unknown", `HTTP ${response.status}: ${text.slice(0, 200)}`);
    }
    return JSON.parse(text);
  }

  return {
    async stream(): Promise<HranaStream> {
      let baton: string | null = null;
      let open = true;
      async function send(request: unknown, last: boolean, signal: AbortSignal): Promise<any> {
        const reply = await post({ ...(baton === null ? {} : { baton }), requests: last ? [request, { type: "close" }] : [request] }, signal);
        baton = reply.baton;
        if (baton === null) open = false;
        const first = reply.results[0];
        if (first.type === "error") throw hranaError(first.error);
        return first.response.result;
      }
      return {
        execute: (stmt: HranaStmt, last, signal) => send({ type: "execute", stmt }, last, signal) as Promise<HranaResult>,
        batch: (batch: HranaBatch, last, signal) => send({ type: "batch", batch }, last, signal) as Promise<HranaBatchResult>,
        async close(signal) {
          if (!open || baton === null) return;
          open = false;
          try {
            await post({ baton, requests: [{ type: "close" }] }, signal);
          } catch (e) {
            if (!isServiceError(e)) throw e;
          }
        },
      };
    },
    async close() {},
  };
}
