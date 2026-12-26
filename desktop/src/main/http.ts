import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";
import { randomBytes } from "node:crypto";
import path from "node:path";
import type { HttpResult, RequestData } from "../shared/types";

const list = (ranges: [string, number, "ipv4" | "ipv6"][]) => { const b = new net.BlockList(); ranges.forEach((r) => b.addSubnet(...r)); return b; };
const forbidden = list([["169.254.0.0", 16, "ipv4"], ["100.100.100.200", 32, "ipv4"], ["224.0.0.0", 4, "ipv4"], ["255.255.255.255", 32, "ipv4"], ["fe80::", 10, "ipv6"], ["fd00:ec2::254", 128, "ipv6"], ["ff00::", 8, "ipv6"]]);
const privateNet = list([["10.0.0.0", 8, "ipv4"], ["172.16.0.0", 12, "ipv4"], ["192.168.0.0", 16, "ipv4"], ["100.64.0.0", 10, "ipv4"], ["fc00::", 7, "ipv6"]]);

export function checkAddress(ip: string, allowPrivate: boolean) {
  const type = net.isIPv6(ip) ? "ipv6" : "ipv4";
  // BlockList also matches IPv4-mapped IPv6 addresses against IPv4 rules.
  if (forbidden.check(ip, type)) throw new Error(`Blocked: ${ip} is a link-local, metadata or multicast address`);
  if (!allowPrivate && privateNet.check(ip, type)) throw new Error(`Blocked: ${ip} is on your private network. Enable "Allow private network requests" in Settings to continue.`);
}

export function buildBody(req: RequestData, readFile: (p: string) => Buffer): { body: Buffer | null; type: string } {
  if (["GET", "HEAD"].includes(req.method) || req.bodyType === "none") return { body: null, type: "" };
  const form = req.form.filter((f) => f.enabled && f.key);
  if (req.bodyType === "json") return { body: Buffer.from(req.body), type: "application/json" };
  if (req.bodyType === "text") return { body: Buffer.from(req.body), type: "text/plain; charset=utf-8" };
  if (req.bodyType === "urlencoded") return { body: Buffer.from(new URLSearchParams(form.map((f) => [f.key, f.value])).toString()), type: "application/x-www-form-urlencoded" };
  const boundary = "----zulix" + randomBytes(16).toString("hex");
  const esc = (s: string) => s.replace(/"/g, "%22").replace(/[\r\n]/g, " ");
  const chunks: Buffer[] = [];
  for (const f of form) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${esc(f.key)}"`;
    if (f.type === "file") head += `; filename="${esc(path.basename(f.value))}"\r\nContent-Type: application/octet-stream`;
    chunks.push(Buffer.from(head + "\r\n\r\n"), f.type === "file" ? readFile(f.value) : Buffer.from(f.value), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), type: `multipart/form-data; boundary=${boundary}` };
}

export function buildUrl(req: RequestData): URL {
  let raw = req.url.trim();
  if (!raw) throw new Error("Enter a request URL");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = "http://" + raw;
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`Invalid URL: ${req.url}`); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http and https URLs are supported");
  for (const p of req.params) if (p.enabled && p.key) url.searchParams.append(p.key, p.value);
  if (req.auth.type === "apikey" && req.auth.keyIn === "query" && req.auth.keyName) url.searchParams.append(req.auth.keyName, req.auth.keyValue);
  return url;
}

export interface Options { timeoutMs: number; allowPrivate: boolean; signal?: AbortSignal; maxBytes?: number; readFile?: (p: string) => Buffer }

export async function sendHttp(req: RequestData, opts: Options): Promise<HttpResult> {
  const started = performance.now();
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const maxBytes = opts.maxBytes ?? 20 * 1024 * 1024;
  let url = buildUrl(req);
  let method: string = req.method;
  let { body, type } = buildBody(req, opts.readFile ?? (() => { throw new Error("File uploads are unavailable"); }));
  const headers: Record<string, string> = { "user-agent": "ZULIX-FLOW/1.0", accept: "*/*", "accept-encoding": "gzip, deflate, br" };
  if (url.username) headers.authorization = "Basic " + Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64");
  url.username = url.password = "";
  if (type) headers["content-type"] = type;
  for (const h of req.headers) if (h.enabled && h.key.trim()) headers[h.key.trim().toLowerCase()] = h.value;
  if (req.bodyType === "multipart" && body) headers["content-type"] = type;
  const a = req.auth;
  if (a.type === "bearer") headers.authorization = `Bearer ${a.token}`;
  if (a.type === "basic") headers.authorization = "Basic " + Buffer.from(`${a.username}:${a.password}`).toString("base64");
  if (a.type === "apikey" && a.keyIn === "header" && a.keyName) headers[a.keyName.toLowerCase()] = a.keyValue;

  const lookup = (host: string, o: any, cb: any) => {
    dns.lookup(host, { ...o, all: true }, (err, found) => {
      const addresses = found as unknown as dns.LookupAddress[];
      if (err) return cb(err);
      try { addresses.forEach((x) => checkAddress(x.address, opts.allowPrivate)); } catch (e) { return cb(e); }
      if (o.all) cb(null, addresses); else cb(null, addresses[0].address, addresses[0].family);
    });
  };

  const once = () => new Promise<http.IncomingMessage>((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host)) checkAddress(host, opts.allowPrivate);
    const send = { ...headers };
    if (body) send["content-length"] = String(body.length);
    else delete send["content-length"];
    const r = (url.protocol === "https:" ? https : http).request(url, { method, headers: send, signal, lookup, agent: false }, resolve);
    r.on("error", reject);
    r.end(body ?? undefined);
  });

  try {
    let res = await once();
    for (let hop = 0; [301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location; hop++) {
      if (hop >= 10) throw new Error("Too many redirects");
      const next = new URL(res.headers.location, url);
      res.resume();
      if (!["http:", "https:"].includes(next.protocol)) throw new Error("Redirect to an unsupported protocol");
      if (next.origin !== url.origin) {
        delete headers.authorization; delete headers.cookie; delete headers.host;
        if (a.type === "apikey") delete headers[a.keyName.toLowerCase()];
      }
      if (res.statusCode === 303 ? method !== "HEAD" : [301, 302].includes(res.statusCode!) && method === "POST") { method = "GET"; body = null; delete headers["content-type"]; }
      url = next;
      res = await once();
    }
    const encoding = res.headers["content-encoding"];
    const decoder = method === "HEAD" ? null : encoding === "gzip" ? zlib.createGunzip() : encoding === "br" ? zlib.createBrotliDecompress() : encoding === "deflate" ? zlib.createInflate() : null;
    const stream: NodeJS.ReadableStream = decoder ? res.pipe(decoder) : res;
    const chunks: Buffer[] = [];
    let size = 0;
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) { res.destroy(); reject(new Error(`Response is larger than ${Math.round(maxBytes / 1048576)} MB`)); }
        else chunks.push(c);
      });
      stream.on("end", resolve);
      stream.on("error", reject);
      res.on("error", reject);
      res.on("aborted", () => reject(new Error("Connection closed before the response finished")));
    });
    const data = Buffer.concat(chunks);
    const contentType = res.headers["content-type"] ?? "";
    const binary = !/json|text|xml|javascript|urlencoded/i.test(contentType) && data.subarray(0, 4000).includes(0);
    const pairs: [string, string][] = [];
    for (let i = 0; i < res.rawHeaders.length; i += 2) pairs.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
    return {
      status: res.statusCode ?? 0, statusText: res.statusMessage ?? "", headers: pairs, binary, body: data.toString(binary ? "base64" : "utf8"),
      size: data.length, timeMs: Math.round(performance.now() - started), contentType, finalUrl: url.toString(),
    };
  } catch (e: any) {
    if (opts.signal?.aborted) throw new Error("Request cancelled");
    if (timeout.aborted) throw new Error(`Request timed out after ${opts.timeoutMs} ms`);
    const hints: Record<string, string> = { ENOTFOUND: "Host not found", ECONNREFUSED: "Connection refused: is the server running?", ECONNRESET: "Connection reset by the server", CERT_HAS_EXPIRED: "The server's TLS certificate has expired", DEPTH_ZERO_SELF_SIGNED_CERT: "The server uses a self-signed TLS certificate" };
    throw new Error(hints[e?.code] ? `${hints[e.code]} (${url.host})` : e?.message || e?.errors?.[0]?.message || String(e));
  }
}
