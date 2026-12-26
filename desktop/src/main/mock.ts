import http from "node:http";
import type { MockEndpoint, MockState } from "../shared/types";

export function matchPath(pattern: string, pathname: string) {
  const a = pattern.split("?")[0].split("/"), b = pathname.split("/");
  if (a[a.length - 1] === "*") return b.length >= a.length - 1 && a.slice(0, -1).every((p, i) => p.startsWith(":") || p === b[i]);
  return a.length === b.length && a.every((p, i) => (p.startsWith(":") ? b[i] !== "" : p === b[i]));
}

export class MockServer {
  private server: http.Server | null = null;
  private timers = new Set<NodeJS.Timeout>();
  state: MockState = { running: false, port: 4010, host: "127.0.0.1" };
  constructor(private endpoints: () => MockEndpoint[], private log: (line: string) => void = () => {}) {}

  async start(port: number, host: string): Promise<MockState> {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Port must be 0–65535");
    if (!["127.0.0.1", "0.0.0.0"].includes(host)) throw new Error("Invalid host");
    await this.stop();
    const server = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://mock").pathname;
      // Loopback mode rejects other Host names, which blocks DNS-rebinding web pages.
      if (host === "127.0.0.1" && !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host ?? "")) { res.writeHead(403).end(); return; }
      const hit = this.endpoints().find((e) => e.enabled && (e.method === req.method || (req.method === "HEAD" && e.method === "GET")) && matchPath(e.path, pathname));
      req.resume();
      const status = hit?.status ?? 404;
      const reply = () => {
        try {
          res.statusCode = status;
          if (!hit) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ error: "No mock endpoint matches", method: req.method, path: pathname })); }
          else {
            for (const h of hit.headers) if (h.enabled && h.key) res.setHeader(h.key, h.value);
            if (!res.hasHeader("content-type")) res.setHeader("content-type", "application/json");
            res.end(hit.body);
          }
        } catch (e: any) { res.statusCode = 500; res.end(`Invalid mock configuration: ${e.message}`); }
        this.log(`${new Date().toLocaleTimeString()}  ${req.method} ${pathname} → ${res.statusCode}`);
      };
      if (!hit?.delayMs) return reply();
      const timer = setTimeout(() => { this.timers.delete(timer); reply(); }, hit.delayMs);
      this.timers.add(timer);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", (e: NodeJS.ErrnoException) => reject(new Error(e.code === "EADDRINUSE" ? `Port ${port} is already in use. Choose another port.` : e.message)));
      server.listen(port, host, resolve);
    });
    this.server = server;
    this.state = { running: true, host, port: (server.address() as { port: number }).port };
    return this.state;
  }

  async stop(): Promise<MockState> {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    this.state = { ...this.state, running: false };
    return this.state;
  }
}
