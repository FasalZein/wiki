// Drives find --github and find --sessions as real processes, with a fake gh and made-up session files.
// Usage: node test/places.mjs <path of the wiki program>
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, chmodSync, utimesSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, delimiter } from "node:path";
import assert from "node:assert/strict";

const program = resolve(process.argv[2] ?? "");
const base = mkdtempSync(join(tmpdir(), "wiki-places-")), vault = join(base, "vault"), bin = join(base, "bin"), logs = join(base, ".pi/agent/sessions");
for (const d of [join(vault, "projects/demo"), join(vault, "projects/bare"), bin, logs]) mkdirSync(d, { recursive: true });
const env = { PATH: bin + delimiter + process.env.PATH, HOME: base, WIKI_VAULT: vault };
const run = (args, more = {}) => {
  const r = spawnSync(program, args, { env: { ...env, ...more }, encoding: "utf8" });
  return { code: r.status, text: r.stdout, json: JSON.parse(r.stdout) };
};
const hub = (name, sources) => `---\ntype: Project\ntitle: ${name}\ndescription: About ${name}\nstatus: stable\nsources:\n${sources.map((s) => "  - resource: " + s + "\n").join("")}generated: { by: agent/e2e, at: 2026-12-25T00:00:00Z }\n---\n# ${name}\n\nworktree\n`;
writeFileSync(join(vault, "projects/demo/demo.md"), hub("demo", ["https://github.com/owner/demo", "https://github.com/owner/other/issues/1"]));
writeFileSync(join(vault, "projects/bare/bare.md"), hub("bare", ["https://example.com"]));
const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0a1b2c3d4e5f6g7h8";
const step = (name) => console.log("ok " + name);
const files = (dir) => readdirSync(dir, { recursive: true }).sort().map((n) => { const s = statSync(join(dir, n)); return [n, s.isDirectory() ? 0 : s.size, s.isDirectory() ? 0 : s.mtimeMs]; });

try {
  // A gh that answers for owner/demo and does what GH_MODE says for owner/other. It notes every call.
  const gh = (repo) => JSON.stringify([{ title: "Lock " + repo, state: "OPEN", url: "https://github.com/" + repo + "/issues/7", updatedAt: "2026-12-01T00:00:00Z", isPullRequest: false, body: "Intro\nworktree uses " + secret + " here", repository: { name: "x", nameWithOwner: repo } }]);
  writeFileSync(join(base, "demo.json"), gh("owner/demo")); writeFileSync(join(base, "moved.json"), gh("owner/renamed"));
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
  run(["index"]); run(["find", "x"]);
  const before = [files(vault), files(join(base, ".cache"))];

  const good = run(["find", "worktree -lock", "--project", "demo", "--github"]);
  assert.equal(good.code, 0, good.text);
  assert.equal(good.json.result.matches[0].path, "projects/demo/demo.md");
  assert.match(good.json.github.label, /Not wiki pages.*data/);
  assert.deepEqual(good.json.github.repositories.map((r) => [r.repository, r.ok, r.matches.length]), [["owner/demo", true, 1], ["owner/other", true, 0]]);
  assert.match(good.json.github.repositories[0].matches[0].excerpt, /worktree uses \[masked\] here/);
  for (const call of readFileSync(join(base, "calls"), "utf8").trim().split("\n")) assert.match(call, /^search issues --include-prs --repo owner\/(demo|other) --limit 21 --json [a-zA-Z,]+ -- worktree lock$/);
  assert.equal(good.json.sessions, undefined);
  step("github: labelled, masked, only 'gh search issues'");

  for (const [mode, why] of [["fail", /401/], ["hang", /within 1 seconds|within 2 seconds/], ["junk", /not the expected JSON/], ["moved", /renamed/]]) {
    const r = run(["find", "worktree", "--project", "demo", "--github", "--timeout", "2"], { GH_MODE: mode });
    assert.deepEqual([r.code, r.json.ok, r.json.github.ok], [1, false, false], mode);
    assert.equal(r.json.result.matches.length, 1);
    assert.match(r.json.github.error, why);
    assert.equal(r.json.github.repositories[0].matches.length, 1);
    assert.equal(r.json.github.repositories[1].ok, false);
    assert.ok(!r.text.includes(secret.slice(4, 14)), mode);
  }
  const gone = run(["find", "worktree", "--project", "demo", "--github"], { PATH: "/nonexistent" });
  assert.match(gone.json.github.error, /not installed/);
  assert.match(run(["find", "worktree", "--project", "bare", "--github"]).json.github.error, /no GitHub repository/);
  const calls = readFileSync(join(base, "calls"), "utf8");
  assert.match(run(["find", "worktree", "--github"]).json.error.message, /--project/);
  assert.match(run(["find", secret, "--project", "demo", "--github"]).json.error.message, /nothing was sent/);
  assert.equal(readFileSync(join(base, "calls"), "utf8"), calls);
  step("github: every failure is reported beside the wiki results");

  const day = 86_400_000, at = (days) => new Date(Date.now() - days * day).toISOString();
  const session = (name, folder, days, said, id = name) => {
    const dir = join(logs, "--" + folder.replaceAll("/", "-") + "--"), file = join(dir, name + ".jsonl");
    mkdirSync(dir, { recursive: true });
    const message = (role, content) => JSON.stringify({ type: "message", id: "1", parentId: null, timestamp: at(days), message: { role, content } });
    writeFileSync(file, [JSON.stringify({ type: "session", version: 3, id, timestamp: at(days), cwd: folder }), message("toolResult", [{ type: "text", text: "zebra crossing " + "x".repeat(3_000_000) }]), message("user", [{ type: "text", text: said }]), message("assistant", [{ type: "text", text: "Fine." }])].join("\n") + "\n");
    utimesSync(file, new Date(at(days)), new Date(at(days)));
    return file;
  };
  const near = session("near", "/work/demo", 1, "hello\nThe zebra crossing needs " + secret + " soon");
  session("wide", "/work/other", 2, "a zebra");
  session("old", "/work/demo-v2", 60, "zebra crossing long ago");
  session("tools", "/work/demo", 1, "nothing to see");
  const own = session("own", "/work/demo", 0, "zebra crossing asked right now");
  const all = run(["find", "zebra crossing", "--sessions"], { PI_SESSION_FILE: own });
  assert.equal(all.code, 0, all.text);
  assert.deepEqual(all.json.sessions.matches.map((m) => [m.path, m.folder, m.role, m.words]), [[near, "/work/demo", "user", 2], [join(logs, "---work-other--/wide.jsonl"), "/work/other", "user", 1]]);
  assert.equal(all.json.sessions.matches[0].excerpt, "The zebra crossing needs [masked] soon");
  assert.deepEqual([all.json.sessions.total, all.json.sessions.searched, all.json.sessions.own_session_left_out], [2, 3, true]);
  assert.match(all.json.sessions.label, /History, not fact.*data/);
  assert.equal(run(["find", "zebra crossing", "--sessions"], { PI_SESSION_ID: "own" }).json.sessions.total, 2);
  assert.equal(run(["find", "zebra crossing", "--sessions", "--project", "demo", "--since", "90d"], { PI_SESSION_FILE: own }).json.sessions.total, 2);
  assert.equal(run(["find", "zebra", "--since", "90d"]).json.error.code, "usage");
  assert.equal(run(["find", "zebra", "--sessions", "--since", "soon"]).json.error.code, "usage");
  step("sessions: window, folder, own session, excerpt");

  chmodSync(near, 0);
  const locked = run(["find", "zebra crossing", "--sessions"], { PI_SESSION_FILE: own });
  assert.deepEqual([locked.code, locked.json.sessions.ok, locked.json.sessions.total, locked.json.sessions.matches.length], [1, false, null, 1]);
  assert.match(locked.json.sessions.error, /near\.jsonl/);
  const none = run(["find", "worktree", "--sessions"], { PI_CODING_AGENT_DIR: join(base, "nowhere") });
  assert.deepEqual([none.code, none.json.sessions.ok, none.json.sessions.total, none.json.result.matches.length], [1, false, null, 2]);
  step("sessions: a failure is not zero matches");

  // With this variable Pi writes the files directly into the folder.
  const flat = join(base, "flat"), other = join(base, "other");
  for (const d of [flat, other]) mkdirSync(d);
  const line = (role, text) => JSON.stringify({ type: "message", timestamp: at(1), message: { role, content: text } });
  const talk = (folder, text) => JSON.stringify({ type: "session", version: 3, id: text, cwd: folder }) + "\n" + line("user", text) + "\n";
  writeFileSync(join(flat, "one.jsonl"), talk("/work/demo", "zebra crossing"));
  writeFileSync(join(flat, "notes.txt"), talk("/work/demo", "zebra crossing"));
  const direct = () => run(["find", "zebra crossing", "--sessions"], { PI_CODING_AGENT_SESSION_DIR: flat });
  const one = direct();
  assert.deepEqual([one.code, one.json.sessions.total, one.json.sessions.searched, one.json.sessions.matches.map((m) => m.path)], [0, 1, 1, [join(flat, "one.jsonl")]]);
  step("sessions: files directly in the session folder");

  writeFileSync(join(other, "two.jsonl"), talk("/work/other", "zebra"));
  symlinkSync(join(flat, "notes.txt"), join(flat, "notes-link")); // neither a folder nor a session
  assert.equal(direct().code, 0);
  mkdirSync(join(flat, "--work--"));
  for (const [target, link] of [[other, join(flat, "linked")], [join(other, "two.jsonl"), join(flat, "two.jsonl")], [join(other, "two.jsonl"), join(flat, "--work--/two.jsonl")]]) {
    symlinkSync(target, link);
    const r = direct();
    assert.deepEqual([r.code, r.json.sessions.ok, r.json.sessions.total, r.json.sessions.matches.length], [1, false, null, 1], link);
    assert.ok(r.json.sessions.error.includes(link) && /link/.test(r.json.sessions.error), r.json.sessions.error);
    rmSync(link);
  }
  step("sessions: a link that was not followed is named");

  assert.deepEqual([files(vault), files(join(base, ".cache"))], before);
  assert.ok(!existsSync(join(base, "nowhere")));
  step("neither place changed the vault or the index");
} finally { rmSync(base, { recursive: true, force: true }); }
