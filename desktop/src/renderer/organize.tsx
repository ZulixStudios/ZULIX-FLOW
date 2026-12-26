import { useEffect, useState } from "react";
import { Plus, Upload, Download, Folder, Pencil, Trash2, Copy, ArrowUp, ArrowDown, FolderPlus, MoveRight, Eye, FileText, Play } from "lucide-react";
import { SECRET_MASK, emptyRequest, type Collection, type EnvVar, type SavedRequest } from "../shared/types";
import { bridge, useApp } from "./core";

export function Collections() {
  const app = useApp();
  const { boot, ask, run, refresh } = app;
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const t = setTimeout(() => setQuery(filter.toLowerCase()), 150); return () => clearTimeout(t); }, [filter]);
  const act = async (channel: string, arg?: unknown, done?: string) => { await run(bridge.call(channel, arg), done); await refresh(); };
  const rename = async (channel: string, item: any) => { const name = await ask({ title: "Rename", initial: item.name }); if (name) act(channel, { ...item, name }); };
  const remove = async (kind: string, id: number, name: string) => { if (await ask({ title: `Delete "${name}"?`, message: "This cannot be undone.", confirm: "Delete", danger: true })) act("item.remove", { kind, id }); };
  const order = (kind: string, id: number) => (
    <>
      <button className="icon" title="Move up" onClick={() => act("item.reorder", { kind, id, dir: -1 })}><ArrowUp size={13} /></button>
      <button className="icon" title="Move down" onClick={() => act("item.reorder", { kind, id, dir: 1 })}><ArrowDown size={13} /></button>
    </>
  );
  const move = async (r: SavedRequest) => {
    const options = boot.collections.flatMap((c) => [{ value: `${c.id}:`, label: c.name }, ...boot.folders.filter((f) => f.collectionId === c.id).map((f) => ({ value: `${c.id}:${f.id}`, label: `${c.name} / ${f.name}` }))]);
    const target = await ask({ title: `Move "${r.name}" to`, options, confirm: "Move" });
    if (!target) return;
    const [c, f] = target.split(":");
    act("request.save", { ...r, collectionId: Number(c), folderId: f ? Number(f) : null }, "Moved");
  };
  const row = (r: SavedRequest, depth: number) => (
    <div className="item" key={r.id} style={{ paddingLeft: depth * 22 + 8 }}>
      <button className="link grow" onClick={() => { app.openTab({ requestId: r.id, collectionId: r.collectionId, folderId: r.folderId, name: r.name, description: r.description, data: r.data }); app.go("tester"); }}>
        <b className={"m " + r.data.method}>{r.data.method}</b>{r.name}<small className="muted ellipsis">{r.description || r.data.url}</small>
      </button>
      <span className="actions">
        {order("requests", r.id)}
        <button className="icon" title="Rename" onClick={() => rename("request.save", r)}><Pencil size={13} /></button>
        <button className="icon" title="Edit description" onClick={async () => { const v = await ask({ title: "Description", initial: r.description }); if (v !== null) act("request.save", { ...r, description: v }); }}><FileText size={13} /></button>
        <button className="icon" title="Duplicate" onClick={() => act("request.duplicate", r.id)}><Copy size={13} /></button>
        <button className="icon" title="Move to…" onClick={() => move(r)}><MoveRight size={13} /></button>
        <button className="icon" title="Delete" onClick={() => remove("requests", r.id, r.name)}><Trash2 size={13} /></button>
      </span>
    </div>
  );
  const match = (r: SavedRequest) => !query || (r.name + r.data.url).toLowerCase().includes(query);
  const card = (c: Collection) => {
    const mine = boot.requests.filter((r) => r.collectionId === c.id && match(r));
    return (
      <div className="card" key={c.id}>
        <div className="item head">
          <div className="grow"><h3>{c.name}</h3><small className="muted">{c.description || "No description"}</small></div>
          <span className="actions">
            {order("collections", c.id)}
            <button className="icon" title="New request" onClick={async () => { const n = await ask({ title: "Request name", initial: "New request" }); if (n) act("request.save", { collectionId: c.id, name: n, data: emptyRequest() }); }}><Plus size={14} /></button>
            <button className="icon" title="New folder" onClick={async () => { const n = await ask({ title: "Folder name", initial: "New folder" }); if (n) act("folder.save", { collectionId: c.id, name: n }); }}><FolderPlus size={14} /></button>
            <button className="icon" title="Rename" onClick={() => rename("collection.save", c)}><Pencil size={14} /></button>
            <button className="icon" title="Edit description" onClick={async () => { const v = await ask({ title: "Description", initial: c.description }); if (v !== null) act("collection.save", { ...c, description: v }); }}><FileText size={14} /></button>
            <button className="icon" title="Export" onClick={() => act("collection.export", c.id)}><Download size={14} /></button>
            <button className="icon" title="Delete" onClick={() => remove("collections", c.id, c.name)}><Trash2 size={14} /></button>
          </span>
        </div>
        {boot.folders.filter((f) => f.collectionId === c.id).map((f) => (
          <div key={f.id}>
            <div className="item"><Folder size={14} /><span className="grow">{f.name}</span><span className="actions">{order("folders", f.id)}<button className="icon" title="Rename" onClick={() => rename("folder.save", f)}><Pencil size={13} /></button><button className="icon" title="Delete" onClick={() => remove("folders", f.id, f.name)}><Trash2 size={13} /></button></span></div>
            {mine.filter((r) => r.folderId === f.id).map((r) => row(r, 1))}
          </div>
        ))}
        {mine.filter((r) => !r.folderId).map((r) => row(r, 0))}
      </div>
    );
  };
  return (
    <div className="view">
      <header><h2>Collections</h2><input placeholder="Search requests…" value={filter} onChange={(e) => setFilter(e.target.value)} /><span className="grow" />
        <button onClick={() => act("collection.import")}><Upload size={14} />Import</button>
        <button onClick={() => act("collection.export", 0)} disabled={!boot.collections.length}><Download size={14} />Export all</button>
        <button className="primary" onClick={async () => { const name = await ask({ title: "Collection name", initial: "New collection" }); if (name) act("collection.save", { name }); }}><Plus size={14} />New collection</button>
      </header>
      <p className="muted">Exports never contain literal tokens or passwords. Use {"{{variables}}"} to keep references.</p>
      {boot.collections.length ? boot.collections.map(card) : <div className="empty">No collections yet. Create one to organize your requests.</div>}
    </div>
  );
}

export function Environments() {
  const app = useApp();
  const { boot, ask, run, refresh } = app;
  const [selected, setSelected] = useState(boot.settings.activeEnvId);
  const env = boot.environments.find((e) => e.id === selected) ?? boot.environments[0];
  type Row = EnvVar & { originalName?: string };
  const [rows, setRows] = useState<Row[]>([]);
  const [name, setName] = useState("");
  useEffect(() => { setRows(env?.variables.map((v) => ({ ...v, originalName: v.name })) ?? []); setName(env?.name ?? ""); }, [env?.id, JSON.stringify(env)]);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const reload = async <T,>(p: Promise<T>, done?: string) => { const v = await run(p, done); await refresh(); return v; };
  return (
    <div className="view">
      <header><h2>Environments</h2><span className="grow" />
        <button onClick={async () => { const id = await reload(bridge.call<number | null>("env.import")); if (id) setSelected(id); }}><Upload size={14} />Import</button>
        <button className="primary" onClick={async () => { const n = await ask({ title: "Environment name", initial: "Custom" }); if (n) { const id = await reload(bridge.call<number>("env.save", { name: n, variables: [] })); if (id) setSelected(id); } }}><Plus size={14} />New environment</button>
      </header>
      <div className="pills">{boot.environments.map((e) => <button key={e.id} className={e.id === env?.id ? "on" : ""} onClick={() => setSelected(e.id)}>{e.name}{e.id === boot.settings.activeEnvId && <i className="dot" title="Active" />}</button>)}</div>
      {env ? (
        <div className="card">
          <div className="row"><input value={name} aria-label="Environment name" onChange={(e) => setName(e.target.value)} /><span className="grow" />
            <button onClick={() => reload(bridge.call("settings.save", { activeEnvId: env.id }), `${env.name} is active`)}><Play size={14} />Set active</button>
            <button onClick={() => reload(bridge.call("env.export", env.id))}><Download size={14} />Export</button>
            <button onClick={async () => { if (await ask({ title: `Delete ${env.name}?`, confirm: "Delete", danger: true })) reload(bridge.call("env.delete", env.id)); }}><Trash2 size={14} />Delete</button>
          </div>
          {rows.map((r, i) => (
            <div className="row" key={i}>
              <input className="mono" placeholder="NAME" value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
              <input className="grow mono" type={r.secret ? "password" : "text"} placeholder={r.value === SECRET_MASK ? "•••••••• (saved secret)" : "Value"} value={r.value === SECRET_MASK ? "" : r.value} onChange={(e) => set(i, { value: e.target.value })} />
              <label className="check"><input type="checkbox" checked={r.secret} onChange={async (e) => {
                const value = !e.target.checked && r.value === SECRET_MASK ? await bridge.call("env.reveal", { id: env.id, name: r.originalName }) : r.value;
                set(i, { secret: e.target.checked, value });
              }} />Secret</label>
              {r.value === SECRET_MASK && <button className="icon" title="Reveal value" onClick={async () => set(i, { value: await bridge.call("env.reveal", { id: env.id, name: r.originalName }), secret: false })}><Eye size={14} /></button>}
              <button className="icon" title="Remove variable" onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="row"><button className="ghost" onClick={() => setRows([...rows, { name: "", value: "", secret: false }])}><Plus size={14} />Add variable</button><span className="grow" />
            <button className="primary" onClick={() => reload(bridge.call("env.save", { id: env.id, name, variables: rows }), "Environment saved")}>Save changes</button></div>
          <p className="muted">Use {"{{NAME}}"} in URLs, headers, auth and bodies. Secrets are encrypted with {boot.encryption ? "Windows data protection (DPAPI) through Electron safeStorage" : "no encryption: the OS keystore is unavailable"} and are left out of exports.</p>
        </div>
      ) : <div className="empty">No environments.</div>}
    </div>
  );
}
