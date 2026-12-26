import type { RequestData } from "./types";
import { resolveText, stripSecrets } from "./request";

export const LANGUAGES = ["JavaScript Fetch", "Node.js", "Python Requests", "cURL", "PHP cURL", "Go"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Literal credentials become placeholders; secret variables stay as {{NAME}}. */
export function prepare(input: RequestData, publicVars: Record<string, string>) {
  const safe = stripSecrets(input);
  const r = (s: string) => resolveText(s, publicVars, new Set());
  const a = safe.auth;
  const headers: [string, string][] = safe.headers.filter((h) => h.enabled && h.key).map((h) => [r(h.key), r(h.value) || "<REDACTED>"]);
  let url = r(safe.url);
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !url.startsWith("{{")) url = "http://" + url;
  const query = safe.params.filter((p) => p.enabled && p.key).map((p) => [r(p.key), r(p.value) || "<REDACTED>"]);
  if (a.type === "bearer") headers.push(["Authorization", `Bearer ${r(a.token) || "<TOKEN>"}`]);
  if (a.type === "basic") headers.push(["Authorization", "Basic <BASE64_USERNAME_PASSWORD>"]);
  if (a.type === "apikey") (a.keyIn === "header" ? headers : query).push([r(a.keyName), r(a.keyValue) || "<API_KEY>"]);
  if (query.length) {
    const enc = (s: string) => (/^(<.*>|\{\{.*\}\})$/.test(s) ? s : encodeURIComponent(s));
    url += (url.includes("?") ? "&" : "?") + query.map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  }
  const hasBody = !["GET", "HEAD"].includes(safe.method) && safe.bodyType !== "none";
  const form = safe.form.filter((f) => f.enabled && f.key).map((f) => ({ key: r(f.key), value: f.type === "file" ? f.value : r(f.value), file: f.type === "file" }));
  let body: string | null = null;
  const setType = (t: string) => { if (!headers.some(([k]) => k.toLowerCase() === "content-type")) headers.push(["Content-Type", t]); };
  if (hasBody && safe.bodyType === "json") { body = r(safe.body); setType("application/json"); }
  if (hasBody && safe.bodyType === "text") { body = r(safe.body); setType("text/plain"); }
  if (hasBody && safe.bodyType === "urlencoded") { body = new URLSearchParams(form.map((f) => [f.key, f.value])).toString(); setType("application/x-www-form-urlencoded"); }
  const multipart = hasBody && safe.bodyType === "multipart" ? form : null;
  return { method: safe.method, url, headers, body, multipart };
}

const js = (s: string) => JSON.stringify(s);
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const php = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export function generate(lang: Language, input: RequestData, publicVars: Record<string, string> = {}): string {
  const { method, url, headers, body, multipart } = prepare(input, publicVars);
  const obj = headers.map(([k, v]) => `    ${js(k)}: ${js(v)},`).join("\n");

  if (lang === "cURL") {
    const parts = [method === "HEAD" ? `curl --head ${sh(url)}` : `curl -X ${method} ${sh(url)}`];
    headers.forEach(([k, v]) => parts.push(`-H ${sh(`${k}: ${v}`)}`));
    if (body !== null) parts.push(`--data-raw ${sh(body)}`);
    multipart?.forEach((f) => parts.push(f.file ? `-F ${sh(`${f.key}=@${f.value}`)}` : `--form-string ${sh(`${f.key}=${f.value}`)}`));
    return parts.join(" \\\n  ");
  }
  if (lang === "JavaScript Fetch" || lang === "Node.js") {
    const node = lang === "Node.js";
    let pre = "";
    if (multipart) {
      if (node && multipart.some((f) => f.file)) pre += 'import { openAsBlob } from "node:fs";\n\n';
      pre += "const form = new FormData();\n" + multipart.map((f) =>
        f.file ? (node ? `form.append(${js(f.key)}, await openAsBlob(${js(f.value)}), ${js(f.value.split(/[\\/]/).pop() ?? "file")});` : `form.append(${js(f.key)}, fileInput.files[0]);`)
          : `form.append(${js(f.key)}, ${js(f.value)});`).join("\n") + "\n\n";
    }
    const opts = [`  method: ${js(method)},`, headers.length ? `  headers: {\n${obj}\n  },` : "", body !== null ? `  body: ${js(body)},` : multipart ? "  body: form," : ""].filter(Boolean).join("\n");
    const call = `const response = await fetch(${js(url)}, {\n${opts}\n});\n`;
    return pre + call + (node ? "\nif (!response.ok) console.error(`HTTP ${response.status}`);\n" : "") + "console.log(response.status, await response.text());";
  }
  if (lang === "Python Requests") {
    const args = [js(method), js(url)];
    let out = "import requests\n\n";
    if (headers.length) { out += `headers = {\n${obj}\n}\n`; args.push("headers=headers"); }
    if (body !== null) { out += `payload = ${js(body)}\n`; args.push('data=payload.encode("utf-8")'); }
    if (multipart) {
      out += "files = [\n" + multipart.map((f) => f.file ? `    (${js(f.key)}, open(${js(f.value)}, "rb")),` : `    (${js(f.key)}, (None, ${js(f.value)})),`).join("\n") + "\n]\n";
      args.push("files=files");
    }
    return out + `\nresponse = requests.request(${args.join(", ")}, timeout=30)\nprint(response.status_code)\nprint(response.text)`;
  }
  if (lang === "PHP cURL") {
    const opts = [`    CURLOPT_URL => ${php(url)},`, "    CURLOPT_RETURNTRANSFER => true,", `    CURLOPT_CUSTOMREQUEST => ${php(method)},`];
    if (method === "HEAD") opts.push("    CURLOPT_NOBODY => true,");
    if (headers.length) opts.push("    CURLOPT_HTTPHEADER => [\n" + headers.map(([k, v]) => `        ${php(`${k}: ${v}`)},`).join("\n") + "\n    ],");
    if (body !== null) opts.push(`    CURLOPT_POSTFIELDS => ${php(body)},`);
    if (multipart) opts.push("    CURLOPT_POSTFIELDS => [\n" + multipart.map((f) => `        ${php(f.key)} => ${f.file ? `new CURLFile(${php(f.value)})` : php(f.value)},`).join("\n") + "\n    ],");
    return `<?php\n$ch = curl_init();\ncurl_setopt_array($ch, [\n${opts.join("\n")}\n]);\n$response = curl_exec($ch);\nif ($response === false) {\n    echo curl_error($ch);\n} else {\n    echo curl_getinfo($ch, CURLINFO_HTTP_CODE), PHP_EOL, $response;\n}`;
  }
  const imports = new Set(["fmt", "io", "net/http"]);
  let setup = "";
  let reader = "nil";
  if (body !== null) { imports.add("strings"); setup = `\tbody := strings.NewReader(${js(body)})\n`; reader = "body"; }
  if (multipart) {
    ["bytes", "mime/multipart"].forEach((i) => imports.add(i));
    setup = "\tbody := &bytes.Buffer{}\n\tform := multipart.NewWriter(body)\n" + multipart.map((f, i) => {
      if (!f.file) return `\tform.WriteField(${js(f.key)}, ${js(f.value)})\n`;
      imports.add("os"); imports.add("path/filepath");
      return `\tfile${i}, err := os.Open(${js(f.value)})\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tdefer file${i}.Close()\n\tpart${i}, _ := form.CreateFormFile(${js(f.key)}, filepath.Base(file${i}.Name()))\n\tio.Copy(part${i}, file${i})\n`;
    }).join("") + "\tform.Close()\n";
    reader = "body";
  }
  const hdr = headers.map(([k, v]) => `\treq.Header.Set(${js(k)}, ${js(v)})\n`).join("") + (multipart ? '\treq.Header.Set("Content-Type", form.FormDataContentType())\n' : "");
  return `package main\n\nimport (\n${[...imports].sort().map((i) => `\t"${i}"`).join("\n")}\n)\n\nfunc main() {\n${setup}\treq, err := http.NewRequest(${js(method)}, ${js(url)}, ${reader})\n\tif err != nil {\n\t\tpanic(err)\n\t}\n${hdr}\tres, err := http.DefaultClient.Do(req)\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tdefer res.Body.Close()\n\tdata, _ := io.ReadAll(res.Body)\n\tfmt.Println(res.Status)\n\tfmt.Println(string(data))\n}`;
}
