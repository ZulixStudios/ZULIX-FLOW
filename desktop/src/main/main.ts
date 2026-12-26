import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, screen, session, shell, nativeTheme, clipboard } from "electron";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, Store, cleanRequest, type Cipher } from "./db";
import { sendHttp } from "./http";
import { MockServer } from "./mock";
import { resolveRequest } from "../shared/request";
import type { Bootstrap, RequestData } from "../shared/types";

app.setAppUserModelId("studio.zulix.flow");
const userData = () => app.getPath("userData");
const dbFile = () => path.join(userData(), "data", "zulix-flow.db");
const backupDir = () => path.join(userData(), "backups");
const asset = (f: string) => path.join(__dirname, f);

let store: Store;
let main: BrowserWindow | null = null;
let splash: BrowserWindow | null = null;
let mock: MockServer;
const inflight = new Map<string, AbortController>();

const cipher: Cipher = {
  encrypt: (s) => (safeStorage.isEncryptionAvailable() ? "v1:" + safeStorage.encryptString(s).toString("base64") : "p:" + s),
  decrypt: (s) => (s.startsWith("v1:") ? safeStorage.decryptString(Buffer.from(s.slice(3), "base64")) : s.replace(/^p:/, "")),
};

const webPreferences = { preload: asset("preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };

function status(message: string, progress: number) {
  if (splash && !splash.isDestroyed()) splash.webContents.send("splash", { message, progress, version: app.getVersion() });
}

async function createSplash() {
  splash = new BrowserWindow({ width: 520, height: 340, frame: false, resizable: false, center: true, show: false, backgroundColor: "#0d1117", title: "ZULIX FLOW", icon: asset("icon.png"), webPreferences });
  splash.once("ready-to-show", () => splash?.show());
  await splash.loadFile(asset("splash.html"));
  if (!splash.isVisible()) splash.show();
}

function createMainWindow(): Promise<void> {
  const settings = store.settings();
  const saved = settings.rememberWindow ? store.getRaw("windowBounds") : undefined;
  const visible = saved && screen.getAllDisplays().some((d) => saved.x < d.bounds.x + d.bounds.width - 100 && saved.x + saved.width > d.bounds.x + 100 && saved.y >= d.bounds.y - 10 && saved.y < d.bounds.y + d.bounds.height - 100);
  const win = new BrowserWindow({
    width: 1280, height: 800, ...(visible ? saved : {}), minWidth: 900, minHeight: 600, show: false,
    backgroundColor: settings.theme === "light" ? "#f4f6f9" : "#0d1117", title: "ZULIX FLOW", icon: asset("icon.png"), webPreferences,
  });
  main = win;
  win.on("close", () => store.setRaw("windowBounds", { ...win.getNormalBounds() }));
  win.on("closed", () => { main = null; app.quit(); });
  win.webContents.on("render-process-gone", (_e, d) => {
    if (d.reason !== "clean-exit" && dialog.showMessageBoxSync({ type: "error", message: "The ZULIX FLOW window stopped unexpectedly.", buttons: ["Reload", "Quit"] }) === 0) win.reload();
    else if (d.reason !== "clean-exit") app.quit();
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The workspace did not finish loading within 30 seconds")), 30000);
    ipcMain.removeAllListeners("app-ready");
    ipcMain.once("app-ready", () => { clearTimeout(timer); resolve(); });
    win.loadFile(asset("index.html")).then(() => status("Almost ready...", 90), reject);
  });
}

function dailyBackup() {
  const target = path.join(backupDir(), `auto-${new Date().toISOString().slice(0, 10)}.db`);
  if (!fs.existsSync(target)) store.backup(target);
  fs.readdirSync(backupDir()).filter((f) => f.startsWith("auto-")).sort().slice(0, -5).forEach((f) => fs.rmSync(path.join(backupDir(), f)));
}

function validateDatabase(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const check = Object.values(db.prepare("PRAGMA quick_check").get() as object)[0];
    const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    const table = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE name='workspaces'").get();
    if (check !== "ok" || !table || version < 1 || version > MIGRATIONS.length) throw new Error("Not a valid ZULIX FLOW backup");
  } finally { db.close(); }
}

/** Moves the current database aside (never deletes it) and optionally installs a replacement. */
function replaceDatabase(source?: string) {
  const stamp = Date.now();
  for (const suffix of ["", "-wal", "-shm"]) if (fs.existsSync(dbFile() + suffix)) fs.renameSync(dbFile() + suffix, `${dbFile()}.replaced-${stamp}${suffix}`);
  if (source) fs.copyFileSync(source, dbFile());
}

async function initialize() {
  try {
    status("Initializing ZULIX FLOW...", 10);
    status("Connecting to local database...", 30);
    store = new Store(dbFile(), cipher);
    status("Preparing workspace...", 50);
    store.ensureDefaults();
    dailyBackup();
    status("Loading developer tools...", 70);
    mock ??= new MockServer(() => store.mocks(store.settings().workspaceId), (line) => main?.webContents.send("mock-log", line));
    mock.state = { running: false, port: store.settings().mockPort, host: store.settings().mockHost };
    nativeTheme.themeSource = store.settings().theme;
    await createMainWindow();
    status("Ready", 100);
    // Short hold so the transition is visible instead of a flash.
    await new Promise((r) => setTimeout(r, 450));
    main!.show();
    splash?.destroy();
    splash = null;
  } catch (error: any) {
    main?.removeAllListeners("closed");
    main?.destroy();
    main = null;
    const backups = fs.existsSync(backupDir()) ? fs.readdirSync(backupDir()).filter((f) => f.endsWith(".db")).sort() : [];
    const buttons = ["Retry", ...(backups.length ? ["Restore latest backup"] : []), "Start with a new database", "Quit"];
    const { response } = await dialog.showMessageBox(splash!, { type: "error", title: "ZULIX FLOW could not start", message: "ZULIX FLOW could not start", detail: `${error.message}\n\nYour existing data file is never deleted.\nLocation: ${dbFile()}`, buttons, cancelId: buttons.length - 1 });
    const choice = buttons[response];
    if (choice === "Quit") return app.quit();
    try { store?.close(); } catch { /* already closed */ }
    if (choice === "Restore latest backup") replaceDatabase(path.join(backupDir(), backups[backups.length - 1]));
    if (choice === "Start with a new database") replaceDatabase();
    await initialize();
  }
}

function bootstrap(): Bootstrap {
  const settings = store.settings();
  const ws = settings.workspaceId;
  return {
    settings, workspaces: store.workspaces(), collections: store.collections(ws), folders: store.folders(ws), requests: store.requests(ws),
    environments: store.environments(ws), mocks: store.mocks(ws), mock: mock.state, version: app.getVersion(), dbPath: dbFile(),
    encryption: safeStorage.isEncryptionAvailable(), historyCount: store.historyCount(ws),
  };
}

async function pickOpen(title: string, extensions: string[]) {
  const r = await dialog.showOpenDialog(main!, { title, properties: ["openFile"], filters: [{ name: title, extensions }, { name: "All files", extensions: ["*"] }] });
  return r.canceled ? null : r.filePaths[0];
}
async function pickSave(defaultName: string) {
  const r = await dialog.showSaveDialog(main!, { defaultPath: defaultName });
  return r.canceled || !r.filePath ? null : r.filePath;
}
/** Only files the user picked in a native dialog may be uploaded. */
const approvedFiles = () => new Set<string>(store.getRaw("approvedFiles") ?? []);
function readApproved(file: string) {
  if (!approvedFiles().has(file)) throw new Error(`Choose the upload file again using the file button: ${file}`);
  if (fs.statSync(file).size > 50 * 1024 * 1024) throw new Error("Upload files are limited to 50 MB");
  return fs.readFileSync(file);
}

const ws = () => store.settings().workspaceId;
const handlers: Record<string, (arg: any) => unknown> = {
  bootstrap: () => bootstrap(),
  "settings.save": (patch) => { const s = store.saveSettings(patch); nativeTheme.themeSource = s.theme; if (patch.historyDays !== undefined) store.prune(); return s; },
  "workspace.create": (n) => { const wid = store.createWorkspace(n); store.saveSettings({ workspaceId: wid, activeEnvId: store.environments(wid)[0].id }); return wid; },
  "workspace.switch": async (wid) => {
    if (!store.workspaces().some((w) => w.id === wid)) throw new Error("Unknown workspace");
    await mock.stop();
    const envs = store.environments(wid);
    const preferred = store.settings().defaultEnvId;
    store.saveSettings({ workspaceId: wid, activeEnvId: envs.some((e) => e.id === preferred) ? preferred : envs[0]?.id ?? 0 });
  },
  "workspace.rename": (a) => store.renameWorkspace(a.id, a.name),
  "workspace.delete": async (wid) => { await mock.stop(); store.deleteWorkspace(wid); store.ensureDefaults(); },
  "collection.save": (c) => store.saveCollection({ ...c, workspaceId: ws() }),
  "folder.save": (f) => store.saveFolder(f),
  "request.save": (r) => store.saveRequest(r),
  "request.duplicate": (rid) => store.duplicateRequest(rid),
  "item.remove": (a) => store.remove(a.kind, a.id),
  "item.reorder": (a) => store.reorder(a.kind, a.id, a.dir === -1 ? -1 : 1),
  "collection.export": async (cid) => {
    const file = await pickSave("zulix-collection.json");
    if (file) fs.writeFileSync(file, JSON.stringify(store.exportCollections(ws(), cid || undefined), null, 2));
    return file;
  },
  "collection.import": async () => {
    const file = await pickOpen("Collection JSON", ["json"]);
    if (!file) return 0;
    if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error("Import files are limited to 20 MB");
    return store.importCollections(ws(), JSON.parse(fs.readFileSync(file, "utf8")));
  },
  "env.save": (e) => store.saveEnvironment({ ...e, workspaceId: ws() }),
  "env.delete": (eid) => store.deleteEnvironment(eid),
  "env.reveal": (a) => store.reveal(a.id, a.name),
  "env.export": async (eid) => {
    const env = store.environments(ws()).find((e) => e.id === eid);
    if (!env) throw new Error("Environment not found");
    const file = await pickSave(`${env.name}.env.json`);
    if (file) fs.writeFileSync(file, JSON.stringify({ format: "zulix-environment", name: env.name, variables: env.variables.map((v) => ({ ...v, value: v.secret ? "" : v.value })) }, null, 2));
    return file;
  },
  "env.import": async () => {
    const file = await pickOpen("Environment JSON", ["json"]);
    if (!file) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (doc?.format !== "zulix-environment" || !Array.isArray(doc.variables)) throw new Error("Not a ZULIX FLOW environment file");
    return store.saveEnvironment({ workspaceId: ws(), name: doc.name, variables: doc.variables });
  },
  "codegen.vars": () => store.variables(store.settings().activeEnvId, false),
  "http.send": async (a: { token: string; data: RequestData }) => {
    const settings = store.settings();
    const data = cleanRequest(a.data);
    const { request, missing } = resolveRequest(data, store.variables(settings.activeEnvId));
    const controller = new AbortController();
    inflight.set(a.token, controller);
    const started = Date.now();
    try {
      if (missing.length) throw new Error(`Undefined variable(s): ${missing.join(", ")}. Check the active environment.`);
      const result = await sendHttp(request, { timeoutMs: request.timeoutMs || settings.timeoutMs, allowPrivate: settings.allowPrivateNetwork, signal: controller.signal, readFile: readApproved });
      store.addHistory(settings.workspaceId, data, result.status, result.timeMs);
      return result;
    } catch (e: any) {
      store.addHistory(settings.workspaceId, data, 0, Date.now() - started, e.message);
      throw e;
    } finally { inflight.delete(a.token); }
  },
  "http.cancel": (token) => inflight.get(token)?.abort(),
  "history.list": (q) => store.history(ws(), q),
  "history.clear": () => store.clearHistory(ws()),
  "mock.save": (m) => store.saveMock(ws(), m),
  "mock.delete": (mid) => store.deleteMock(mid),
  "mock.start": async (a) => {
    if (a.host === "0.0.0.0") {
      const r = await dialog.showMessageBox(main!, { type: "warning", message: "Expose the mock server to your network?", detail: "Anyone on the same network will be able to read your mock responses. Windows Firewall may also ask for permission.", buttons: ["Cancel", "Expose"], defaultId: 0, cancelId: 0 });
      if (r.response !== 1) throw new Error("Start cancelled");
    }
    store.saveSettings({ mockPort: a.port, mockHost: a.host });
    return mock.start(a.port, a.host);
  },
  "mock.stop": () => mock.stop(),
  "file.pickUpload": async () => {
    const file = await pickOpen("Upload file", ["*"]);
    if (file) store.setRaw("approvedFiles", [...approvedFiles().add(file)].slice(-100));
    return file;
  },
  "file.openText": async (extensions: string[]) => {
    const file = await pickOpen("Open file", extensions);
    if (!file) return null;
    if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error("Files are limited to 20 MB");
    return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  },
  "file.saveText": async (a) => {
    const file = await pickSave(path.basename(a.name));
    if (file) fs.writeFileSync(file, a.binary ? Buffer.from(a.text, "base64") : a.text);
    return file;
  },
  "clipboard.write": (text) => clipboard.writeText(String(text)),
  "hash": (a) => {
    if (!["md5", "sha1", "sha256", "sha384", "sha512"].includes(a.algorithm)) throw new Error("Unsupported algorithm");
    return createHash(a.algorithm).update(String(a.text), "utf8").digest("hex");
  },
  "db.backup": async () => {
    const file = await pickSave(`zulix-flow-backup-${new Date().toISOString().slice(0, 10)}.db`);
    if (file) store.backup(file);
    return file;
  },
  "db.restore": async () => {
    const file = await pickOpen("ZULIX FLOW backup", ["db"]);
    if (!file) return false;
    validateDatabase(file);
    const r = await dialog.showMessageBox(main!, { type: "warning", message: "Replace all current data with this backup?", detail: "The current database is kept alongside as a .replaced file. ZULIX FLOW will restart.", buttons: ["Cancel", "Restore"], cancelId: 0 });
    if (r.response !== 1) return false;
    await mock.stop();
    main?.removeAllListeners("close");
    store.close();
    replaceDatabase(file);
    app.relaunch();
    app.exit(0);
    return true;
  },
  "open.external": (url) => { if (/^https:\/\//i.test(url)) return shell.openExternal(url); },
  "license": () => fs.readFileSync(asset("LICENSE.txt"), "utf8"),
};

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    const win = main?.isVisible() ? main : splash;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-navigate", (e) => e.preventDefault());
    contents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    ipcMain.handle("zulix", async (event, channel: string, arg: unknown) => {
      try {
        if (!event.senderFrame?.url.startsWith("file://")) throw new Error("Untrusted sender");
        if (!Object.prototype.hasOwnProperty.call(handlers, channel)) throw new Error("Unknown channel");
        return { ok: true, value: await handlers[channel](arg) };
      } catch (e: any) { return { ok: false, error: e?.message ?? String(e) }; }
    });
    await createSplash();
    await initialize();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => { mock?.stop(); try { store?.close(); } catch { /* closed */ } });
}
