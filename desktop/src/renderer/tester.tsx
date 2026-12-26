import { useRef, useState } from "react";
import { Send, X, Plus, Save, Copy, Download, GitCompare, Code2 } from "lucide-react";
import { METHODS, SECRET_MASK, emptyRequest, type Auth, type RequestData } from "../shared/types";
import { bridge, useApp, Editor, KVTable, Tabs, formatSize, statusClass, type Tab } from "./core";

export function Tester() {
  const app = useApp();
  const tab = app.tabs.find((t) => t.key === app.active) ?? app.tabs[0];
  return (
    <div className="view flush">
      <div className="tabbar">
        {app.tabs.map((t) => (
          <div key={t.key} className={"tab" + (t.key === tab?.key ? " on" : "")} onClick={() => app.setActive(t.key)} onAuxClick={(e) => e.button === 1 && app.closeTab(t.key)}>
            <b className={"m " + t.data.method}>{t.data.method}</b><span>{t.name}{t.dirty ? " •" : ""}</span>
            <button className="icon" title="Close tab" onClick={(e) => { e.stopPropagation(); app.closeTab(t.key); }}><X size={12} /></button>
          </div>
        ))}
        <button className="icon" title="New request" onClick={() => app.openTab({ data: emptyRequest() })}><Plus size={16} /></button>
      </div>
      {tab ? <RequestPane key={tab.key} tab={tab} /> : <div className="empty">No open requests.<button className="primary" onClick={() => app.openTab({ data: emptyRequest() })}>New request</button></div>}
    </div>
  );
}

function RequestPane({ tab }: { tab: Tab }) {
  const app = useApp();
  const { boot } = app;
  const [section, setSection] = useState("Params");
  const [split, setSplit] = useState(boot.settings.split);
  const box = useRef<HTMLDivElement>(null);
  const d = tab.data;
  const set = (patch: Partial<RequestData>) => app.updateTab(tab.key, { data: { ...d, ...patch }, dirty: true });
  const auth = (patch: Partial<Auth>) => set({ auth: { ...d.auth, ...patch } });

  async function send() {
    if (tab.token) return;
    const token = crypto.randomUUID();
    app.updateTab(tab.key, { token, error: undefined, response: undefined });
    try {
      const response = await bridge.call("http.send", { token, data: d });
      app.updateTab(tab.key, { token: undefined, response });
    } catch (e: any) { app.updateTab(tab.key, { token: undefined, error: e.message }); }
    app.refresh();
  }

  async function save() {
    let { collectionId, name, folderId } = tab;
    if (!tab.requestId) {
      if (!boot.collections.length) {
        await bridge.call("collection.save", { name: "My Collection" });
        await app.refresh();
      }
      const list = boot.collections.length ? boot.collections : (await bridge.call("bootstrap")).collections;
      const chosen = await app.ask({ title: "Save to collection", options: list.flatMap((c: any) => [{ value: `${c.id}:`, label: c.name }, ...boot.folders.filter((f) => f.collectionId === c.id).map((f) => ({ value: `${c.id}:${f.id}`, label: `${c.name} / ${f.name}` }))]) });
      if (!chosen) return;
      const [c, f] = chosen.split(":");
      collectionId = Number(c); folderId = f ? Number(f) : null;
      const n = await app.ask({ title: "Request name", initial: name === "Untitled" ? d.url || "New request" : name });
      if (!n) return;
      name = n;
    }
    const requestId = await app.run(bridge.call<number>("request.save", { id: tab.requestId, collectionId, folderId, name, description: tab.description, data: d }), "Request saved");
    if (requestId) { app.updateTab(tab.key, { requestId, collectionId, folderId, name, dirty: false }); app.refresh(); }
  }

  function drag(e: React.PointerEvent) {
    e.preventDefault();
    const rect = box.current!.getBoundingClientRect();
    let value = split;
    const move = (ev: PointerEvent) => { value = Math.round(Math.min(80, Math.max(20, ((ev.clientY - rect.top) / rect.height) * 100))); setSplit(value); };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); bridge.call("settings.save", { split: value }).then(app.refresh); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const count = { Params: d.params.length, Headers: d.headers.length };
  return (
    <div className="requestpane" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") send(); if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); save(); } }}>
      <div className="row urlbar">
        <select aria-label="HTTP method" className={"m " + d.method} value={d.method} onChange={(e) => set({ method: e.target.value as RequestData["method"] })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
        <input className="grow mono" aria-label="Request URL" placeholder="{{BASE_URL}}/api/users" value={d.url} onChange={(e) => set({ url: e.target.value })} onKeyDown={(e) => e.key === "Enter" && !e.ctrlKey && send()} />
        {tab.token ? <button className="danger" onClick={() => bridge.call("http.cancel", tab.token)}><X size={15} />Cancel</button> : <button className="primary" onClick={send}><Send size={15} />Send</button>}
        <button onClick={save} title="Save (Ctrl+S)"><Save size={15} />Save</button>
        <button className="icon" title="Generate code" onClick={() => app.go("codegen")}><Code2 size={16} /></button>
      </div>
      <div className="split" ref={box}>
        <section style={{ height: `${split}%` }}>
          <Tabs items={["Params", "Headers", "Auth", "Body", "Options"]} value={section} onChange={setSection} />
          <div className="pane">
            {section === "Params" && <><p className="muted">{count.Params ? "" : "Query parameters are appended to the URL."}</p><KVTable rows={d.params} onChange={(params) => set({ params })} /></>}
            {section === "Headers" && <KVTable rows={d.headers} keyLabel="Header" onChange={(headers) => set({ headers })} />}
            {section === "Auth" && (
              <div className="form">
                <label>Type<select value={d.auth.type} onChange={(e) => auth({ type: e.target.value as Auth["type"] })}><option value="none">None</option><option value="bearer">Bearer token</option><option value="basic">Basic authentication</option><option value="apikey">API key</option></select></label>
                {d.auth.type === "bearer" && <label>Token<input type="password" value={d.auth.token} onChange={(e) => auth({ token: e.target.value })} /></label>}
                {d.auth.type === "basic" && <><label>Username<input value={d.auth.username} onChange={(e) => auth({ username: e.target.value })} /></label><label>Password<input type="password" value={d.auth.password} onChange={(e) => auth({ password: e.target.value })} /></label></>}
                {d.auth.type === "apikey" && <><label>Key name<input value={d.auth.keyName} onChange={(e) => auth({ keyName: e.target.value })} /></label><label>Key value<input type="password" value={d.auth.keyValue === SECRET_MASK ? "" : d.auth.keyValue} onChange={(e) => auth({ keyValue: e.target.value })} /></label><label>Send in<select value={d.auth.keyIn} onChange={(e) => auth({ keyIn: e.target.value as Auth["keyIn"] })}><option value="header">Header</option><option value="query">Query string</option></select></label></>}
              </div>
            )}
            {section === "Body" && (
              <div className="fill">
                <select aria-label="Body type" value={d.bodyType} onChange={(e) => set({ bodyType: e.target.value as RequestData["bodyType"] })}><option value="none">No body</option><option value="json">JSON</option><option value="text">Plain text</option><option value="urlencoded">Form URL encoded</option><option value="multipart">Multipart form data</option></select>
                {(d.bodyType === "json" || d.bodyType === "text") && <Editor language={d.bodyType} value={d.body} onChange={(body) => set({ body })} />}
                {(d.bodyType === "urlencoded" || d.bodyType === "multipart") && <KVTable rows={d.form} files={d.bodyType === "multipart"} onChange={(form) => set({ form })} />}
                {["GET", "HEAD"].includes(d.method) && d.bodyType !== "none" && <p className="warn">{d.method} requests are sent without a body.</p>}
              </div>
            )}
            {section === "Options" && (
              <div className="form">
                <label>Timeout (ms, 0 = default {boot.settings.timeoutMs})<input type="number" min={0} value={d.timeoutMs} onChange={(e) => set({ timeoutMs: Number(e.target.value) })} /></label>
                <label>Description<textarea rows={3} value={tab.description} onChange={(e) => app.updateTab(tab.key, { description: e.target.value, dirty: true })} /></label>
              </div>
            )}
          </div>
        </section>
        <div className="divider" onPointerDown={drag} role="separator" aria-label="Resize panels" />
        <Response tab={tab} />
      </div>
    </div>
  );
}

function Response({ tab }: { tab: Tab }) {
  const app = useApp();
  const [view, setView] = useState("Pretty");
  const r = tab.response;
  if (!r) return <section className="response"><div className="empty">{tab.token ? <><div className="spinner" />Sending request…</> : tab.error ? <div className="errorbox" role="alert">{tab.error}</div> : "Send a request to see the response. Ctrl+Enter sends."}</div></section>;
  let pretty = r.body;
  let language: "json" | "xml" | "text" = /xml|html/.test(r.contentType) ? "xml" : "text";
  if (!r.binary && r.body.length < 3_000_000) { try { pretty = JSON.stringify(JSON.parse(r.body), null, 2); language = "json"; } catch { /* not JSON */ } }
  const compare = (side: "a" | "b") => { app.setCompare({ ...app.compare, [side]: r.body }); app.toast(`Set as comparison side ${side.toUpperCase()}. Open JSON Studio → Compare.`); };
  return (
    <section className="response">
      <div className="row meta">
        <span className={"badge " + statusClass(r.status)}>{r.status} {r.statusText}</span>
        <span className="muted">{r.timeMs} ms</span><span className="muted">{formatSize(r.size)}</span><span className="muted ellipsis">{r.contentType || "no content type"}</span>
        <span className="grow" />
        <button className="ghost" onClick={() => app.run(bridge.call("clipboard.write", r.body), "Copied")}><Copy size={14} />Copy</button>
        <button className="ghost" onClick={() => app.run(bridge.call("file.saveText", { name: language === "json" ? "response.json" : "response.txt", text: r.body, binary: r.binary }))}><Download size={14} />Save</button>
        <button className="ghost" onClick={() => compare("a")}><GitCompare size={14} />A</button>
        <button className="ghost" onClick={() => compare("b")}><GitCompare size={14} />B</button>
      </div>
      <Tabs items={["Pretty", "Raw", "Headers"]} value={view} onChange={setView} />
      <div className="pane fill">
        {view === "Headers" ? <table><tbody>{r.headers.map(([k, v], i) => <tr key={i}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
          : r.binary ? <p className="muted">Binary response ({formatSize(r.size)}). Use Save to write it to disk.</p>
          : <><small className="muted">Ctrl+F inside the viewer to search. Returned HTML is shown as text and never executed.</small><Editor readOnly language={view === "Pretty" ? language : "text"} value={view === "Pretty" ? pretty : r.body} /></>}
      </div>
    </section>
  );
}
