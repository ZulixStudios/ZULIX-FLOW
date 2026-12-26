import { applyEdits, createScanner, format, parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import { XMLValidator } from "fast-xml-parser";
import xmlFormat from "xml-formatter";

export function position(text: string, offset: number) {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

export function validateJson(text: string): string | null {
  const errors: ParseError[] = [];
  parse(text, errors, { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false });
  if (!errors.length) return null;
  const { line, column } = position(text, errors[0].offset);
  return `${printParseErrorCode(errors[0].error).replace(/([a-z])([A-Z])/g, "$1 $2")} at line ${line}, column ${column}`;
}

// Text-based edits keep large integers and number formatting exactly as written.
export function formatJson(text: string): string {
  const error = validateJson(text);
  if (error) throw new Error(error);
  const min = minifyJson(text);
  return applyEdits(min, format(min, undefined, { insertSpaces: true, tabSize: 2, eol: "\n" }));
}

export function minifyJson(text: string): string {
  const error = validateJson(text);
  if (error) throw new Error(error);
  const scanner = createScanner(text, true);
  let out = "";
  // SyntaxKind 17 is EOF
  while ((scanner.scan() as number) !== 17) out += text.slice(scanner.getTokenOffset(), scanner.getTokenOffset() + scanner.getTokenLength());
  return out;
}

export function validateXml(text: string): string | null {
  if (/<!DOCTYPE/i.test(text) && /<!ENTITY/i.test(text)) return "Entity declarations are not supported";
  const result = XMLValidator.validate(text);
  return result === true ? null : `${result.err.msg} at line ${result.err.line}, column ${result.err.col ?? 1}`;
}
export function formatXml(text: string): string {
  const error = validateXml(text);
  if (error) throw new Error(error);
  return xmlFormat(text, { indentation: "  ", collapseContent: true, lineSeparator: "\n" });
}

export interface Change { path: string; kind: "added" | "removed" | "changed" | "unchanged" | "type"; left?: string; right?: string }
const kindOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const show = (v: unknown) => { const s = JSON.stringify(v) ?? ""; return s.length > 200 ? s.slice(0, 200) + "…" : s; };

export function diffJson(a: unknown, b: unknown, path = "$", out: Change[] = []): Change[] {
  const ka = kindOf(a), kb = kindOf(b);
  if (ka !== kb) out.push({ path, kind: "type", left: `${ka}: ${show(a)}`, right: `${kb}: ${show(b)}` });
  else if (ka === "object" || ka === "array") {
    const oa = a as Record<string, unknown>, ob = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(oa), ...Object.keys(ob)]);
    if (!keys.size) out.push({ path, kind: "unchanged", left: show(a), right: show(b) });
    for (const k of keys) {
      const p = ka === "array" ? `${path}[${k}]` : `${path}.${k}`;
      if (!Object.prototype.hasOwnProperty.call(oa, k)) out.push({ path: p, kind: "added", right: show(ob[k]) });
      else if (!Object.prototype.hasOwnProperty.call(ob, k)) out.push({ path: p, kind: "removed", left: show(oa[k]) });
      else diffJson(oa[k], ob[k], p, out);
    }
  } else out.push({ path, kind: a === b ? "unchanged" : "changed", left: show(a), right: show(b) });
  return out;
}

export const base64Encode = (s: string) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(""));
export function base64Decode(s: string) {
  const clean = s.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function inspectJwt(token: string, now = Date.now()) {
  const parts = token.trim().replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) throw new Error("A signed JWT has three dot-separated parts");
  const header = JSON.parse(base64Decode(parts[0]));
  const payload = JSON.parse(base64Decode(parts[1]));
  const date = (n: unknown) => (typeof n === "number" ? new Date(n * 1000).toISOString() : "not set");
  const expired = typeof payload.exp === "number" && payload.exp * 1000 < now;
  return { header, payload, summary: `Issued: ${date(payload.iat)}\nExpires: ${date(payload.exp)}${expired ? " (EXPIRED)" : ""}\nSignature: NOT verified` };
}

export function convertTime(input: string) {
  const s = input.trim();
  const d = /^-?\d+(\.\d+)?$/.test(s) ? new Date(Math.abs(Number(s)) >= 1e11 ? Number(s) : Number(s) * 1000) : new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error("Enter a Unix timestamp (seconds or ms) or a date string");
  return `Seconds: ${Math.floor(d.getTime() / 1000)}\nMilliseconds: ${d.getTime()}\nISO 8601: ${d.toISOString()}\nUTC: ${d.toUTCString()}\nLocal: ${d.toString()}`;
}

export function convertColor(input: string) {
  const s = input.trim().toLowerCase();
  let rgb: number[];
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/))) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else if ((m = s.match(/^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/))) rgb = m.slice(1).map(Number);
  else if ((m = s.match(/^hsl\(\s*([\d.]+)[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*\)$/))) {
    const h = Number(m[1]) % 360, sat = Number(m[2]) / 100, l = Number(m[3]) / 100;
    const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    rgb = [f(0), f(8), f(4)];
  } else throw new Error("Use #RRGGBB, rgb(r, g, b) or hsl(h, s%, l%)");
  if (rgb.some((v) => v > 255)) throw new Error("RGB values must be 0–255");
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round((h * 60 + 360) % 360);
  const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  return { hex, text: `HEX: ${hex}\nRGB: rgb(${rgb.join(", ")})\nHSL: hsl(${h}, ${Math.round(sat * 100)}%, ${Math.round(l * 100)}%)` };
}
