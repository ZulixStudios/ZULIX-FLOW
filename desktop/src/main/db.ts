import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_SETTINGS, METHODS, SECRET_MASK, emptyAuth, emptyRequest,
  type Collection, type Environment, type EnvVar, type Folder, type HistoryItem, type KV, type Method,
  type MockEndpoint, type RequestData, type SavedRequest, type Settings, type Workspace,
} from "../shared/types";
import { redactUrl, stripSecrets } from "../shared/request";

export interface Cipher { encrypt(s: string): string; decrypt(s: string): string }

export const MIGRATIONS = [
  `CREATE TABLE workspaces(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
   CREATE TABLE collections(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE folders(id INTEGER PRIMARY KEY, collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE requests(id INTEGER PRIMARY KEY, collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE, folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE environments(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL);
   CREATE TABLE environment_variables(id INTEGER PRIMARY KEY, environment_id INTEGER NOT NULL REFERENCES environments(id) ON DELETE CASCADE, name TEXT NOT NULL, value TEXT NOT NULL, secret INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE history(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, method TEXT NOT NULL, url TEXT NOT NULL, ts INTEGER NOT NULL, status INTEGER NOT NULL, duration INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '', data TEXT NOT NULL);
   CREATE TABLE mock_configs(id INTEGER PRIMARY KEY, workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, data TEXT NOT NULL);
   CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  `CREATE INDEX idx_requests_collection ON requests(collection_id, sort);
   CREATE INDEX idx_history_ws_ts ON history(workspace_id, ts DESC);
   CREATE INDEX idx_vars_env ON environment_variables(environment_id);`,
];

type Row = Record<string, any>;
const str = (v: unknown, max = 200, fallback = "") => (typeof v === "string" ? v.slice(0, max) : fallback);
const name = (v: unknown) => { const s = str(v, 200).trim(); if (!s) throw new Error("A name is required"); return s; };
const id = (v: unknown) => { if (!Number.isInteger(v) || (v as number) < 1) throw new Error("Invalid id"); return v as number; };
const kvList = (v: unknown): KV[] => (Array.isArray(v) ? v.slice(0, 500).map((p: any) => ({ key: str(p?.key, 2000), value: str(p?.value, 1e5), enabled: p?.enabled !== false, type: p?.type === "file" ? "file" as const : "text" as const })) : []);

export function cleanRequest(v: any): RequestData {
  const base = emptyRequest();
  const a = v?.auth ?? {};
  const auth = emptyAuth();
  for (const k of ["token", "username", "password", "keyName", "keyValue"] as const) auth[k] = str(a[k], 20000, auth[k]);
  auth.type = ["none", "bearer", "basic", "apikey"].includes(a.type) ? a.type : "none";
  auth.keyIn = a.keyIn === "query" ? "query" : "header";
  return {
    method: METHODS.includes(v?.method) ? v.method : base.method, url: str(v?.url, 20000), params: kvList(v?.params), headers: kvList(v?.headers), auth,
    bodyType: ["none", "json", "text", "urlencoded", "multipart"].includes(v?.bodyType) ? v.bodyType : "none",
    body: str(v?.body, 10_000_000), form: kvList(v?.form), timeoutMs: Math.min(Math.max(Number(v?.timeoutMs) || 0, 0), 600000),
  };
}

export class Store {
  db: DatabaseSync;
  constructor(public file: string, private cipher: Cipher) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;");
      const check = this.db.prepare("PRAGMA quick_check").get() as Row;
      if (Object.values(check)[0] !== "ok") throw new Error("Database integrity check failed");
      this.migrate();
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  version() { return (this.db.prepare("PRAGMA user_version").get() as Row).user_version as number; }
  private migrate() {
    const current = this.version();
    if (current > MIGRATIONS.length) throw new Error("This database was created by a newer version of ZULIX FLOW");
    for (let v = current; v < MIGRATIONS.length; v++) this.tx(() => { this.db.exec(MIGRATIONS[v]); this.db.exec(`PRAGMA user_version=${v + 1}`); });
  }
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); this.db.exec("COMMIT"); return result; }
    catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  private all(sql: string, ...p: any[]) { return this.db.prepare(sql).all(...p) as Row[]; }
  private get(sql: string, ...p: any[]) { return this.db.prepare(sql).get(...p) as Row | undefined; }
  private run(sql: string, ...p: any[]) { return this.db.prepare(sql).run(...p); }
  private insert(sql: string, ...p: any[]) { return Number(this.run(sql, ...p).lastInsertRowid); }
  close() { this.db.close(); }

  backup(target: string) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.rmSync(target, { force: true });
    this.db.prepare("VACUUM INTO ?").run(target);
  }

  // Settings
  settings(): Settings {
    const out: any = { ...DEFAULT_SETTINGS };
    for (const r of this.all("SELECT key, value FROM settings")) if (r.key in out) out[r.key] = JSON.parse(r.value);
    return out;
  }
  saveSettings(patch: Partial<Settings>) {
    this.tx(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in DEFAULT_SETTINGS) || typeof v !== typeof (DEFAULT_SETTINGS as any)[k]) continue;
        this.run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, JSON.stringify(v));
      }
    });
    return this.settings();
  }
  getRaw(key: string): any { const r = this.get("SELECT value FROM settings WHERE key=?", key); return r ? JSON.parse(r.value) : undefined; }
  setRaw(key: string, value: unknown) { this.run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, JSON.stringify(value)); }

  // Workspaces
  workspaces(): Workspace[] { return this.all("SELECT id, name FROM workspaces ORDER BY id") as unknown as Workspace[]; }
  createWorkspace(n: string) {
    return this.tx(() => {
      const ws = this.insert("INSERT INTO workspaces(name) VALUES(?)", name(n));
      for (const env of ["Local", "Development", "Staging", "Production"]) {
        const eid = this.insert("INSERT INTO environments(workspace_id,name) VALUES(?,?)", ws, env);
        this.run("INSERT INTO environment_variables(environment_id,name,value,secret) VALUES(?,?,?,0)", eid, "BASE_URL", env === "Local" ? "http://127.0.0.1:4010" : "");
      }
      return ws;
    });
  }
  renameWorkspace(wid: number, n: string) { this.run("UPDATE workspaces SET name=? WHERE id=?", name(n), id(wid)); }
  deleteWorkspace(wid: number) {
    if (this.workspaces().length < 2) throw new Error("The last workspace cannot be deleted");
    this.run("DELETE FROM workspaces WHERE id=?", id(wid));
  }
  ensureDefaults() {
    let list = this.workspaces();
    if (!list.length) { this.createWorkspace("My Workspace"); list = this.workspaces(); }
    const s = this.settings();
    if (!list.some((w) => w.id === s.workspaceId)) {
      const envs = this.environments(list[0].id);
      this.saveSettings({ workspaceId: list[0].id, activeEnvId: envs[0]?.id ?? 0 });
    }
    this.prune();
  }

  // Collections, folders, requests
  private encryptData(d: RequestData): string {
    const enc = (v: string) => (v ? this.cipher.encrypt(v) : "");
    return JSON.stringify({ ...d, auth: { ...d.auth, token: enc(d.auth.token), password: enc(d.auth.password), keyValue: enc(d.auth.keyValue) } });
  }
  private decryptData(text: string): RequestData {
    const d = JSON.parse(text) as RequestData;
    const dec = (v: string) => { try { return v ? this.cipher.decrypt(v) : ""; } catch { return ""; } };
    d.auth = { ...d.auth, token: dec(d.auth.token), password: dec(d.auth.password), keyValue: dec(d.auth.keyValue) };
    return d;
  }
  collections(ws: number): Collection[] { return this.all("SELECT id, workspace_id AS workspaceId, name, description, sort FROM collections WHERE workspace_id=? ORDER BY sort, id", ws) as unknown as Collection[]; }
  folders(ws: number): Folder[] { return this.all("SELECT f.id, f.collection_id AS collectionId, f.name, f.sort FROM folders f JOIN collections c ON c.id=f.collection_id WHERE c.workspace_id=? ORDER BY f.sort, f.id", ws) as unknown as Folder[]; }
  requests(ws: number): SavedRequest[] {
    return this.all("SELECT r.id, r.collection_id AS collectionId, r.folder_id AS folderId, r.name, r.description, r.data, r.sort FROM requests r JOIN collections c ON c.id=r.collection_id WHERE c.workspace_id=? ORDER BY r.sort, r.id", ws)
      .map((r) => ({ ...r, data: this.decryptData(r.data) })) as unknown as SavedRequest[];
  }
  private nextSort(table: "collections" | "folders" | "requests") { return (this.get(`SELECT COALESCE(MAX(sort),0)+1 AS n FROM ${table}`) as Row).n as number; }
  saveCollection(c: { id?: number; workspaceId: number; name: string; description?: string }) {
    if (c.id) { this.run("UPDATE collections SET name=?, description=? WHERE id=?", name(c.name), str(c.description, 5000), id(c.id)); return c.id; }
    return this.insert("INSERT INTO collections(workspace_id,name,description,sort) VALUES(?,?,?,?)", id(c.workspaceId), name(c.name), str(c.description, 5000), this.nextSort("collections"));
  }
  saveFolder(f: { id?: number; collectionId: number; name: string }) {
    if (f.id) { this.run("UPDATE folders SET name=? WHERE id=?", name(f.name), id(f.id)); return f.id; }
    return this.insert("INSERT INTO folders(collection_id,name,sort) VALUES(?,?,?)", id(f.collectionId), name(f.name), this.nextSort("folders"));
  }
  saveRequest(r: { id?: number; collectionId: number; folderId?: number | null; name: string; description?: string; data: RequestData }) {
    const folder = r.folderId ? id(r.folderId) : null;
    if (folder && this.get("SELECT collection_id AS c FROM folders WHERE id=?", folder)?.c !== r.collectionId) throw new Error("Folder does not belong to that collection");
    const data = this.encryptData(cleanRequest(r.data));
    if (r.id) {
      this.run("UPDATE requests SET collection_id=?, folder_id=?, name=?, description=?, data=? WHERE id=?", id(r.collectionId), folder, name(r.name), str(r.description, 5000), data, id(r.id));
      return r.id;
    }
    return this.insert("INSERT INTO requests(collection_id,folder_id,name,description,data,sort) VALUES(?,?,?,?,?,?)", id(r.collectionId), folder, name(r.name), str(r.description, 5000), data, this.nextSort("requests"));
  }
  duplicateRequest(rid: number) {
    return this.insert("INSERT INTO requests(collection_id,folder_id,name,description,data,sort) SELECT collection_id,folder_id,name || ' (copy)',description,data,? FROM requests WHERE id=?", this.nextSort("requests"), id(rid));
  }
  remove(kind: "collections" | "folders" | "requests", rid: number) {
    if (!["collections", "folders", "requests"].includes(kind)) throw new Error("Invalid type");
    this.run(`DELETE FROM ${kind} WHERE id=?`, id(rid));
  }
  reorder(kind: "collections" | "folders" | "requests", rid: number, dir: -1 | 1) {
    if (!["collections", "folders", "requests"].includes(kind)) throw new Error("Invalid type");
    const scope = kind === "collections" ? "workspace_id IS ?" : kind === "folders" ? "collection_id IS ?" : "collection_id IS ? AND folder_id IS ?";
    const row = this.get(`SELECT * FROM ${kind} WHERE id=?`, id(rid));
    if (!row) return;
    const args = kind === "collections" ? [row.workspace_id] : kind === "folders" ? [row.collection_id] : [row.collection_id, row.folder_id];
    const list = this.all(`SELECT id FROM ${kind} WHERE ${scope} ORDER BY sort, id`, ...args).map((r) => r.id as number);
    const i = list.indexOf(rid), j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.tx(() => list.forEach((item, n) => this.run(`UPDATE ${kind} SET sort=? WHERE id=?`, n + 1, item)));
  }
  exportCollections(ws: number, collectionId?: number) {
    const folders = this.folders(ws), requests = this.requests(ws);
    const out = (r: SavedRequest) => ({ name: r.name, description: r.description, data: stripSecrets(r.data) });
    return {
      format: "zulix-collection", version: 1,
      collections: this.collections(ws).filter((c) => !collectionId || c.id === collectionId).map((c) => ({
        name: c.name, description: c.description,
        folders: folders.filter((f) => f.collectionId === c.id).map((f) => ({ name: f.name, requests: requests.filter((r) => r.folderId === f.id).map(out) })),
        requests: requests.filter((r) => r.collectionId === c.id && !r.folderId).map(out),
      })),
    };
  }
  importCollections(ws: number, doc: any) {
    if (doc?.format !== "zulix-collection" || !Array.isArray(doc.collections)) throw new Error("Not a ZULIX FLOW collection file");
    return this.tx(() => {
      for (const c of doc.collections) {
        const cid = this.saveCollection({ workspaceId: ws, name: c.name, description: c.description });
        for (const r of c.requests ?? []) this.saveRequest({ collectionId: cid, name: r.name, description: r.description, data: r.data });
        for (const f of c.folders ?? []) {
          const fid = this.saveFolder({ collectionId: cid, name: f.name });
          for (const r of f.requests ?? []) this.saveRequest({ collectionId: cid, folderId: fid, name: r.name, description: r.description, data: r.data });
        }
      }
      return doc.collections.length as number;
    });
  }

  // Environments
  environments(ws: number): Environment[] {
    return this.all("SELECT id, workspace_id AS workspaceId, name FROM environments WHERE workspace_id=? ORDER BY id", ws).map((e) => ({
      ...(e as any),
      variables: this.all("SELECT name, value, secret FROM environment_variables WHERE environment_id=? ORDER BY id", e.id)
        .map((v) => ({ name: v.name, secret: !!v.secret, value: v.secret ? (v.value ? SECRET_MASK : "") : v.value })),
    }));
  }
  private envValues(eid: number) {
    return this.all("SELECT name, value, secret FROM environment_variables WHERE environment_id=?", eid).map((v) => {
      let value = v.value as string;
      if (v.secret && value) { try { value = this.cipher.decrypt(value); } catch { value = ""; } }
      return { name: v.name as string, value, secret: !!v.secret };
    });
  }
  variables(eid: number, includeSecrets = true): Record<string, string> {
    return Object.fromEntries(this.envValues(eid).filter((v) => includeSecrets || !v.secret).map((v) => [v.name, v.value]));
  }
  reveal(eid: number, varName: string) { return this.envValues(id(eid)).find((v) => v.name === varName)?.value ?? ""; }
  saveEnvironment(e: { id?: number; workspaceId: number; name: string; variables: EnvVar[] }) {
    return this.tx(() => {
      const previous = e.id ? this.variables(id(e.id)) : {};
      let eid = e.id;
      if (eid) this.run("UPDATE environments SET name=? WHERE id=?", name(e.name), eid);
      else eid = this.insert("INSERT INTO environments(workspace_id,name) VALUES(?,?)", id(e.workspaceId), name(e.name));
      this.run("DELETE FROM environment_variables WHERE environment_id=?", eid);
      const seen = new Set<string>();
      for (const v of (e.variables ?? []).slice(0, 500)) {
        const key = str(v.name, 200).trim();
        if (!key) continue;
        if (!/^[\w.-]+$/.test(key)) throw new Error(`Variable "${key}" may only use letters, numbers, _ . -`);
        if (seen.has(key)) throw new Error(`Duplicate variable "${key}"`);
        seen.add(key);
        let value = str(v.value, 1e5);
        if (value === SECRET_MASK) value = previous[(v as any).originalName ?? key] ?? "";
        if (v.secret && value) value = this.cipher.encrypt(value);
        this.run("INSERT INTO environment_variables(environment_id,name,value,secret) VALUES(?,?,?,?)", eid, key, value, v.secret ? 1 : 0);
      }
      return eid;
    });
  }
  deleteEnvironment(eid: number) { this.run("DELETE FROM environments WHERE id=?", id(eid)); }

  // History
  addHistory(ws: number, data: RequestData, status: number, duration: number, error = "") {
    const clean = stripSecrets(data);
    this.run("INSERT INTO history(workspace_id,method,url,ts,status,duration,error,data) VALUES(?,?,?,?,?,?,?,?)", ws, data.method, redactUrl(data.url), Date.now(), status, Math.round(duration), error.slice(0, 500), JSON.stringify({ ...clean, body: clean.body.slice(0, 200000) }));
    this.run("DELETE FROM history WHERE id IN (SELECT id FROM history ORDER BY ts DESC, id DESC LIMIT -1 OFFSET 2000)");
  }
  history(ws: number, q: { search?: string; method?: Method | ""; outcome?: string; sort?: string } = {}): HistoryItem[] {
    const where = ["workspace_id=?"], args: any[] = [ws];
    if (q.search) { where.push("instr(lower(url), lower(?)) > 0"); args.push(str(q.search, 500)); }
    if (q.method) { where.push("method=?"); args.push(q.method); }
    if (q.outcome === "success") where.push("status BETWEEN 200 AND 399");
    if (q.outcome === "failed") where.push("(status=0 OR status>=400)");
    const order = ({ oldest: "ts ASC, id ASC", slowest: "duration DESC", status: "status DESC" } as Record<string, string>)[q.sort ?? ""] ?? "ts DESC, id DESC";
    return this.all(`SELECT id, method, url, ts, status, duration, error, data FROM history WHERE ${where.join(" AND ")} ORDER BY ${order}`, ...args).map((r) => ({ ...r, data: JSON.parse(r.data) })) as unknown as HistoryItem[];
  }
  historyCount(ws: number) { return (this.get("SELECT COUNT(*) AS n FROM history WHERE workspace_id=?", ws) as Row).n as number; }
  clearHistory(ws: number) { this.run("DELETE FROM history WHERE workspace_id=?", id(ws)); }
  prune() { const days = this.settings().historyDays; if (days > 0) this.run("DELETE FROM history WHERE ts < ?", Date.now() - days * 86400000); }

  // Mock endpoints
  mocks(ws: number): MockEndpoint[] { return this.all("SELECT id, data FROM mock_configs WHERE workspace_id=? ORDER BY id", ws).map((r) => ({ ...JSON.parse(r.data), id: r.id })); }
  saveMock(ws: number, m: MockEndpoint) {
    const status = Number(m.status), delayMs = Number(m.delayMs) || 0;
    if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error("Status must be between 200 and 599");
    if (delayMs < 0 || delayMs > 60000) throw new Error("Delay must be 0–60000 ms");
    if (!METHODS.includes(m.method)) throw new Error("Invalid method");
    if (!str(m.path, 2000).startsWith("/")) throw new Error("Path must start with /");
    const data = JSON.stringify({ method: m.method, path: str(m.path, 2000), status, delayMs, headers: kvList(m.headers), body: str(m.body, 5_000_000), enabled: m.enabled !== false });
    if (m.id) { this.run("UPDATE mock_configs SET data=? WHERE id=?", data, id(m.id)); return m.id; }
    return this.insert("INSERT INTO mock_configs(workspace_id,data) VALUES(?,?)", id(ws), data);
  }
  deleteMock(mid: number) { this.run("DELETE FROM mock_configs WHERE id=?", id(mid)); }
}
