// What the test scripts need from the system, in one form for Windows and one for the others.
import { chmodSync, copyFileSync, linkSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const windows = process.platform === "win32";

// Windows has no mode bits that count, so an entry that denies everybody (S-1-1-0) takes their place.
const icacls = (...args) => execFileSync("icacls", args, { stdio: "pipe" });
/** Nobody can make or change a file in the folder until the function that this returns is called. */
export function lockFolder(dir) {
  if (windows) { icacls(dir, "/deny", "*S-1-1-0:(WD,AD)"); return () => icacls(dir, "/remove:d", "*S-1-1-0"); }
  chmodSync(dir, 0o555); return () => chmodSync(dir, 0o755);
}
/** Nobody can read the file any more. */
export function hideFile(file) { if (windows) icacls(file, "/deny", "*S-1-1-0:(RD)"); else chmodSync(file, 0); }
/** Everybody can read it again. */
export function showFile(file) { if (windows) icacls(file, "/remove:d", "*S-1-1-0"); else chmodSync(file, 0o644); }
/** The same as a line for the shell that Git starts. */
export const showLine = (file) => (windows ? "MSYS_NO_PATHCONV=1 icacls '" + shellPath(file).replaceAll("/", "\\") + "' /remove:d '*S-1-1-0' >/dev/null" : "chmod 644 '" + file + "'");

/** A path as a shell script can hold it. */
export const shellPath = (path) => (windows ? path.replaceAll("\\", "/") : path);

/**
 * Puts a fake `gh` into `bin`. It notes each call in `base`/calls, prints `base`/demo.json for owner/demo, and does for
 * owner/other what GH_MODE says. Returns the variables that it needs. Windows starts no shell script by its name,
 * so there it is Node itself under the name gh.exe, which runs the script before anything else.
 */
export function fakeGh(bin, base, secret) {
  if (!windows) {
    writeFileSync(join(bin, "gh"), `#!/bin/sh
printf '%s\\n' "$*" >> "${base}/calls"
case "$*" in *owner/other*) case "$GH_MODE" in
  fail) echo "HTTP 401: Bad credentials ${secret}" >&2; exit 1;;
  hang) exec sleep 20;;
  junk) echo "<html>"; exit 0;;
  moved) cat "${base}/moved.json"; exit 0;;
  esac; echo '[]';;
*) cat "${base}/demo.json";; esac
`);
    chmodSync(join(bin, "gh"), 0o755);
    return {};
  }
  const exe = join(bin, "gh.exe"), script = join(base, "gh.cjs");
  try { linkSync(process.execPath, exe); } catch { copyFileSync(process.execPath, exe); }
  statSync(exe);
  writeFileSync(script, `const fs = require("fs"), base = ${JSON.stringify(base + "/")};
const call = process.argv.slice(1).join(" ").replace(/^\\S*search /, "search "), say = (s) => fs.writeSync(1, s);
fs.appendFileSync(base + "calls", call + "\\n");
if (!call.includes("owner/other")) say(fs.readFileSync(base + "demo.json", "utf8"));
else if (process.env.GH_MODE === "fail") { fs.writeSync(2, "HTTP 401: Bad credentials ${secret}\\n"); process.exit(1); }
else if (process.env.GH_MODE === "hang") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
else if (process.env.GH_MODE === "junk") say("<html>\\n");
else if (process.env.GH_MODE === "moved") say(fs.readFileSync(base + "moved.json", "utf8"));
else say("[]\\n");
process.exit(0);
`);
  return { NODE_OPTIONS: '--require "' + shellPath(script) + '"' };
}
