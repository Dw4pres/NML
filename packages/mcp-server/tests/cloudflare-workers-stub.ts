// Minimal stand-in for the Workers-only `cloudflare:workers` module so the
// Worker entrypoint can be exercised under Node (vitest).
export class RpcTarget {}
export class DurableObject {}
export class WorkflowEntrypoint {}
export class WorkerEntrypoint {}
export const exports = {};
export const env = {};
export class EmailMessage {}
