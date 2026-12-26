import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { diffLines } from "diff";
import { generate, LANGUAGES, type Language } from "../shared/codegen";
import { base64Decode, base64Encode, convertColor, convertTime, inspectJwt } from "../shared/tools";
import { bridge, useApp, Editor, Tabs } from "./core";

export function CodeGen() {
  const app = useApp();
  const [lang, setLang] = useState<Language>("cURL");
  const [vars, setVars] = useState<Record<string, string>>({});
  const tab = app.tabs.find((t) => t.key === app.active) ?? app.tabs[0];
  useEffect(() => { bridge.call("codegen.vars").then(setVars); }, [app.boot]);
  const code = tab?.data.url ? generate(lang, tab.data, vars) : "";
  return (
    <div className="view column">
      <header><h2>Code Generator</h2><span className="muted">From request: {tab?.name ?? "none"}</span><span className="grow" /><button disabled={!code} onClick={() => app.run(bridge.call("clipboard.write", code), "Copied")}><Copy size={14} />Copy</button></header>
      <Tabs items={[...LANGUAGES]} value={lang} onChange={(v) => setLang(v as Language)} />
      {code ? <div className="box grow"><Editor readOnly language={lang === "Python Requests" ? "python" : "js"} value={code} /></div> : <div className="empty">Enter a URL in the API Tester, then come back here.</div>}
      <p className="muted">Literal credentials are replaced with placeholders and secret variables stay as {"{{NAME}}"}. Fill them in before running.</p>
    </div>
  );
}

const TOOLS = ["UUID", "Base64", "URL", "JWT", "Timestamp", "Hash", "Regex", "Color", "Text compare"];

export function DevTools() {
  const [tool, setTool] = useState("UUID");
  return (
    <div className="view column">
      <header><h2>Developer Tools</h2></header>
      <Tabs items={TOOLS} value={tool} onChange={setTool} />
      <Tool key={tool} tool={tool} />
    </div>
  );
}

// Runs the pattern in a worker so catastrophic backtracking cannot freeze the window.
function testRegex(pattern: string, flags: string, text: string) {
  const source = `onmessage=(e)=>{try{const{p,f,t}=e.data;const re=new RegExp(p,f.includes("g")?f:f+"g");const out=[];for(const m of t.matchAll(re)){out.push("#"+(out.length+1)+" at "+m.index+": "+JSON.stringify(m[0])+(m.length>1?"  groups: "+JSON.stringify(m.slice(1)):""));if(out.length>=500||!f.includes("g"))break}postMessage(out.length?out.join("\\n"):"No matches")}catch(x){postMessage("Error: "+x.message)}}`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const worker = new Worker(url);
  return new Promise<string>((resolve) => {
    const timer = setTimeout(() => done("Error: pattern took longer than 2 seconds and was stopped"), 2000);
    const done = (v: string) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); resolve(v); };
    worker.onmessage = (e) => done(e.data);
    worker.postMessage({ p: pattern, f: flags, t: text });
  });
}

function Tool({ tool }: { tool: string }) {
  const app = useApp();
  const [input, setInput] = useState("");
  const [second, setSecond] = useState("");
  const [option, setOption] = useState({ UUID: "5", Hash: "sha256", Regex: "g" }[tool] ?? "");
  const [output, setOutput] = useState("");
  const [swatch, setSwatch] = useState("");
  const attempt = async (fn: () => string | Promise<string>) => { try { setOutput(await fn()); } catch (e: any) { setOutput(`Error: ${tool === "Base64" || tool === "URL" ? "Input is not valid encoded text. " : ""}${e.message}`); } };
  const button = (label: string, fn: () => string | Promise<string>, primary = true) => <button className={primary ? "primary" : ""} onClick={() => attempt(fn)}>{label}</button>;
  const box = (value: string, set: (v: string) => void, label: string) => <textarea className="mono" aria-label={label} placeholder={label} value={value} spellCheck={false} onChange={(e) => set(e.target.value)} />;
  const placeholder: Record<string, string> = { Timestamp: "1700000000 or 2024-01-01T00:00:00Z", Color: "#2f81f7, rgb(47,129,247) or hsl(215,93%,58%)", JWT: "Paste a JWT", Regex: "Test text", "Text compare": "Original text" };
  const parts = tool === "Text compare" ? diffLines(input, second) : [];
  return (
    <div className="tool">
      {tool === "Regex" && <div className="row"><input className="grow mono" placeholder="Pattern" value={second} onChange={(e) => setSecond(e.target.value)} /><input className="mono" style={{ width: 90 }} aria-label="Flags" value={option} onChange={(e) => setOption(e.target.value)} /></div>}
      {tool !== "UUID" && (tool === "Text compare" ? <div className="columns two">{box(input, setInput, "Original text")}{box(second, setSecond, "Changed text")}</div> : box(input, setInput, placeholder[tool] ?? "Input"))}
      <div className="row">
        {tool === "UUID" && <><label className="check">Count<input type="number" min={1} max={500} value={option} onChange={(e) => setOption(e.target.value)} /></label>{button("Generate", () => Array.from({ length: Math.min(500, Math.max(1, Number(option) || 1)) }, () => crypto.randomUUID()).join("\n"))}</>}
        {tool === "Base64" && <>{button("Encode", () => base64Encode(input))}{button("Decode", () => base64Decode(input), false)}</>}
        {tool === "URL" && <>{button("Encode", () => encodeURIComponent(input))}{button("Decode", () => decodeURIComponent(input), false)}</>}
        {tool === "JWT" && button("Inspect", () => { const j = inspectJwt(input); return `${j.summary}\n\nHeader:\n${JSON.stringify(j.header, null, 2)}\n\nPayload:\n${JSON.stringify(j.payload, null, 2)}`; })}
        {tool === "Timestamp" && <>{button("Convert", () => convertTime(input))}{button("Use now", () => convertTime(String(Date.now())), false)}</>}
        {tool === "Hash" && <><select aria-label="Algorithm" value={option} onChange={(e) => setOption(e.target.value)}>{["md5", "sha1", "sha256", "sha384", "sha512"].map((a) => <option key={a} value={a}>{a.toUpperCase()}</option>)}</select>{button("Hash", () => bridge.call("hash", { algorithm: option, text: input }))}</>}
        {tool === "Regex" && button("Test", () => testRegex(second, option, input))}
        {tool === "Color" && button("Convert", () => { const c = convertColor(input); setSwatch(c.hex); return c.text; })}
        <span className="grow" />
        {tool !== "Text compare" && <button disabled={!output} onClick={() => app.run(bridge.call("clipboard.write", output), "Copied")}><Copy size={14} />Copy</button>}
      </div>
      {tool === "Color" && swatch && <div className="swatch" style={{ background: swatch }} />}
      {tool === "Text compare" ? <pre className="output">{input === second ? "Texts are identical" : parts.map((p, i) => <span key={i} className={p.added ? "add" : p.removed ? "del" : ""}>{p.value.replace(/\n$/, "").split("\n").map((l) => (p.added ? "+ " : p.removed ? "- " : "  ") + l).join("\n") + "\n"}</span>)}</pre> : <pre className="output">{output}</pre>}
    </div>
  );
}
