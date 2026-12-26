import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { LayoutGrid, Send, Library, Layers, History as HistoryIcon, Server, Braces, Code2, Wrench, Settings as Cog, PanelLeft, Plus, Pencil, Trash2 } from "lucide-react";
import { emptyRequest, type Bootstrap, type Settings as S } from "../shared/types";
import { AppContext, Modal, bridge, useApp, type Ctx, type Dialog, type Tab } from "./core";
import { Tester } from "./tester";
import { Collections, Environments } from "./organize";
import { History, Mock } from "./services";
import { Studio } from "./studio";
import { CodeGen, DevTools } from "./tools";
import { Overview, SettingsView, Onboarding } from "./settings";

const NAV = [["overview", "Overview", LayoutGrid], ["tester", "API Tester", Send], ["collections", "Collections", Library], ["environments", "Environments", Layers], ["history", "History", HistoryIcon], ["mock", "Mock Server", Server], ["json", "JSON Studio", Braces], ["codegen", "Code Generator", Code2], ["tools", "Developer Tools", Wrench], ["settings", "Settings", Cog]] as const;

export function applyAppearance(s: S) {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.style.setProperty("--accent", s.accent);
  root.style.setProperty("--editor-size", `${s.fontSize}px`);
  root.style.setProperty("--mono", s.fontFamily);
}

function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [view, setView] = useState("overview");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState("");
  const [compare, setCompare] = useState({ a: "", b: "" });
  const [toast, setToast] = useState<{ message: string; bad?: boolean } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((message: string, bad?: boolean) => {
    setToast({ message, bad });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), bad ? 6000 : 2500);
  }, []);
  const refresh = useCallback(async () => {
    const next = await bridge.call<Bootstrap>("bootstrap");
    applyAppearance(next.settings);
    setBoot(next);
  }, []);
  const go = useCallback((v: string) => { setView(v); bridge.call("settings.save", { lastView: v }); }, []);

  useEffect(() => {
    (async () => {
      const first = await bridge.call<Bootstrap>("bootstrap");
      applyAppearance(first.settings);
      setBoot(first);
      if (first.settings.reopenLastView && NAV.some((n) => n[0] === first.settings.lastView)) setView(first.settings.lastView);
      const tab: Tab = { key: crypto.randomUUID(), name: "Untitled", description: "", data: emptyRequest() };
      setTabs([tab]);
      setActive(tab.key);
      requestAnimationFrame(() => setTimeout(bridge.ready, 0));
    })().catch((e) => { document.getElementById("root")!.textContent = `Failed to load: ${e.message}`; });
    return bridge.on("mock-log", (line: string) => setLog((l) => [line, ...l].slice(0, 100)));
  }, []);

  if (!boot) return null;

  const ctx: Ctx = {
    boot, refresh, go, tabs, active, setActive, compare, setCompare, toast: showToast,
    ask: (d) => new Promise((resolve) => setDialog({ ...d, resolve })),
    run: async (p, done) => {
      try { const v = await p; if (done) showToast(done); return v; }
      catch (e: any) { showToast(e.message, true); return undefined; }
    },
    openTab: (t) => {
      const existing = t.requestId ? tabs.find((x) => x.requestId === t.requestId) : undefined;
      if (existing) return setActive(existing.key);
      const tab: Tab = { name: "Untitled", description: "", ...t, key: crypto.randomUUID(), data: structuredClone(t.data) };
      setTabs((l) => [...l, tab]);
      setActive(tab.key);
    },
    updateTab: (key, patch) => setTabs((l) => l.map((t) => (t.key === key ? { ...t, ...patch } : t))),
    closeTab: (key) => {
      const i = tabs.findIndex((t) => t.key === key);
      const t = tabs[i];
      if (t.token) bridge.call("http.cancel", t.token);
      const left = tabs.filter((x) => x.key !== key);
      setTabs(left);
      if (active === key) setActive(left[Math.max(0, i - 1)]?.key ?? "");
    },
  };
  const collapsed = boot.settings.sidebarCollapsed;
  const switchWorkspace = async (id: number) => { await ctx.run(bridge.call("workspace.switch", id)); setTabs([]); setActive(""); setLog([]); await refresh(); };

  return (
    <AppContext.Provider value={ctx}>
      <div className={"shell" + (collapsed ? " collapsed" : "")}>
        <aside>
          <div className="brand"><img src="icon.png" alt="" /><b>ZULIX FLOW</b></div>
          <WorkspacePicker onSwitch={switchWorkspace} />
          <nav>{NAV.map(([id, label, Icon]) => <button key={id} title={label} className={view === id ? "on" : ""} onClick={() => go(id)}><Icon size={17} /><span>{label}</span></button>)}</nav>
          <button className="collapse" title="Toggle sidebar" onClick={async () => { await bridge.call("settings.save", { sidebarCollapsed: !collapsed }); refresh(); }}><PanelLeft size={17} /><span>Collapse</span></button>
        </aside>
        <main>
          {view === "overview" && <Overview />}
          {view === "tester" && <Tester />}
          {view === "collections" && <Collections />}
          {view === "environments" && <Environments />}
          {view === "history" && <History />}
          {view === "mock" && <Mock key={boot.settings.workspaceId} log={log} />}
          {view === "json" && <Studio />}
          {view === "codegen" && <CodeGen />}
          {view === "tools" && <DevTools />}
          {view === "settings" && <SettingsView />}
        </main>
        <footer>
          <span><i className={"dot " + (tabs.some((t) => t.token) ? "busy" : "")} />{tabs.some((t) => t.token) ? "Sending request" : "Ready"}</span>
          <label>Environment<select value={boot.settings.activeEnvId} onChange={async (e) => { await ctx.run(bridge.call("settings.save", { activeEnvId: Number(e.target.value) })); refresh(); }}>
            <option value={0}>None</option>{boot.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <span>Database: SQLite connected</span>
          {boot.mock.running && <span>Mock :{boot.mock.port}</span>}
          <span className="grow" /><span>v{boot.version}</span>
        </footer>
      </div>
      {!boot.settings.onboarded && <Onboarding />}
      {dialog && <Modal dialog={dialog} close={() => setDialog(null)} />}
      {toast && <div className={"toast" + (toast.bad ? " bad" : "")} role="status">{toast.message}</div>}
    </AppContext.Provider>
  );
}

function WorkspacePicker({ onSwitch }: { onSwitch: (id: number) => void }) {
  const app = useApp();
  const current = app.boot.workspaces.find((w) => w.id === app.boot.settings.workspaceId)!;
  const done = async (p: Promise<unknown>) => { await app.run(p); await app.refresh(); };
  return (
    <div className="workspace">
      <select aria-label="Workspace" value={current.id} onChange={(e) => onSwitch(Number(e.target.value))}>{app.boot.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <button className="icon" title="New workspace" onClick={async () => { const n = await app.ask({ title: "Workspace name", initial: "New workspace" }); if (n) done(bridge.call("workspace.create", n)); }}><Plus size={14} /></button>
      <button className="icon" title="Rename workspace" onClick={async () => { const n = await app.ask({ title: "Rename workspace", initial: current.name }); if (n) done(bridge.call("workspace.rename", { id: current.id, name: n })); }}><Pencil size={14} /></button>
      <button className="icon" title="Delete workspace" onClick={async () => { if (await app.ask({ title: `Delete ${current.name}?`, message: "Its collections, environments, history and mocks are deleted.", confirm: "Delete", danger: true })) done(bridge.call("workspace.delete", current.id)); }}><Trash2 size={14} /></button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
