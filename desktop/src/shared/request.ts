import type { KV, RequestData } from "./types";

const VAR = /\{\{\s*([\w.-]+)\s*\}\}/g;
const SENSITIVE = /^(authorization|proxy-authorization|cookie|x-api-key|api-key|x-auth-token)$/i;
const SENSITIVE_PARAM = /^(api_?key|key|token|access_token|secret|client_secret|password|sig|signature)$/i;
const onlyVar = (v: string) => /^\s*(\{\{\s*[\w.-]+\s*\}\}\s*)*$/.test(v);

export function resolveText(text: string, vars: Record<string, string>, missing: Set<string>, depth = 0): string {
  return text.replace(VAR, (all, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name) && depth < 5) return resolveText(vars[name], vars, missing, depth + 1);
    missing.add(name);
    return all;
  });
}

export function resolveRequest(req: RequestData, vars: Record<string, string>) {
  const missing = new Set<string>();
  const r = (s: string) => resolveText(s, vars, missing);
  const kv = (list: KV[]) => list.map((p) => ({ ...p, key: r(p.key), value: p.type === "file" ? p.value : r(p.value) }));
  const a = req.auth;
  const request: RequestData = {
    ...req, url: r(req.url), params: kv(req.params), headers: kv(req.headers), body: r(req.body), form: kv(req.form),
    auth: { ...a, token: r(a.token), username: r(a.username), password: r(a.password), keyName: r(a.keyName), keyValue: r(a.keyValue) },
  };
  return { request, missing: [...missing] };
}

export function redactUrl(url: string) {
  return url
    .replace(/^(\w+:\/\/)[^/@?#]+@/, "$1")
    .replace(/([?&])([^=&#]+)=([^&#]*)/g, (all, sep, key, value) => (SENSITIVE_PARAM.test(key) && !onlyVar(value) ? `${sep}${key}=REDACTED` : all));
}

/** Removes literal credentials but keeps {{variable}} references. Used for history and exports. */
export function stripSecrets(req: RequestData): RequestData {
  const keep = (v: string) => (onlyVar(v) ? v : "");
  const scrub = (list: KV[], re: RegExp) => list.map((p) => (re.test(p.key) ? { ...p, value: keep(p.value) } : p));
  return {
    ...req, url: redactUrl(req.url), headers: scrub(req.headers, SENSITIVE), params: scrub(req.params, SENSITIVE_PARAM),
    auth: { ...req.auth, token: keep(req.auth.token), password: keep(req.auth.password), keyValue: keep(req.auth.keyValue) },
  };
}
