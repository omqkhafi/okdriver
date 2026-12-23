// The suites for the two Cloudflare targets, inside workerd.
import { DurableObject } from "cloudflare:workers";
import * as d1 from "../../../src/entry/d1/index.ts";
import * as durableObjects from "../../../src/entry/durable-objects/index.ts";
import { serviceSuite } from "../service.ts";
import { run } from "./bun-test.ts";

export class Probe extends DurableObject {
  override async fetch(): Promise<Response> {
    const storage = (this as unknown as { ctx: { storage: durableObjects.DurableStorage } }).ctx.storage;
    serviceSuite({ name: "durable-objects", open: (o) => durableObjects.createPool({ ...o, storage }), declared: durableObjects.capabilities, namesBatchIndex: true });
    return Response.json(await run());
  }
}

export default {
  async fetch(request: Request, env: { DB: d1.D1Binding; PROBE: any }): Promise<Response> {
    if (new URL(request.url).pathname === "/durable-objects") return env.PROBE.get(env.PROBE.idFromName("okd")).fetch(request);
    serviceSuite({ name: "d1", open: (o) => d1.createPool({ ...o, binding: env.DB }), declared: d1.capabilities, namesBatchIndex: false });
    return Response.json(await run());
  },
};
