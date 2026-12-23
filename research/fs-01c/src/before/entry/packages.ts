import { newPgCore, postgresDescriptor } from "../engines/postgres/index.ts";
import type { EnginePackage } from "./compose.ts";

export const postgresPackage: EnginePackage = { class: "wire", descriptor: postgresDescriptor, newCore: newPgCore };
