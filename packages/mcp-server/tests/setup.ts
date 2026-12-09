// Node < 22 lacks some Web globals that Workers (and `agents`) assume.
import { webcrypto } from "node:crypto";

const g = globalThis as { WebSocket?: unknown; crypto?: unknown };
g.WebSocket ??= class WebSocket {};
g.crypto ??= webcrypto;
