import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
await esbuild.build({ entryPoints: ["tests/core.test.ts"], outfile: ".test/core.test.cjs", bundle: true, mainFields: ["module", "main"], platform: "node", target: "node22", logLevel: "warning" });
process.exit(spawnSync(process.execPath, ["--test", "--test-reporter=spec", ".test/core.test.cjs"], { stdio: "inherit" }).status ?? 1);
