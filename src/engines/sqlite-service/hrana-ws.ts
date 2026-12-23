// Hrana over WebSocket (`hrana3`): one socket, many streams. This file owns the transport and the token.
import type { SealedCredentials } from "../../platform/contracts/index.ts";
import { carrierFailure, serverFailure, type HranaCarrier, type HranaStream } from "./hrana.ts";

interface Pending {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}
interface Message {
  type: string;
  request_id?: number;
  response?: unknown;
  error?: { code?: string };
}

export function wsCarrier(url: string, credentials: SealedCredentials): HranaCarrier {
  let socket: WebSocket | undefined;
  let connecting: Promise<WebSocket> | undefined;
  let lastRequest = 0;
  let lastStream = 0;
  const pending = new Map<number, Pending>();

  function connect(signal: AbortSignal): Promise<WebSocket> {
    if (socket !== undefined && socket.readyState === WebSocket.OPEN) return Promise.resolve(socket);
    connecting ??= new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(url, ["hrana3"]);
      const fail = (error: unknown): void => {
        connecting = undefined;
        signal.removeEventListener("abort", aborted);
        reject(error);
        ws.close();
      };
      const aborted = (): void => fail(carrierFailure("connection", "not-sent"));
      signal.addEventListener("abort", aborted, { once: true });
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", jwt: credentials.password() ?? null }));
      ws.onmessage = (event) => {
        let message: Message;
        try {
          message = JSON.parse(String(event.data)) as Message;
        } catch {
          return dead("protocol");
        }
        if (message.type === "hello_ok") {
          signal.removeEventListener("abort", aborted);
          socket = ws;
          connecting = undefined;
          return resolve(ws);
        }
        if (message.type === "hello_error") return fail(carrierFailure("auth", "not-sent"));
        const waiter = pending.get(message.request_id!);
        if (waiter === undefined) return;
        pending.delete(message.request_id!);
        if (message.type === "response_error") waiter.reject(serverFailure(message.error?.code));
        else waiter.resolve(message.response);
      };
      // One terminal path (FS-22): `error` and `close` both settle every waiter.
      const dead = (cls: "connection" | "protocol"): void => {
        if (socket === ws) socket = undefined;
        fail(carrierFailure(cls, "not-sent"));
        for (const waiter of pending.values()) waiter.reject(carrierFailure(cls, "unknown"));
        pending.clear();
      };
      ws.onerror = () => dead("connection");
      ws.onclose = () => dead("connection");
    });
    return connecting;
  }

  function request(ws: WebSocket, body: unknown): Promise<unknown> {
    if (ws.readyState !== WebSocket.OPEN) return Promise.reject(carrierFailure("connection", "not-sent"));
    const id = ++lastRequest;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ type: "request", request_id: id, request: body }));
    });
  }

  return {
    async stream(signal): Promise<HranaStream> {
      const ws = await connect(signal);
      const id = ++lastStream;
      await request(ws, { type: "open_stream", stream_id: id });
      let open = true;
      const close = async (): Promise<void> => {
        if (!open || ws.readyState !== WebSocket.OPEN) return;
        open = false;
        // Not awaited: the requests of one stream are served in order.
        void request(ws, { type: "close_stream", stream_id: id }).catch(() => {});
      };
      return {
        async send(body, last) {
          try {
            return await request(ws, { ...body, stream_id: id });
          } finally {
            if (last) await close();
          }
        },
        close,
      };
    },
    async close() {
      socket?.close();
      socket = undefined;
    },
  };
}
