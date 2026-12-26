import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { Store, MIGRATIONS } from "../src/main/db";
import { sendHttp, checkAddress } from "../src/main/http";
import { MockServer } from "../src/main/mock";
import { resolveRequest, stripSecrets } from "../src/shared/request";
import { generate, LANGUAGES } from "../src/shared/codegen";
import * as t from "../src/shared/tools";
import { emptyRequest, SECRET_MASK, type RequestData, type MockEndpoint } from "../src/shared/types";

const cipher = { encrypt: (s: string) => "enc:" + Buffer.from(s).toString("base64"), decrypt: (s: string) => Buffer.from(s.slice(4), "base64").toString() };
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "zulix-")), "db.sqlite");
const req = (p: Partial<RequestData>): RequestData => ({ ...emptyRequest(), ...p });

test("database migrates, seeds defaults and persists across reopen", () => {
  const file = tmp();
  let s = new Store(file, cipher);
  assert.equal(s.version(), MIGRATIONS.length);
  s.ensureDefaults();
  const ws = s.settings().workspaceId;
  assert.deepEqual(s.environments(ws).map((e) => e.name), ["Local", "Development", "Staging", "Production"]);
  const c = s.saveCollection({ workspaceId: ws, name: "API" });
  const f = s.saveFolder({ collectionId: c, name: "Users" });
  const r = s.saveRequest({ collectionId: c, folderId: f, name: "List", data: req({ url: "http://x", auth: { ...emptyRequest().auth, type: "bearer", token: "top-secret" } }) });
  s.duplicateRequest(r);
  s.saveSettings({ onboarded: true });
  s.close();
  s = new Store(file, cipher);
  assert.equal(s.requests(ws).length, 2);
  assert.equal(s.requests(ws)[0].data.auth.token, "top-secret");
  assert.equal(s.settings().onboarded, true);
  assert.ok(!JSON.stringify(s.db.prepare("SELECT data FROM requests").all()).includes("top-secret"), "token is encrypted at rest");
  s.reorder("requests", r, 1);
  assert.equal(s.requests(ws)[1].id, r);
  s.remove("collections", c);
  assert.equal(s.requests(ws).length, 0);
  s.close();
});

test("secret variables are masked, preserved and excluded from public values", () => {
  const s = new Store(tmp(), cipher);
  s.ensureDefaults();
  const ws = s.settings().workspaceId;
  const id = s.saveEnvironment({ workspaceId: ws, name: "S", variables: [{ name: "KEY", value: "abc", secret: true }, { name: "HOST", value: "h", secret: false }] });
  assert.equal(s.environments(ws).find((e) => e.id === id)!.variables[0].value, SECRET_MASK);
  s.saveEnvironment({ id, workspaceId: ws, name: "S2", variables: [{ name: "KEY", value: SECRET_MASK, secret: true }] });
  assert.equal(s.variables(id).KEY, "abc");
  assert.deepEqual(s.variables(id, false), {});
  assert.throws(() => s.saveEnvironment({ id, workspaceId: ws, name: "S2", variables: [{ name: "bad name", value: "", secret: false }] }));
  assert.equal(s.variables(id).KEY, "abc", "failed save rolls back");
  s.close();
});

test("history redacts secrets; export and import round-trip; backup opens", () => {
  const file = tmp();
  const s = new Store(file, cipher);
  s.ensureDefaults();
  const ws = s.settings().workspaceId;
  const data = req({ url: "http://h/a?api_key=LIT", headers: [{ key: "Authorization", value: "Bearer LIT", enabled: true }] });
  s.addHistory(ws, data, 200, 5);
  assert.ok(!JSON.stringify(s.history(ws)).includes("LIT"));
  assert.equal(s.history(ws, { search: "H/A", outcome: "failed" }).length, 0);
  const c = s.saveCollection({ workspaceId: ws, name: "C" });
  s.saveRequest({ collectionId: c, name: "R", data });
  const doc = s.exportCollections(ws);
  assert.ok(!JSON.stringify(doc).includes("LIT"));
  s.importCollections(ws, JSON.parse(JSON.stringify(doc)));
  assert.equal(s.collections(ws).length, 2);
  assert.throws(() => s.importCollections(ws, { nope: 1 }));
  s.backup(file + ".bak");
  const copy = new Store(file + ".bak", cipher);
  assert.equal(copy.collections(ws).length, 2);
  copy.close(); s.close();
  fs.writeFileSync(file + ".corrupt", "not a database".repeat(100));
  assert.throws(() => new Store(file + ".corrupt", cipher));
});

test("HTTP engine: methods, auth, bodies, redirects, compression, cancel, timeout", async () => {
  const server = http.createServer((q, r) => {
    const chunks: Buffer[] = [];
    q.on("data", (c) => chunks.push(c));
    q.on("end", () => {
      if (q.url === "/slow") return void setTimeout(() => r.end("late"), 2000).unref();
      if (q.url === "/redirect") return void r.writeHead(302, { location: "/echo" }).end();
      if (q.url === "/gzip") return void r.writeHead(200, { "content-encoding": "gzip" }).end(zlib.gzipSync("squeezed"));
      r.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ method: q.method, url: q.url, headers: q.headers, body: Buffer.concat(chunks).toString() }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const opts = { timeoutMs: 5000, allowPrivate: false };
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const) assert.equal((await sendHttp(req({ method, url: base }), opts)).status, 201, method);
  const res = await sendHttp(req({ method: "POST", url: base + "/echo", params: [{ key: "q", value: "a b", enabled: true }], bodyType: "json", body: '{"a":1}', auth: { ...emptyRequest().auth, type: "basic", username: "u", password: "p" } }), opts);
  const echo = JSON.parse(res.body);
  assert.equal(echo.url, "/echo?q=a+b");
  assert.equal(echo.body, '{"a":1}');
  assert.equal(echo.headers.authorization, "Basic " + Buffer.from("u:p").toString("base64"));
  const multi = await sendHttp(req({ method: "POST", url: base, bodyType: "multipart", form: [{ key: "f", value: "/x/a.txt", enabled: true, type: "file" }] }), { ...opts, readFile: () => Buffer.from("FILE-CONTENT") });
  assert.match(JSON.parse(multi.body).body, /filename="a.txt"[\s\S]*FILE-CONTENT/);
  assert.equal((await sendHttp(req({ url: base + "/redirect" }), opts)).status, 201);
  assert.equal((await sendHttp(req({ url: base + "/gzip" }), opts)).body, "squeezed");
  assert.equal((await sendHttp(req({ url: base.replace("127.0.0.1", "localhost") }), opts)).status, 201);
  await assert.rejects(sendHttp(req({ url: base + "/slow" }), { ...opts, timeoutMs: 100 }), /timed out/);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 50);
  await assert.rejects(sendHttp(req({ url: base + "/slow" }), { ...opts, signal: ac.signal }), /cancelled/);
  server.closeAllConnections(); server.close();
  await assert.rejects(sendHttp(req({ url: base }), opts), /Connection refused/);
  await assert.rejects(sendHttp(req({ url: "file:///etc/passwd" }), opts), /Only http/);
});

test("SSRF rules", () => {
  assert.throws(() => checkAddress("169.254.169.254", true));
  assert.throws(() => checkAddress("::ffff:169.254.169.254", true));
  assert.throws(() => checkAddress("192.168.1.5", false), /private network/);
  assert.doesNotThrow(() => checkAddress("192.168.1.5", true));
  assert.doesNotThrow(() => checkAddress("127.0.0.1", false));
  assert.doesNotThrow(() => checkAddress("93.184.216.34", false));
});

test("mock server routes, delays, rejects a busy port and stops", async () => {
  const list: MockEndpoint[] = [{ id: 1, method: "GET", path: "/users/:id", status: 202, headers: [], body: '{"ok":true}', delayMs: 30, enabled: true }];
  const mock = new MockServer(() => list);
  const state = await mock.start(0, "127.0.0.1");
  const res = await fetch(`http://127.0.0.1:${state.port}/users/7`);
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal((await fetch(`http://127.0.0.1:${state.port}/nope`)).status, 404);
  await assert.rejects(new MockServer(() => []).start(state.port, "127.0.0.1"), /already in use/);
  assert.equal((await mock.stop()).running, false);
  await assert.rejects(fetch(`http://127.0.0.1:${state.port}/users/7`));
});

test("variables and code generation for every language", () => {
  const data = req({ method: "POST", url: "{{BASE_URL}}/users", bodyType: "json", body: '{"n":"O\'Hara"}', auth: { ...emptyRequest().auth, type: "bearer", token: "LITERAL" } });
  assert.equal(resolveRequest(data, { BASE_URL: "{{HOST}}/v1", HOST: "http://a" }).request.url, "http://a/v1/users");
  assert.deepEqual(resolveRequest(data, {}).missing, ["BASE_URL"]);
  assert.equal(stripSecrets(data).auth.token, "");
  for (const lang of LANGUAGES) {
    const code = generate(lang, data, { BASE_URL: "http://a" });
    assert.ok(code.includes("http://a/users") && code.includes("Bearer <TOKEN>") && !code.includes("LITERAL"), lang);
  }
});

test("JSON, XML, diff and developer utilities", () => {
  assert.match(t.validateJson('{\n "a": 1,\n}')!, /line 3/);
  assert.equal(t.validateJson('{"a":[1]}'), null);
  assert.equal(t.minifyJson('{ "big": 12345678901234567890, "s": "a b" }'), '{"big":12345678901234567890,"s":"a b"}');
  assert.ok(t.formatJson('{"big":12345678901234567890}').includes('\n  "big": 12345678901234567890'));
  assert.match(t.validateXml("<a><b></a>")!, /line 1/);
  assert.ok(t.formatXml("<a><b>1</b></a>").includes("\n  <b>1</b>"));
  assert.deepEqual(t.diffJson({ a: 1, b: 2, c: 3, d: [] }, { a: 1, b: 9, d: {}, e: 0 }).map((c) => c.kind), ["unchanged", "changed", "removed", "type", "added"]);
  assert.equal(t.base64Decode(t.base64Encode("héllo ✓")), "héllo ✓");
  assert.match(t.inspectJwt(`${t.base64Encode('{"alg":"HS256"}')}.${t.base64Encode('{"exp":1}')}.x`).summary, /EXPIRED/);
  assert.match(t.convertTime("0"), /1970-01-01T00:00:00.000Z/);
  assert.equal(t.convertColor("rgb(47, 129, 247)").hex, "#2f81f7");
  assert.match(t.convertColor("#f00").text, /hsl\(0, 100%, 50%\)/);
});
