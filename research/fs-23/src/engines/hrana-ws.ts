// Hrana over WebSocket (hrana3). One socket, many streams. This file owns the transport and the auth.
import { failure } from "../platform/failure.ts";
import { hranaError, type HranaBatchResult, type HranaCarrier, type HranaResult, type HranaStream } from "./hrana.ts";

export interface WsOptions { readonly url: string; readonly token?: string }
interface Pending { resolve(v: any): void; reject(e: unknown): void }

export function wsCarrier(o: WsOptions): HranaCarrier {
  let socket: WebSocket | undefined;
  let connecting: Promise<WebSocket> | undefined;
  let nextRequest = 0;
  let nextStream = 0;
  const pending = new Map<number, Pending>();

  function connect(signal: AbortSignal): Promise<WebSocket> {
    if (socket !== undefined && socket.readyState === WebSocket.OPEN) return Promise.resolve(socket);
    connecting ??= new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(o.url, ["hrana3"]);
      const fail = (e: unknown) => {
        connecting = undefined;
        ws.close();
        reject(e);
      };
      const onAbort = () => fail(failure("cancelled", "not-sent", "aborted while connecting"));
      signal.addEventListener("abort", onAbort, { once: true });
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", jwt: o.token ?? null }));
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data));
        if (msg.type === "hello_ok") {
          signal.removeEventListener("abort", onAbort);
          socket = ws;
          connecting = undefined;
          return resolve(ws);
        }
        if (msg.type === "hello_error") return fail(failure("auth", "not-sent", msg.error.message, msg.error.code ?? null));
        const p = pending.get(msg.request_id);
        if (p === undefined) return;
        pending.delete(msg.request_id);
        if (msg.type === "response_error") p.reject(hranaError(msg.error));
        else p.resolve(msg.response);
      };
      // FS-22: one terminal signal. error and close both settle every waiter.
      const dead = (why: string) => {
        if (socket === ws) socket = undefined;
        fail(failure("connection", "not-sent", why));
        for (const p of pending.values()) p.reject(failure("connection", "unknown", why));
        pending.clear();
      };
      ws.onerror = () => dead("websocket error");
      ws.onclose = (e) => dead(`websocket closed ${e.code}`);
    });
    return connecting;
  }

  function request(ws: WebSocket, body: unknown, signal: AbortSignal): Promise<any> {
    if (ws.readyState !== WebSocket.OPEN) return Promise.reject(failure("connection", "not-sent", "the socket is closed"));
    const id = ++nextRequest;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        pending.delete(id);
        reject(failure("cancelled", "unknown", "aborted while in flight"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const done = <T>(f: (v: T) => void) => (v: T) => {
        signal.removeEventListener("abort", onAbort);
        f(v);
      };
      pending.set(id, { resolve: done(resolve), reject: done(reject) });
      ws.send(JSON.stringify({ type: "request", request_id: id, request: body }));
    });
  }

  return {
    async stream(_pinned, signal): Promise<HranaStream> {
      const ws = await connect(signal);
      const id = ++nextStream;
      await request(ws, { type: "open_stream", stream_id: id }, signal);
      let open = true;
      const close = async () => {
        if (!open || ws.readyState !== WebSocket.OPEN) return;
        open = false;
        // Not awaited: requests of one stream are served in order, so this waits behind a running statement.
        void request(ws, { type: "close_stream", stream_id: id }, new AbortController().signal).catch(() => {});
      };
      async function send(body: object, last: boolean, sig: AbortSignal): Promise<any> {
        try {
          return (await request(ws, { ...body, stream_id: id }, sig)).result;
        } finally {
          if (last) await close();
        }
      }
      return {
        execute: (stmt, last, sig) => send({ type: "execute", stmt }, last, sig) as Promise<HranaResult>,
        batch: (batch, last, sig) => send({ type: "batch", batch }, last, sig) as Promise<HranaBatchResult>,
        close,
      };
    },
    async close() {
      socket?.close();
      socket = undefined;
    },
  };
}
