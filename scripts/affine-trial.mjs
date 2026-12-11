import { spawnSync } from "node:child_process";
import "./prepare-affine-trial.mjs";

const command = process.argv[2];
if (!["dev", "build"].includes(command)) throw new Error("Expected dev or build");
const result = spawnSync(process.execPath, [process.env.npm_execpath, "run", command, "--", ...process.argv.slice(3)], {
  stdio: "inherit", env: { ...process.env, VITE_AFFINE_TRIAL: "1" },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
