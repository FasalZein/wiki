// Drives the built program as real processes, in a temporary vault.
// Usage: node test/everyday.mjs <path of the wiki program>
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const program = resolve(process.argv[2] ?? "");
const base = mkdtempSync(join(tmpdir(), "wiki-e2e-")), vault = join(base, "vault");
mkdirSync(join(vault, "projects"), { recursive: true });
const vaultGit = (...a) => execFileSync("git", ["-C", vault, ...a], { encoding: "utf8", stdio: "pipe" });
vaultGit("init", "-q"); vaultGit("config", "user.name", "e2e"); vaultGit("config", "user.email", "e2e@example.com");
writeFileSync(join(vault, ".gitignore"), "/index.md\n/runbooks.md\n/projects/*/index.md\n");
const env = { PATH: process.env.PATH, HOME: base, WIKI_VAULT: vault };
const parse = (r) => ({ code: r.status ?? r.code, text: r.stdout, json: r.stdout.startsWith("{") ? JSON.parse(r.stdout) : undefined });
const run = (args, input = "") => parse(spawnSync(program, args, { env, input, encoding: "utf8" }));
const start = (args, input = "") => new Promise((done) => {
  const child = spawn(program, args, { env });
  let stdout = "";
  child.stdout.on("data", (d) => { stdout += d; });
  child.on("close", (code, signal) => done(signal ? { signal } : parse({ code, stdout })));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  done.child = child;
  start.last = child;
});
const page = (type, title, body, more = "") => `---\ntype: ${type}\ntitle: ${title}\ndescription: About ${title}\nstatus: stable\nsources:\n  - resource: https://example.com\ngenerated: { by: agent/e2e, at: 2026-12-25T00:00:00Z }\n${more}---\n${body}\n`;
const ok = (r) => { assert.equal(r.code, 0, r.text); return r.json; };
const read = (p) => readFileSync(join(vault, p), "utf8");
const step = (name) => console.log("ok " + name);

try {
  // One project with a hub and two pages.
  ok(run(["write", "projects/demo/demo.md", "--file", "-"], page("Project", "Demo", "# Demo\n\n[Locks](locks.md)")));
  const locks = page("Topic", "Locks", "See [Demo](demo.md). The writer waits.", 'applies_to: ["demo:src/**"]\nfuture_key: { kept: true }\n');
  ok(run(["write", "projects/demo/locks.md", "--file", "-"], locks));
  assert.equal(read("projects/demo/locks.md"), locks);
  assert.match(read("projects/demo/index.md"), /\[Locks\]\(locks\.md\)/);
  const book = (extra, status) => page("Runbook", "Free the port", "[Demo](demo.md)\n\n## When to use\n\nError: EADDRINUSE\n\n## Before you start\n\nx\n\n## Steps\n\n1. x\n\n## Check\n\nx\n\n## If it fails\n\nx\n\n## Undo\n\nCannot be undone", extra).replace("status: stable", "status: " + status);
  assert.equal(run(["write", "projects/demo/port.md", "--file", "-"], book("", "stable")).json.error.problems[0].rule, "runbook.unverified");
  ok(run(["write", "projects/demo/port.md", "--file", "-"], book("", "draft")));
  const hit = ok(run(["find", "eaddrinuse", "--type", "runbook"])).result.matches[0];
  assert.deepEqual([hit.path, hit.notes], ["projects/demo/port.md", ["not run"]]);
  assert.match(read("runbooks.md"), /draft, not run/);
  step("write, find and generated files");

  const shown = ok(run(["show", "projects/demo/locks.md"])).page;
  assert.equal(shown.trust, "unverified");
  assert.deepEqual(shown.links.map((l) => l.title), ["Demo"]);
  assert.deepEqual(shown.backlinks.map((l) => l.path), ["projects/demo/demo.md"]);
  assert.equal(ok(run(["show", "projects/demo/port.md", "--section", "check"])).page.markdown, "## Check\n\nx\n\n");
  step("show with links, backlinks and a section");

  // Words that only the asked_as lines hold find the page. The key stays in the text, and only a wrong shape is refused.
  const asked = (list) => page("Topic", "Reclaim", "x", "asked_as: " + list + "\n"), phrase = '["laptop says disk full", "cannot save files"]';
  assert.deepEqual(ok(run(["write", "topics/reclaim.md", "--file", "-"], asked(phrase))).written.warnings, []);
  assert.equal(ok(run(["find", "Why does my laptop say the disk is full?"])).result.matches[0].path, "topics/reclaim.md");
  const reclaim = ok(run(["show", "topics/reclaim.md"])).page;
  assert.equal(reclaim.markdown, asked(phrase));
  assert.equal(run(["write", "topics/reclaim.md", "--file", "-", "--expect", reclaim.digest], asked("disk full")).json.error.problems[0].rule, "header.asked_as");
  const nine = ok(run(["write", "topics/reclaim.md", "--file", "-", "--expect", reclaim.digest], asked("[a, b, c, d, e, f, g, h, i]"))).written.warnings;
  const askedIn = (r) => r.filter((p) => p.rule === "header.asked_as").map((p) => p.level);
  assert.deepEqual(askedIn(nine), ["warning"]);
  assert.deepEqual(askedIn(ok(run(["check"])).report.problems), ["warning"]);
  const filed = read("topics/reclaim.md");
  writeFileSync(join(vault, "topics/reclaim.md"), asked("disk full"));
  assert.deepEqual(askedIn(run(["check"]).json.report.problems), ["error"]);
  writeFileSync(join(vault, "topics/reclaim.md"), filed);
  step("asked_as is searched, kept and checked");

  // A checkout with another folder name, and a linked worktree of it.
  const repo = join(base, "demo-v3"), tree = join(base, "elsewhere");
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...a], { stdio: "pipe" });
  mkdirSync(join(repo, "src/deep"), { recursive: true });
  writeFileSync(join(repo, "src/deep/a.ts"), "1");
  writeFileSync(join(repo, "other.ts"), "1");
  git("init", "-q"); git("remote", "add", "origin", "git@github.com:owner/demo.git"); git("add", "."); git("commit", "-qm", "x"); git("worktree", "add", "-q", tree);
  for (const file of [join(repo, "src/deep/a.ts"), join(tree, "src/deep/a.ts"), join(tree, "src/new-file.ts"), "demo:src/deep/a.ts"]) assert.equal(run(["match", file]).text, "Locks (projects/demo/locks.md)\n", file);
  for (const file of [join(repo, "other.ts"), join(base, "none.ts"), "other:src/a.ts"]) { const r = run(["match", file]); assert.deepEqual([r.code, r.text], [0, ""]); }
  step("match in a renamed checkout and a worktree");

  const changed = ok(run(["check", "--repo", "demo=" + repo])).report;
  assert.ok(changed.problems.some((p) => p.rule === "code.changed") === (Date.now() > Date.parse("2026-12-25T00:00:00Z")));
  assert.equal(changed.errors, 0);
  step("check");

  const wait = ok(run(["suggest", "topics/choice.md", "--file", "-"], page("Decision", "Choice", "We chose x."))).written.path;
  const hidden = ok(run(["find", "chose"])).result;
  assert.deepEqual([hidden.total, hidden.left_out.inbox], [0, 1]);
  const read1 = ok(run(["show", wait])).page.digest;
  assert.equal(run(["accept", wait, "--expect", read1]).json.error.code, "owner");
  assert.equal(ok(run(["accept", wait, "--owner", "--expect", read1])).written.trust, "owner-reviewed");
  assert.equal(existsSync(join(vault, wait)), false);
  const no = ok(run(["suggest", "topics/other.md", "--file", "-"], page("Topic", "Other", "x"))).written.path;
  assert.match(ok(run(["reject", no, "--expect", ok(run(["show", no])).page.digest, "--reason", "One-off detail"])).written.path, /^archive\/inbox\//);
  assert.match(run(["lint"]).json.error.message, /Use "check"/);
  // The same page waits once, whatever its time says. A page with other header text is another suggestion.
  const sameText = page("Topic", "Waits", "x"), otherHeader = sameText.replace("status: stable", "status: stable\nasked_as: [port taken]");
  const wait1 = ok(run(["suggest", "topics/waits.md", "--file", "-"], sameText)).written.path;
  assert.equal(run(["suggest", "topics/waits.md", "--file", "-"], sameText.replace(/at: 20\d\d/, "at: 2001")).json.error.code, "exists");
  const wait2 = ok(run(["suggest", "topics/waits.md", "--file", "-"], otherHeader)).written.path;
  assert.notEqual(wait1, wait2);
  for (const p of [wait1, wait2]) ok(run(["reject", p, "--expect", ok(run(["show", p])).page.digest, "--reason", "A test"]));
  step("suggest, accept, reject");

  // Clean moves a replaced page that nothing links to, and keeps one that a live page links to.
  const gone = (title) => page("Topic", title, "[Demo](demo.md)", "").replace("status: stable", "status: deprecated");
  for (const slug of ["old-free", "locks-old"]) ok(run(["write", `projects/demo/${slug}.md`, "--file", "-"], gone(slug)));
  const hub = ok(run(["show", "projects/demo/demo.md"])).page;
  ok(run(["write", "projects/demo/demo.md", "--file", "-", "--expect", hub.digest], hub.markdown + "\n[old](locks-old.md)\n"));
  const untouched = read("projects/demo/old-free.md");
  assert.equal(ok(run(["clean"])).clean.moves.length, 2);
  assert.ok(existsSync(join(vault, "projects/demo/old-free.md")));
  assert.deepEqual(ok(run(["clean", "--apply"])).clean.moves.map((m) => [m.path, m.moved]), [["projects/demo/locks-old.md", false], ["projects/demo/old-free.md", true]]);
  assert.equal(read("archive/demo/old-free.md"), untouched);
  assert.equal(ok(run(["find", "old-free"])).result.left_out.archive, 1);
  step("clean lists first, then moves only what is free");

  // Twelve writers add one line each to one page. Every writer reads, changes and writes until it wins.
  ok(run(["write", "topics/shared.md", "--file", "-"], page("Topic", "Shared", "start")));
  let conflicts = 0;
  const add = async (n) => {
    for (;;) {
      const { page: p } = (await start(["show", "topics/shared.md"])).json;
      const r = await start(["write", "topics/shared.md", "--file", "-", "--expect", p.digest], p.markdown + "line " + n + "\n");
      if (r.code === 0) return;
      assert.equal(r.json.error.code, "conflict", r.text);
      conflicts++;
    }
  };
  await Promise.all(Array.from({ length: 12 }, (_, n) => add(n)));
  const lines = read("topics/shared.md").split("\n").filter((l) => l.startsWith("line ")).sort();
  assert.deepEqual(lines, Array.from({ length: 12 }, (_, n) => "line " + n).sort());
  assert.ok(conflicts > 0, "the writers never met");
  step("12 writers at once lose no change (" + conflicts + " conflicts repeated)");

  // Different pages at once: nobody fails, everybody waits.
  const many = await Promise.all(Array.from({ length: 20 }, (_, n) => start(["write", `topics/page-${n}.md`, "--file", "-"], page("Topic", "Page " + n, "x"))));
  assert.deepEqual(many.map((r) => r.code), Array(20).fill(0));
  assert.equal((read("index.md").match(/topics\/page-/g) ?? []).length, 20);
  step("20 new pages at once all arrive, also in index.md");

  // Slow commits: the writers share them, and every change is named in a message.
  const tip = vaultGit("rev-parse", "HEAD").trim();
  writeFileSync(join(vault, ".git/info/attributes"), "topics/slow-* filter=slow\n"); vaultGit("config", "filter.slow.clean", "sleep 0.5; cat");
  const slow = await Promise.all(Array.from({ length: 12 }, (_, n) => start(["write", `topics/slow-${n}.md`, "--file", "-"], page("Topic", "Slow " + n, "x"))));
  assert.deepEqual(slow.map((r) => [r.code, r.json.written?.warnings]), Array(12).fill([0, []]));
  const commits = Number(vaultGit("rev-list", "--count", tip + "..HEAD")), said = vaultGit("log", "--format=%B", tip + "..HEAD");
  assert.ok(commits < 12, commits + " commits");
  for (let n = 0; n < 12; n++) assert.match(said, new RegExp(`write topics/slow-${n}\\.md\nBy: agent/e2e|write topics/slow-${n}\\.md\n\nBy: agent/e2e`));
  step("12 writers share " + commits + " slow commits");

  // Kill a writer at a random moment, many times. The page is always whole, and the lock is free again.
  const text = (c) => page("Topic", "Killed", c.repeat(300000));
  ok(run(["write", "topics/killed.md", "--file", "-"], text("a")));
  // The kills must fall inside a write, however busy the computer is: measure one, and again after each write that ends by itself.
  let killed = 0, stored = 0, last = "a", took = Date.now();
  ok(run(["write", "topics/measured.md", "--file", "-"], text("a").replace("title: Killed", "title: Measured")));
  took = Date.now() - took;
  for (let i = 0; i < 60; i++) {
    const next = last === "a" ? "b" : "a";
    const { digest } = ok(run(["show", "topics/killed.md"])).page;
    const done = start(["write", "topics/killed.md", "--file", "-", "--expect", digest], text(next));
    const child = start.last;
    const began = Date.now(), timer = setTimeout(() => child.kill("SIGKILL"), 2 + Math.random() * 1.3 * took);
    if ((await done).signal) killed++; else took = (took + Date.now() - began) / 2;
    clearTimeout(timer);
    const now = read("topics/killed.md");
    assert.ok(now === text("a") || now === text("b"), "broken page after kill " + i);
    if (now === text(next)) stored++;
    last = now === text("a") ? "a" : "b";
  }
  assert.ok(killed > 5 && stored > 5, killed + " writers were killed, " + stored + " stored their text");
  ok(run(["index"]));
  const problems = ok(run(["check"])).report.problems.filter((p) => p.level === "error");
  assert.deepEqual(problems, []);
  step("60 writes with " + killed + " kills leave a whole page (" + stored + " stored)");
  vaultGit("fsck", "--strict");
  // The next change commits what the killed writers left, and nothing waits any more.
  assert.equal(vaultGit("status", "--porcelain", "--", "topics", "projects", "index.md", "runbooks.md").split("\n").filter((l) => l && !l.includes(".blood-tmp-")).join(), "");
  assert.deepEqual(readdirSync(join(vault, ".wiki/git")).filter((n) => /\.(open|ready)$/.test(n)), []);
  assert.deepEqual(ok(run(["write", "topics/after.md", "--file", "-"], page("Topic", "After", "x"))).written.warnings, []);
  assert.equal(vaultGit("status", "--porcelain", "--", "topics/after.md", "topics/shared.md", "index.md"), "");
  step("the Git history is whole and takes the next change");
  const left = () => readdirSync(join(vault, "topics")).filter((n) => n.includes("tmp")).length, before = left();
  assert.equal(ok(run(["clean"])).clean.temporary.length, before);
  ok(run(["clean", "--apply"]));
  assert.equal(left(), 0);
  step("clean removes " + before + " temporary files of killed writers");
} finally { rmSync(base, { recursive: true, force: true, maxRetries: 20 }); }
