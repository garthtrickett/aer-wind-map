import type { IncomingMessage, ServerResponse } from "node:http";

export const windyOrigin = "https://www.windy.com";
export const isWindyOrigin = (request: IncomingMessage): boolean => request.headers.origin === windyOrigin;
export const windyBearer = (request: IncomingMessage): string | null =>
  /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? "")?.[1] ?? null;

export const allowWindyRequest = (request: IncomingMessage, response: ServerResponse, pathname: string): boolean => {
  const route = pathname.startsWith("/api/account/") || pathname.startsWith("/api/telegram/") ||
    ["/api/observations", "/api/buoy-history", "/api/wave-history"].includes(pathname);
  if (!route) return false;
  response.setHeader("Vary", "Origin");
  if (!isWindyOrigin(request)) return false;
  response.setHeader("Access-Control-Allow-Origin", windyOrigin);
  if (request.method !== "OPTIONS") return false;
  response.writeHead(204, {
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Aer-Account",
    "Access-Control-Max-Age": "600",
  }).end();
  return true;
};
