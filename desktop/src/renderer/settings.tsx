import { useState } from "react";
import { Send, Braces, Server, Library } from "lucide-react";
import { emptyRequest, type Settings } from "../shared/types";
import { bridge, useApp } from "./core";

export function Overview() {
  const app = useApp();
  const { boot } = app;
  const stats: [string, number, string][] = [["Collections", boot.collections.length, "collections"], ["Saved requests", boot.requests.length, "collections"], ["Environments", boot.environments.length, "environments"], ["History entries", boot.historyCount, "history"], ["Mock endpoints", boot.mocks.length, "mock"]];
  return (
    <div className="view">
      <div className="hero"><h1>Everything Flows.</h1><p className="muted">Development Simplified. Your data stays on this computer.</p></div>
      <div className="grid">{stats.map(([label, n, to]) => <button key={label} className="stat" onClick={() => app.go(to)}><b>{n}</b><span>{label}</span></button>)}</div>
      <h4>Start something</h4>
      <div className="row">
        <button className="primary" onClick={() => { app.openTab({ data: emptyRequest() }); app.go("tester"); }}><Send size={14} />New request</button>
        <button onClick={() => app.go("collections")}><Library size={14} />Organize collections</button>
        <button onClick={() => app.go("json")}><Braces size={14} />Open JSON Studio</button>
        <button onClick={() => app.go("mock")}><Server size={14} />Start a mock API</button>
      </div>
    </div>
  );
}

const ACCENTS = ["#2f81f7", "#06b6d4", "#8b5cf6", "#10b981", "#f59e0b"];

export function SettingsView() {
  const app = useApp();
  const { boot } = app;
  const s = boot.settings;
  const [license, setLicense] = useState("");
  const save = async (patch: Partial<Settings>) => { await app.run(bridge.call("settings.save", patch)); app.refresh(); };
  const check = (key: "reopenLastView" | "rememberWindow" | "allowPrivateNetwork", label: string) => <label className="check"><input type="checkbox" checked={s[key]} onChange={(e) => save({ [key]: e.target.checked })} />{label}</label>;
  const number = (key: "fontSize" | "timeoutMs" | "historyDays", label: string, min: number, max: number) => <label>{label}<input type="number" min={min} max={max} defaultValue={s[key]} key={s[key]} onBlur={(e) => save({ [key]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })} /></label>;
  return (
    <div className="view">
      <header><h2>Settings</h2></header>
      <div className="card form"><h3>Appearance</h3>
        <label>Theme<select value={s.theme} onChange={(e) => save({ theme: e.target.value as Settings["theme"] })}><option value="dark">Dark</option><option value="light">Light</option></select></label>
        <label>Accent color<span className="row">{ACCENTS.map((c) => <button key={c} aria-label={`Accent ${c}`} className={"accent" + (s.accent === c ? " on" : "")} style={{ background: c }} onClick={() => save({ accent: c })} />)}</span></label>
        {number("fontSize", "Editor font size", 10, 24)}
        <label>Editor font<select value={s.fontFamily} onChange={(e) => save({ fontFamily: e.target.value })}>{[["Cascadia Code, Consolas, monospace", "Cascadia Code"], ["Consolas, monospace", "Consolas"], ["Courier New, monospace", "Courier New"], ["Lucida Console, monospace", "Lucida Console"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      <div className="card form"><h3>Requests and history</h3>
        {number("timeoutMs", "Default timeout (ms)", 100, 600000)}
        {number("historyDays", "Keep history for days (0 = no age limit, max 2000 entries)", 0, 3650)}
        <label>Default environment (selected when switching workspaces)<select value={s.defaultEnvId} onChange={(e) => save({ defaultEnvId: Number(e.target.value) })}><option value={0}>First available</option>{boot.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        {check("allowPrivateNetwork", "Allow private network requests (10.x, 172.16–31.x, 192.168.x). Localhost is always allowed.")}
      </div>
      <div className="card form"><h3>Startup and window</h3>{check("reopenLastView", "Reopen the last view on startup")}{check("rememberWindow", "Remember window size and position")}
        <button onClick={() => save({ sidebarCollapsed: false, split: 50 })}>Reset layout</button></div>
      <div className="card form"><h3>Data</h3>
        <p className="muted mono">{boot.dbPath}</p>
        <div className="row">
          <button onClick={() => app.run(bridge.call("db.backup"))}>Back up database…</button>
          <button onClick={() => app.run(bridge.call("db.restore"))}>Restore backup…</button>
          <button onClick={async () => { await app.run(bridge.call("collection.export", 0)); }}>Export collections…</button>
          <button onClick={async () => { await app.run(bridge.call("collection.import")); app.refresh(); }}>Import collections…</button>
        </div>
        <p className="muted">A daily automatic backup is kept (last 5). Encrypted secrets can only be read by the same Windows user account.</p>
      </div>
      <div className="card form"><h3>About</h3><p>ZULIX FLOW {boot.version} · by ZULIX · MIT License</p>
        <button onClick={async () => setLicense(license ? "" : await bridge.call("license"))}>{license ? "Hide license" : "View license"}</button>
        {license && <pre className="output">{license}</pre>}
      </div>
    </div>
  );
}

export function Onboarding() {
  const app = useApp();
  const current = app.boot.workspaces.find((w) => w.id === app.boot.settings.workspaceId)!;
  const [name, setName] = useState(current.name);
  const [theme, setTheme] = useState(app.boot.settings.theme);
  async function finish(skip: boolean) {
    if (!skip && name.trim()) await app.run(bridge.call("workspace.rename", { id: current.id, name }));
    await app.run(bridge.call("settings.save", { onboarded: true, ...(skip ? {} : { theme }) }));
    app.refresh();
  }
  return (
    <div className="overlay">
      <form className="modal onboarding" onSubmit={(e) => { e.preventDefault(); finish(false); }}>
        <img src="icon.png" alt="" />
        <h2>Welcome to ZULIX FLOW</h2>
        <p className="muted">API testing, mock servers, JSON tools and developer utilities in one local workspace. No account needed.</p>
        <label>Create your local workspace<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Choose appearance<select value={theme} onChange={(e) => { setTheme(e.target.value as Settings["theme"]); document.documentElement.dataset.theme = e.target.value; }}><option value="dark">Dark</option><option value="light">Light</option></select></label>
        <div className="row end"><button type="button" onClick={() => finish(true)}>Skip</button><button className="primary">Finish setup</button></div>
      </form>
    </div>
  );
}
