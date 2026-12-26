import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { basicSetup, EditorView } from "codemirror";
import { Compartment, EditorState } from "@codemirror/state";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { oneDark } from "@codemirror/theme-one-dark";
import { Plus, Trash2, FileUp } from "lucide-react";
import type { Bootstrap, HttpResult, KV, RequestData } from "../shared/types";

export const bridge = (window as any).zulix as {
  call<T = any>(channel: string, arg?: unknown): Promise<T>;
  ready(): void;
  on(channel: string, fn: (p: any) => void): () => void;
};

export interface Tab { key: string; requestId?: number; collectionId?: number; folderId?: number | null; name: string; description: string; data: RequestData; response?: HttpResult; error?: string; token?: string; dirty?: boolean }
export type Dialog = { title: string; message?: string; initial?: string; confirm?: string; danger?: boolean; options?: { value: string; label: string }[]; resolve: (v: string | null) => void };
export interface Ctx {
  boot: Bootstrap; refresh: () => Promise<void>; go: (view: string) => void;
  toast: (message: string, bad?: boolean) => void;
  ask: (d: Omit<Dialog, "resolve">) => Promise<string | null>;
  run: <T>(p: Promise<T>, done?: string) => Promise<T | undefined>;
  openTab: (t: Partial<Tab> & { data: RequestData }) => void;
  tabs: Tab[]; active: string; setActive: (k: string) => void;
  updateTab: (key: string, patch: Partial<Tab>) => void; closeTab: (key: string) => void;
  compare: { a: string; b: string }; setCompare: (c: { a: string; b: string }) => void;
}
export const AppContext = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppContext);

export function Editor({ value, onChange, language = "text", readOnly = false }: { value: string; onChange?: (v: string) => void; language?: "json" | "xml" | "js" | "python" | "text"; readOnly?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const dark = useApp().boot.settings.theme === "dark";
  const conf = useRef({ lang: new Compartment(), theme: new Compartment(), ro: new Compartment() });
  const langExt = () => (language === "json" ? json() : language === "xml" ? xml() : language === "js" ? javascript() : language === "python" ? python() : []);
  useEffect(() => {
    view.current = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [basicSetup, EditorView.lineWrapping, conf.current.lang.of(langExt()), conf.current.theme.of(dark ? oneDark : []), conf.current.ro.of(EditorState.readOnly.of(readOnly)),
          EditorView.updateListener.of((u) => { if (u.docChanged) change.current?.(u.state.doc.toString()); })],
      }),
    });
    return () => view.current?.destroy();
  }, []);
  useEffect(() => {
    const v = view.current!;
    if (v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => {
    view.current!.dispatch({ effects: [conf.current.lang.reconfigure(langExt()), conf.current.theme.reconfigure(dark ? oneDark : []), conf.current.ro.reconfigure(EditorState.readOnly.of(readOnly))] });
  }, [language, dark, readOnly]);
  return <div className="editor" ref={host} />;
}

export function Modal({ dialog, close }: { dialog: Dialog; close: () => void }) {
  const [value, setValue] = useState(dialog.initial ?? dialog.options?.[0]?.value ?? "");
  const done = (v: string | null) => { dialog.resolve(v); close(); };
  const asks = dialog.initial !== undefined || !!dialog.options;
  return (
    <div className="overlay" onKeyDown={(e) => e.key === "Escape" && done(null)}>
      <form className="modal" role="dialog" aria-label={dialog.title} onSubmit={(e) => { e.preventDefault(); done(asks ? value : "yes"); }}>
        <h3>{dialog.title}</h3>
        {dialog.message && <p className="muted">{dialog.message}</p>}
        {dialog.options ? <select autoFocus value={value} onChange={(e) => setValue(e.target.value)}>{dialog.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          : dialog.initial !== undefined && <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />}
        <div className="row end">
          <button type="button" onClick={() => done(null)}>Cancel</button>
          <button className={dialog.danger ? "danger" : "primary"} autoFocus={!asks}>{dialog.confirm ?? "Save"}</button>
        </div>
      </form>
    </div>
  );
}

export function KVTable({ rows, onChange, files, keyLabel = "Key" }: { rows: KV[]; onChange: (r: KV[]) => void; files?: boolean; keyLabel?: string }) {
  const { run } = useApp();
  const set = (i: number, patch: Partial<KV>) => onChange(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  return (
    <div className="kv">
      {rows.map((r, i) => (
        <div className="row" key={i}>
          <input type="checkbox" aria-label="Enabled" checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} />
          <input placeholder={keyLabel} value={r.key} onChange={(e) => set(i, { key: e.target.value })} />
          {files && <select value={r.type ?? "text"} onChange={(e) => set(i, { type: e.target.value as KV["type"], value: "" })}><option value="text">Text</option><option value="file">File</option></select>}
          {r.type === "file" && files
            ? <button className="grow left" onClick={async () => { const f = await run(bridge.call<string | null>("file.pickUpload")); if (f) set(i, { value: f }); }}><FileUp size={14} />{r.value || "Choose file…"}</button>
            : <input className="grow" placeholder="Value" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />}
          <button className="icon" title="Remove row" onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={14} /></button>
        </div>
      ))}
      <button className="ghost" onClick={() => onChange([...rows, { key: "", value: "", enabled: true }])}><Plus size={14} />Add row</button>
    </div>
  );
}

/** Renders only the visible rows of a fixed-height list. */
export function VirtualList<T>({ items, height, render }: { items: T[]; height: number; render: (item: T, i: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [size, setSize] = useState(500);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setSize(e.contentRect.height));
    o.observe(ref.current!);
    return () => o.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(Math.min(scroll, items.length * height) / height) - 5);
  const slice = items.slice(first, first + Math.ceil(size / height) + 10);
  return (
    <div className="vlist" ref={ref} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}>
      <div style={{ height: items.length * height, position: "relative" }}>
        {slice.map((item, i) => <div key={first + i} style={{ position: "absolute", top: (first + i) * height, height, left: 0, right: 0 }}>{render(item, first + i)}</div>)}
      </div>
    </div>
  );
}

export function Tabs({ items, value, onChange }: { items: string[]; value: string; onChange: (v: string) => void }) {
  return <div className="subtabs" role="tablist">{items.map((t) => <button key={t} role="tab" aria-selected={t === value} className={t === value ? "on" : ""} onClick={() => onChange(t)}>{t}</button>)}</div>;
}
export const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
export const statusClass = (s: number) => (s >= 200 && s < 300 ? "ok" : s >= 300 && s < 400 ? "warn" : "bad");
