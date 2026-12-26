import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, FolderOpen, Minimize2, Wand2, ChevronRight, ChevronDown } from "lucide-react";
import { diffJson, formatJson, formatXml, minifyJson, validateJson, validateXml } from "../shared/tools";
import { bridge, useApp, Editor, Tabs, VirtualList } from "./core";

export function Studio() {
  const [mode, setMode] = useState("JSON");
  const app = useApp();
  const [docs, setDocs] = useState({ JSON: '{\n  "name": "ZULIX FLOW",\n  "offline": true,\n  "modules": ["API Tester", "JSON Studio"]\n}', XML: "<workspace><name>ZULIX FLOW</name></workspace>" });
  return (
    <div className="view column">
      <header><h2>JSON Studio</h2><Tabs items={["JSON", "Tree", "XML", "Compare"]} value={mode} onChange={setMode} /></header>
      {mode === "Compare" ? <Compare value={app.compare} onChange={app.setCompare} />
        : mode === "Tree" ? <Tree text={docs.JSON} />
        : <Document key={mode} kind={mode as "JSON" | "XML"} value={docs[mode as "JSON" | "XML"]} onChange={(v) => setDocs((d) => ({ ...d, [mode]: v }))} />}
    </div>
  );
}

function Document({ kind, value, onChange }: { kind: "JSON" | "XML"; value: string; onChange: (v: string) => void }) {
  const app = useApp();
  const later = useDeferredValue(value);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setError(later.trim() ? (kind === "JSON" ? validateJson : validateXml)(later) : null), 250); return () => clearTimeout(t); }, [later, kind]);
  const apply = (fn: (s: string) => string) => { try { onChange(fn(value)); } catch (e: any) { app.toast(e.message, true); } };
  const ext = kind.toLowerCase();
  return (
    <>
      <div className="row">
        <button className="primary" onClick={() => apply(kind === "JSON" ? formatJson : formatXml)}><Wand2 size={14} />Format</button>
        {kind === "JSON" && <button onClick={() => apply(minifyJson)}><Minimize2 size={14} />Minify</button>}
        <button onClick={() => { const e = (kind === "JSON" ? validateJson : validateXml)(value); app.toast(e ?? `Valid ${kind}`, !!e); }}><Check size={14} />Validate</button>
        <span className="grow" />
        <button onClick={async () => { const t = await app.run(bridge.call<string | null>("file.openText", [ext])); if (t !== null && t !== undefined) onChange(t); }}><FolderOpen size={14} />Open</button>
        <button onClick={() => app.run(bridge.call("clipboard.write", value), "Copied")}><Copy size={14} />Copy</button>
        <button onClick={() => app.run(bridge.call("file.saveText", { name: `document.${ext}`, text: value }))}><Download size={14} />Export</button>
      </div>
      <div className="box grow"><Editor language={ext as "json" | "xml"} value={value} onChange={onChange} /></div>
      <div className={"validity " + (error ? "bad" : "ok")} role="status">{error ?? (value.trim() ? `Valid ${kind}` : "Empty document")} · {value.length.toLocaleString()} characters</div>
    </>
  );
}

interface Node { path: string; key: string; value: unknown; depth: number; open: boolean }
function Tree({ text }: { text: string }) {
  const parsed = useMemo(() => { try { return { value: JSON.parse(text) as unknown }; } catch { return null; } }, [text]);
  const [open, setOpen] = useState<Set<string>>(new Set(["$"]));
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const t = setTimeout(() => setQuery(search.toLowerCase()), 200); return () => clearTimeout(t); }, [search]);
  const nodes = useMemo(() => {
    const out: Node[] = [];
    if (!parsed) return out;
    const walk = (value: unknown, key: string, path: string, depth: number) => {
      const isOpen = open.has(path);
      const container = value !== null && typeof value === "object";
      if (!query || key.toLowerCase().includes(query)) out.push({ path, key: query ? path : key, value, depth: query ? 0 : depth, open: isOpen });
      if (container && (isOpen || query) && out.length < 100000) for (const [k, v] of Object.entries(value as object)) walk(v, k, `${path}.${k}`, depth + 1);
    };
    walk(parsed.value, "$", "$", 0);
    return out;
  }, [parsed, open, query]);
  const toggle = (p: string) => setOpen((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  function expandAll() {
    const all = new Set<string>();
    const walk = (v: unknown, p: string) => { if (v && typeof v === "object" && all.size < 20000) { all.add(p); Object.entries(v).forEach(([k, x]) => walk(x, `${p}.${k}`)); } };
    walk(parsed?.value, "$");
    setOpen(all);
  }
  if (!parsed) return <div className="empty">The JSON tab does not contain valid JSON.</div>;
  return (
    <>
      <div className="row"><input placeholder="Search keys…" value={search} onChange={(e) => setSearch(e.target.value)} /><button onClick={expandAll}>Expand all</button><button onClick={() => setOpen(new Set(["$"]))}>Collapse</button><span className="muted">{nodes.length.toLocaleString()} rows</span></div>
      <VirtualList items={nodes} height={24} render={(n) => {
        const container = n.value !== null && typeof n.value === "object";
        return (
          <div className="treerow mono" style={{ paddingLeft: n.depth * 18 + 6 }} onClick={() => container && toggle(n.path)}>
            {container ? (n.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : <i />}
            <span className="key">{n.key}</span>
            <span className={"val " + (n.value === null ? "null" : typeof n.value)}>{container ? (Array.isArray(n.value) ? `[ ${n.value.length} ]` : `{ ${Object.keys(n.value as object).length} }`) : JSON.stringify(n.value)}</span>
          </div>
        );
      }} />
    </>
  );
}

function Compare({ value, onChange }: { value: { a: string; b: string }; onChange: (v: { a: string; b: string }) => void }) {
  const [all, setAll] = useState(false);
  const result = useMemo(() => {
    if (!value.a.trim() || !value.b.trim()) return { message: "Paste JSON on both sides, or send responses here with the A and B buttons in the API Tester." };
    try { return { changes: diffJson(JSON.parse(value.a), JSON.parse(value.b)) }; }
    catch { return { message: "Both sides must be valid JSON." }; }
  }, [value.a, value.b]);
  const changes = result.changes ?? [];
  const count = (k: string) => changes.filter((c) => c.kind === k).length;
  const shown = changes.filter((c) => all || c.kind !== "unchanged");
  return (
    <>
      <div className="columns two">
        <div className="box"><Editor language="json" value={value.a} onChange={(a) => onChange({ ...value, a })} /></div>
        <div className="box"><Editor language="json" value={value.b} onChange={(b) => onChange({ ...value, b })} /></div>
      </div>
      <div className="row"><span className="badge ok">{count("added")} added</span><span className="badge bad">{count("removed")} removed</span><span className="badge warn">{count("changed")} changed</span><span className="badge warn">{count("type")} structural</span><span className="badge">{count("unchanged")} unchanged</span><span className="grow" /><label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show unchanged</label></div>
      {shown.length ? <VirtualList items={shown} height={28} render={(c) => (
        <div className={"diff " + c.kind} title={`${c.left ?? ""} → ${c.right ?? ""}`}><b>{c.kind === "type" ? "structure" : c.kind}</b><span className="mono ellipsis">{c.path}</span><span className="mono ellipsis">{c.left ?? "—"}</span><span className="mono ellipsis">{c.right ?? "—"}</span></div>
      )} /> : <div className="empty">{result.message ?? "The documents are identical."}</div>}
    </>
  );
}
