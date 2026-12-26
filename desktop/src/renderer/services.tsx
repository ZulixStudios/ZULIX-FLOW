import { useEffect, useState } from "react";
import { Play, Square, Plus, Trash2, RotateCcw } from "lucide-react";
import { METHODS, type HistoryItem, type MockEndpoint } from "../shared/types";
import { bridge, useApp, VirtualList, KVTable, Editor, statusClass } from "./core";

export function History() {
  const app = useApp();
  const [q, setQ] = useState({ search: "", method: "", outcome: "", sort: "newest" });
  const [items, setItems] = useState<HistoryItem[]>([]);
  useEffect(() => { const t = setTimeout(() => app.run(bridge.call<HistoryItem[]>("history.list", q)).then((v) => v && setItems(v)), 200); return () => clearTimeout(t); }, [q, app.boot.historyCount]);
  const select = (key: keyof typeof q, options: [string, string][]) => <select aria-label={key} value={q[key]} onChange={(e) => setQ({ ...q, [key]: e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
  return (
    <div className="view column">
      <header><h2>History</h2><input placeholder="Search URL…" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value })} />
        {select("method", [["", "All methods"], ...METHODS.map((m) => [m, m] as [string, string])])}
        {select("outcome", [["", "All results"], ["success", "Successful"], ["failed", "Failed"]])}
        {select("sort", [["newest", "Newest"], ["oldest", "Oldest"], ["slowest", "Slowest"], ["status", "Status"]])}
        <span className="grow" />
        <button onClick={async () => { if (await app.ask({ title: "Clear all history in this workspace?", confirm: "Clear", danger: true })) { await app.run(bridge.call("history.clear")); setItems([]); app.refresh(); } }}><Trash2 size={14} />Clear</button>
      </header>
      {items.length ? (
        <VirtualList items={items} height={42} render={(h) => (
          <div className="item" title={h.error}>
            <b className={"m " + h.method}>{h.method}</b><span className="grow ellipsis mono">{h.url}</span>
            <span className={"badge " + statusClass(h.status)}>{h.status || "ERR"}</span><span className="muted num">{h.duration} ms</span><span className="muted num wide">{new Date(h.ts).toLocaleString()}</span>
            <button className="ghost" onClick={() => { app.openTab({ name: "Replay", data: h.data }); app.go("tester"); }}><RotateCcw size={13} />Replay</button>
          </div>
        )} />
      ) : <div className="empty">No matching requests.</div>}
      <p className="muted">Literal tokens, passwords and sensitive headers are not stored. Replays that relied on them need them re-entered.</p>
    </div>
  );
}

const blank = (): MockEndpoint => ({ id: 0, method: "GET", path: "/api/users", status: 200, headers: [], body: '{\n  "users": []\n}', delayMs: 0, enabled: true });

export function Mock({ log }: { log: string[] }) {
  const app = useApp();
  const { boot, run, refresh } = app;
  const [draft, setDraft] = useState<MockEndpoint>(boot.mocks[0] ?? blank());
  const [port, setPort] = useState(boot.settings.mockPort);
  const [host, setHost] = useState(boot.settings.mockHost);
  const set = (patch: Partial<MockEndpoint>) => setDraft({ ...draft, ...patch });
  const running = boot.mock.running;
  const base = `http://127.0.0.1:${boot.mock.port}`;
  async function save() {
    const id = await run(bridge.call<number>("mock.save", draft), "Endpoint saved");
    if (id) { set({ id }); refresh(); }
  }
  return (
    <div className="view column">
      <header><h2>Mock Server</h2><span className={"badge " + (running ? "ok" : "")}>{running ? `Running on ${boot.mock.host}:${boot.mock.port}` : "Stopped"}</span><span className="grow" />
        <label className="check">Port<input type="number" style={{ width: 90 }} disabled={running} value={port} onChange={(e) => setPort(Number(e.target.value))} /></label>
        <select aria-label="Bind address" disabled={running} value={host} onChange={(e) => setHost(e.target.value)}><option value="127.0.0.1">This PC only</option><option value="0.0.0.0">Local network (warning)</option></select>
        {running ? <button className="danger" onClick={async () => { await run(bridge.call("mock.stop")); refresh(); }}><Square size={14} />Stop</button>
          : <button className="primary" onClick={async () => { await run(bridge.call("mock.start", { port, host })); refresh(); }}><Play size={14} />Start server</button>}
      </header>
      <div className="columns">
        <div className="card list">
          <button className="ghost" onClick={() => setDraft(blank())}><Plus size={14} />New endpoint</button>
          {boot.mocks.map((m) => <button key={m.id} className={"link" + (m.id === draft.id ? " on" : "")} onClick={() => setDraft(m)}><b className={"m " + m.method}>{m.method}</b><span className="ellipsis">{m.path}</span><small className="muted">{m.enabled ? m.status : "off"}</small></button>)}
        </div>
        <div className="card grow scroll">
          <div className="row">
            <select aria-label="Method" value={draft.method} onChange={(e) => set({ method: e.target.value as MockEndpoint["method"] })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
            <input className="grow mono" aria-label="Path" value={draft.path} onChange={(e) => set({ path: e.target.value })} placeholder="/api/users/:id" />
            <label className="check">Status<input type="number" style={{ width: 80 }} value={draft.status} onChange={(e) => set({ status: Number(e.target.value) })} /></label>
            <label className="check">Delay ms<input type="number" style={{ width: 90 }} value={draft.delayMs} onChange={(e) => set({ delayMs: Number(e.target.value) })} /></label>
            <label className="check"><input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Enabled</label>
          </div>
          <h4>Response headers</h4>
          <KVTable rows={draft.headers} onChange={(headers) => set({ headers })} />
          <h4>Response body</h4>
          <div className="box"><Editor language="json" value={draft.body} onChange={(body) => setDraft((d) => ({ ...d, body }))} /></div>
          <div className="row">
            {draft.id > 0 && <button onClick={async () => { await run(bridge.call("mock.delete", draft.id)); setDraft(blank()); refresh(); }}><Trash2 size={14} />Delete</button>}
            <button onClick={() => { app.openTab({ name: "Mock test", data: { method: draft.method, url: base + draft.path, params: [], headers: [], auth: { type: "none", token: "", username: "", password: "", keyName: "X-API-Key", keyValue: "", keyIn: "header" }, bodyType: "none", body: "", form: [], timeoutMs: 0 } }); app.go("tester"); }}>Test in API Tester</button>
            <span className="grow" /><button className="primary" onClick={save}>Save endpoint</button>
          </div>
        </div>
      </div>
      <pre className="log">{log.length ? log.join("\n") : "Incoming requests appear here."}</pre>
    </div>
  );
}
