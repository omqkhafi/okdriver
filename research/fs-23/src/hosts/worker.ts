// Runs the same conformance inside workerd for the two Cloudflare targets.
import { DurableObject } from "cloudflare:workers";
import { d1Core, type D1Binding } from "../engines/d1.ts";
import { doCore, type DoStorage } from "../engines/do.ts";
import { conformance } from "../platform/conformance.ts";

export class Probe extends DurableObject {
  override async fetch(): Promise<Response> {
    return Response.json(await conformance(doCore((this as unknown as { ctx: { storage: DoStorage } }).ctx.storage)));
  }
}

export default {
  async fetch(request: Request, env: { DB: D1Binding; PROBE: any }): Promise<Response> {
    if (new URL(request.url).pathname === "/durable-object") return env.PROBE.get(env.PROBE.idFromName("fs23")).fetch(request);
    return Response.json(await conformance(d1Core(env.DB)));
  },
};
