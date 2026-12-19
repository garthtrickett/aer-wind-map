import { allowWindyRequest } from "./windy-http.ts";
import { createWaveHistoryRuntime } from "./wave-history/runtime.ts";
import { createAlertRuntime } from "./alerts/runtime.ts";
import { createAccountRuntime } from "./accounts/runtime.ts";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { createObservationFeed, serveObservationRequest } from "./observations.ts";
import { createBuoyHistoryFeed, serveBuoyHistoryRequest } from "./buoy-history.ts";

const root = resolve(import.meta.dirname, "../dist");
const port = Number(process.env.PORT || "3000");
const observations = createObservationFeed();
const buoyHistory = createBuoyHistoryFeed();
const accounts = createAccountRuntime();
const telegram = createAlertRuntime(process.env, accounts);
const waveHistory = createWaveHistoryRuntime(process.env, accounts.accountFor);
const types: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

const server = createServer(async (request, response) => {
  if (request.url === "/health") {
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("ok");
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }

  if (process.env.AER_WINDY_ENABLED === "true" && allowWindyRequest(request, response, pathname)) return;
  if (pathname === "/api/wave-history") {
    await waveHistory.handle(request, response);
    return;
  }
  if (pathname.startsWith("/api/account/")) {
    await accounts.handle(request, response);
    return;
  }
  if (pathname.startsWith("/api/telegram/")) {
    await telegram.handle(request, response);
    return;
  }
  if (pathname === "/api/buoy-history") {
    await serveBuoyHistoryRequest(request, response, buoyHistory);
    return;
  }
  if (pathname === "/api/observations") {
    await serveObservationRequest(request, response, observations);
    return;
  }

  const windyFrontend = pathname === "/" && request.url === "/" &&
    process.env.AER_WINDY_ENABLED === "true" && process.env.AER_WINDY_FRONTEND === "true";
  const candidate = resolve(root, `.${pathname}`);
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    response.writeHead(403).end();
    return;
  }
  const file = pathname === "/" ? resolve(root, windyFrontend ? "windy.html" : "index.html") : candidate;
  const compressed = pathname === "/decoder/eccodes.wasm" && request.headers["accept-encoding"]?.includes("gzip");
  const source = compressed ? `${file}.gz` : file;
  let info;
  try {
    info = await stat(source);
    if (!info.isFile()) throw new Error("Not a file");
  } catch {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    "Content-Type": types[extname(file)] || "application/octet-stream",
    "Content-Length": info.size,
    "Cache-Control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...((windyFrontend || pathname === "/windy.html" || pathname === "/windy-sign-in.html") ? {
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      "Referrer-Policy": "no-referrer",
    } : {}),
    ...(pathname.startsWith("/windy-plugin/") ? { "Access-Control-Allow-Origin": "https://www.windy.com" } : {}),
    ...(compressed ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {}),
  });
  if (request.method === "HEAD") { response.end(); return; }
  createReadStream(source).pipe(response);
});

server.listen(port, "0.0.0.0", () => process.stdout.write(`Aer listening on ${port}\n`));

const shutdown = () => {
  server.close();
  void Promise.all([telegram.stop(), waveHistory.stop()]).then(() => { accounts.stop(); process.exit(0); });
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
