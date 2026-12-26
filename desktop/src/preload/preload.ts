import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("zulix", {
  async call(channel: string, arg?: unknown) {
    const r = await ipcRenderer.invoke("zulix", channel, arg);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
  ready: () => ipcRenderer.send("app-ready"),
  on(channel: "splash" | "mock-log", listener: (payload: unknown) => void) {
    if (channel !== "splash" && channel !== "mock-log") return () => {};
    const fn = (_e: unknown, payload: unknown) => listener(payload);
    ipcRenderer.on(channel, fn);
    return () => { ipcRenderer.removeListener(channel, fn); };
  },
});
