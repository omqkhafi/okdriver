import type { ServiceError, ServiceErrorClass, ServiceErrorInfo } from "../../contracts/service-core.ts";

/** Runtime half of the error type, here because contracts/ holds types only. */
export function failure(
  cls: ServiceErrorClass,
  outcome: ServiceErrorInfo["outcome"],
  message: string,
  code: string | null = null,
  batchIndex: number | null = null,
): ServiceError {
  return Object.assign(new Error(message), { class: cls, outcome, code, batchIndex });
}

export const isServiceError = (e: unknown): e is ServiceError => e instanceof Error && "class" in e && "outcome" in e;
