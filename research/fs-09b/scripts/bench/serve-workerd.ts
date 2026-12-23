// workerd entry: the decoders are built while the module is evaluated (code generation is refused inside a request).
import { build, handle } from './suite.ts';

build();
export default {
  async fetch(req: Request): Promise<Response> {
    try {
      const a = req.method === 'POST' ? ((await req.json()) as never) : ({} as never);
      const out = handle(new URL(req.url).pathname, a, { version: `workerd ${navigator.userAgent}` });
      return out === undefined ? new Response('not found', { status: 404 }) : Response.json(out);
    } catch (e) {
      return new Response(e instanceof Error ? (e.stack ?? e.message) : String(e), { status: 500 });
    }
  },
};
