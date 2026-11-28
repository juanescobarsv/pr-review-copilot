// The wire parser lives with the server encoder (ADR-016). `server/run/sse.ts` imports only
// `@prc/shared` (no Node APIs), so it is safe in a client bundle; this module is the one client
// entry point so a future split only changes this file.
export { SseFrameError, SseParser, decodeSse, type SseMessage } from "@/server/run/sse";
