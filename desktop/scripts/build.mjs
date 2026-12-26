import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
const common = { bundle: true, minify: true, logLevel: "warning", legalComments: "eof" };
await Promise.all([
  esbuild.build({ ...common, entryPoints: { main: "src/main/main.ts", preload: "src/preload/preload.ts" }, outdir: "dist", platform: "node", target: "node22", external: ["electron"] }),
  esbuild.build({ ...common, entryPoints: { app: "src/renderer/app.tsx", splash: "src/renderer/splash.ts" }, outdir: "dist", platform: "browser", target: "chrome130", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } }),
]);
for (const f of ["src/renderer/index.html", "src/renderer/splash.html", "src/renderer/styles.css", "assets/icon.png", "LICENSE.txt"]) cpSync(f, `dist/${f.split("/").pop()}`);
console.log("Built dist/");
