export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = (typeof METHODS)[number];
export const SECRET_MASK = "__ZULIX_SECRET__";

export interface KV { key: string; value: string; enabled: boolean; type?: "text" | "file" }
export interface Auth {
  type: "none" | "bearer" | "basic" | "apikey";
  token: string; username: string; password: string;
  keyName: string; keyValue: string; keyIn: "header" | "query";
}
export type BodyType = "none" | "json" | "text" | "urlencoded" | "multipart";
export interface RequestData {
  method: Method; url: string; params: KV[]; headers: KV[]; auth: Auth;
  bodyType: BodyType; body: string; form: KV[]; timeoutMs: number;
}
export interface SavedRequest { id: number; collectionId: number; folderId: number | null; name: string; description: string; data: RequestData; sort: number }
export interface Workspace { id: number; name: string }
export interface Collection { id: number; workspaceId: number; name: string; description: string; sort: number }
export interface Folder { id: number; collectionId: number; name: string; sort: number }
export interface EnvVar { name: string; value: string; secret: boolean }
export interface Environment { id: number; workspaceId: number; name: string; variables: EnvVar[] }
export interface HistoryItem { id: number; method: Method; url: string; ts: number; status: number; duration: number; error: string; data: RequestData }
export interface MockEndpoint { id: number; method: Method; path: string; status: number; headers: KV[]; body: string; delayMs: number; enabled: boolean }
export interface MockState { running: boolean; port: number; host: string }
export interface HttpResult {
  status: number; statusText: string; headers: [string, string][]; body: string; binary: boolean;
  size: number; timeMs: number; contentType: string; finalUrl: string;
}
export interface Settings {
  theme: "dark" | "light"; accent: string; fontSize: number; fontFamily: string; timeoutMs: number;
  historyDays: number; defaultEnvId: number; activeEnvId: number; workspaceId: number; reopenLastView: boolean;
  rememberWindow: boolean; lastView: string; sidebarCollapsed: boolean; split: number; onboarded: boolean;
  allowPrivateNetwork: boolean; mockPort: number; mockHost: string;
}
export const DEFAULT_SETTINGS: Settings = {
  theme: "dark", accent: "#2f81f7", fontSize: 13, fontFamily: "Cascadia Code, Consolas, monospace", timeoutMs: 30000,
  historyDays: 30, defaultEnvId: 0, activeEnvId: 0, workspaceId: 0, reopenLastView: true,
  rememberWindow: true, lastView: "overview", sidebarCollapsed: false, split: 50, onboarded: false,
  allowPrivateNetwork: false, mockPort: 4010, mockHost: "127.0.0.1",
};
export const emptyAuth = (): Auth => ({ type: "none", token: "", username: "", password: "", keyName: "X-API-Key", keyValue: "", keyIn: "header" });
export const emptyRequest = (): RequestData => ({ method: "GET", url: "", params: [], headers: [], auth: emptyAuth(), bodyType: "none", body: "", form: [], timeoutMs: 0 });
export interface Bootstrap {
  settings: Settings; workspaces: Workspace[]; collections: Collection[]; folders: Folder[]; requests: SavedRequest[];
  environments: Environment[]; mocks: MockEndpoint[]; mock: MockState; version: string; dbPath: string; encryption: boolean; historyCount: number;
}
