// One case for each way in which a write, an accept or a clean once lost, leaked or misreported something.
// Every case runs in a vault of its own, and all cases run even when one fails.
// Usage: node test/safety.mjs <path of the wiki program>
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hideFile, lockFolder, shellPath, showFile, showLine, windows } from "./system.mjs";

const program = resolve(process.argv[2] ?? "");
const page = (type, title, body, more = "", status = "stable") => `---\ntype: ${type}\ntitle: ${title}\ndescription: About ${title}\nstatus: ${status}\nsources:\n  - resource: https://example.com\ngenerated: { by: agent/writer, at: 2026-12-25T00:00:00Z }\n${more}---\n${body}\n`;
const book = (status, more = "") => page("Runbook", "Free the port", "## When to use\n\nx\n\n## Before you start\n\nx\n\n## Steps\n\n1. x\n\n## Check\n\nx\n\n## If it fails\n\nx\n\n## Undo\n\nx", more, status);

class Vault {
  constructor(git = true) {
    this.base = mkdtempSync(join(tmpdir(), "wiki-safety-"));
    this.root = join(this.base, "vault");
    mkdirSync(join(this.root, "projects"), { recursive: true });
    if (git) {
      this.git("init", "-q"); this.git("config", "user.name", "e2e"); this.git("config", "user.email", "e2e@example.com");
      this.put(".gitignore", "/index.md\n/runbooks.md\n/projects/*/index.md\n"); this.git("add", "."); this.git("commit", "-q", "-m", "start");
    }
  }
  git(...args) { return execFileSync("git", ["-C", this.root, ...args], { encoding: "utf8", stdio: "pipe" }); }
  run(args, input = "", more = {}) {
    const r = spawnSync(program, args, { env: { PATH: process.env.PATH, HOME: this.base, WIKI_VAULT: this.root, ...more }, input, encoding: "utf8" });
    let json; try { json = JSON.parse(r.stdout); } catch { json = {}; }
    return { code: r.status, text: r.stdout, json };
  }
  ok(args, input) { const r = this.run(args, input); assert.equal(r.json.ok, true, r.text); return r.json; }
  // What waits in the repository, without the files of the program.
  dirty() { return this.git("status", "--porcelain", "--untracked-files=all").split("\n").filter((l) => l && !l.includes(".wiki/")); }
  put(path, text) { mkdirSync(dirname(join(this.root, path)), { recursive: true }); writeFileSync(join(this.root, path), text); }
  read(path) { return readFileSync(join(this.root, path), "utf8"); }
  digest(path) { return this.ok(["show", path]).page.digest; }
  // A suggestion for a page that exists names the text that is there now.
  suggest(path, text) { return this.ok(["suggest", path, "--file", "-", ...(existsSync(join(this.root, path)) ? ["--expect", this.digest(path)] : [])], text).written.path; }
  head() { return this.git("rev-parse", "HEAD").trim(); }
  accept(path, ...more) { return this.run(["accept", path, "--expect", this.digest(path), ...more]); }
}
const cases = {
  "P0 a path cannot leave the vault or reach a hidden folder"(v) {
    for (const path of ["sources/../../outside/evil.md", "sources/../.git/hooks/x.md", "sources/../archive/x/y.md", "sources/../topics/a.md", "sources//a.md", "sources/./a.md", "sources/.x/a.md"]) {
      for (const command of ["write", "suggest"]) assert.equal(v.run([command, path, "--file", "-"], page("Topic", "Evil", "x")).json.ok, false, command + " " + path);
    }
    assert.equal(v.run(["write", "sources/../personal/pref.md", "--file", "-"], page("Topic", "Pref", "x")).json.ok, false);
    assert.ok(!existsSync(join(v.base, "outside")) && !existsSync(join(v.root, "personal")));
    v.put("inbox/2026-12-24-evil.md", page("Topic", "Evil", "x", "suggested: { to: \"sources/../../outside/evil.md\", base: \"none\", at: \"2026-12-24T00:00:00Z\" }\n"));
    assert.equal(v.accept("inbox/2026-12-24-evil.md", "--by", "agent/x").json.ok, false);
    assert.ok(!existsSync(join(v.base, "outside")));
    v.ok(["write", "sources/web/a.md", "--file", "-"], page("Source", "A", "x"));
  },
  "P0 accept does not discard a change to the header"(v) {
    v.ok(["write", "topics/p.md", "--file", "-"], page("Topic", "P", "same"));
    const wait = v.suggest("topics/p.md", page("Topic", "P", "same", "tags: [new]\n"));
    const theirs = page("Topic", "P", "same", 'applies_to: ["r:src/**"]\n', "deprecated");
    v.ok(["write", "topics/p.md", "--file", "-", "--expect", v.digest("topics/p.md")], theirs);
    assert.equal(v.accept(wait, "--by", "agent/x").json.error?.code, "conflict");
    assert.equal(v.read("topics/p.md"), theirs);
    const fresh = v.suggest("topics/q.md", page("Topic", "Q", "same"));
    v.put("topics/q.md", page("Topic", "Q", "same", 'applies_to: ["r:a"]\n'));
    assert.equal(v.accept(fresh, "--by", "agent/x").json.error?.code, "conflict");
  },
  "P1 accept needs the digest of the text that was read"(v) {
    const first = v.suggest("topics/d.md", page("Decision", "D", "We choose A", "", "draft")), seen = v.digest(first);
    v.ok(["reject", first, "--reason", "no"]);
    const second = v.suggest("topics/d.md", page("Decision", "D", "We choose B", "", "draft"));
    assert.equal(second, first);
    assert.equal(v.run(["accept", second, "--owner"]).json.error?.code, "usage");
    assert.equal(v.run(["accept", second, "--owner", "--expect", seen]).json.error?.code, "conflict");
    assert.ok(!existsSync(join(v.root, "topics/d.md")));
    assert.equal(v.accept(second, "--owner").json.written.trust, "owner-reviewed");
  },
  "P1 a draft runbook that nobody ran stays a draft"(v) {
    for (const who of [["--by", "agent/x"], ["--owner"]]) {
      const slug = "topics/port-" + who.length + ".md", r = v.accept(v.suggest(slug, book("draft").replace("Free the port", slug)), ...who).json;
      assert.deepEqual([r.ok, r.written?.status, r.written?.trust], [true, "draft", "unverified"]);
      assert.doesNotMatch(v.read(slug), /verified:/);
    }
    assert.deepEqual(v.ok(["find", "port"]).result.matches[0].notes, ["not run"]);
    const ran = v.accept(v.suggest("topics/ran.md", book("draft")), "--by", "agent/x", "--ran", "Steps 1 to 3 on the Mac").json.written;
    assert.deepEqual([ran.status, ran.trust], ["stable", "machine-confirmed"]);
    assert.match(v.read("topics/ran.md"), /ran: "Steps 1 to 3 on the Mac"/);
    assert.equal(v.accept(v.suggest("topics/t.md", page("Topic", "T", "x")), "--by", "agent/x", "--ran", "x").json.error?.code, "usage");
  },
  "P1 a stored page is reported as stored when the index cannot be written"(v) {
    const wait = v.suggest("topics/a.md", page("Topic", "A", "x")), seen = v.digest(wait), dir = join(v.base, "locked");
    mkdirSync(dir); const unlock = lockFolder(dir);
    const index = ["--index", join(dir, "x.idx")];
    const written = v.run([...index, "write", "topics/b.md", "--file", "-"], page("Topic", "B", "x")), accepted = v.run([...index, "accept", wait, "--by", "agent/x", "--expect", seen]);
    unlock();
    for (const r of [written, accepted]) {
      assert.deepEqual([r.code, r.json.ok], [0, true], r.text);
      assert.ok(r.json.written.warnings.some((w) => w.rule === "index.behind"));
    }
    assert.ok(existsSync(join(v.root, "topics/a.md")) && existsSync(join(v.root, "topics/b.md")));
  },
  "P1 write refuses names that search never sees"(v) {
    v.ok(["write", "projects/demo/demo.md", "--file", "-"], page("Project", "demo", "x"));
    for (const path of ["projects/demo/noext", "topics/noext", "sources/index.md", "sources/Index.md", "sources/assets/a.md", "sources/node_modules/a.md"]) assert.equal(v.run(["write", path, "--file", "-"], page("Topic", "N", "[d](demo.md)")).json.ok, false, path);
  },
  "P1 a source in the vault history is known and checked"(v) {
    v.put("projects/demo/old.md", "old"); v.git("add", "projects/demo/old.md"); v.git("commit", "-qm", "old");
    const at = v.git("rev-parse", "--short", "HEAD").trim();
    v.git("rm", "-q", "projects/demo/old.md"); v.git("commit", "-qm", "gone"); mkdirSync(join(v.root, "projects"), { recursive: true });
    const put = (slug, source) => v.ok(["write", "topics/" + slug + ".md", "--file", "-"], page("Topic", slug, "x").replace("https://example.com", source)).written.warnings.map((w) => w.rule).filter((r) => r !== "git.commit");
    assert.deepEqual(put("good", "wiki-history:projects/demo/old.md@" + at), []);
    assert.deepEqual(put("wrong", "wiki-history:projects/demo/none.md@" + at), ["source.missing"]);
    assert.deepEqual(put("nowhere", "wiki-history:projects/demo/old.md@0123456789"), ["source.unchecked"]);
    const found = v.run(["check"]).json.report.problems.filter((p) => p.rule.startsWith("source."));
    assert.deepEqual(found.map((p) => [p.path, p.level]), [["topics/nowhere.md", "warning"], ["topics/wrong.md", "error"]]);
    assert.equal(v.run(["write", "topics/bad.md", "--file", "-"], page("Topic", "Bad", "x").replace("https://example.com", "wiki-history:x.md")).json.ok, false);
  },
  "P1 a source or a successor outside the vault is an error"(v) {
    for (const target of ["../../../../../etc/none.md", "/../secret.md"]) {
      v.put("topics/s.md", page("Topic", "S", "x").replace("https://example.com", target));
      v.put("topics/t.md", page("Topic", "T", "x", "superseded_by: " + target + "\n", "deprecated"));
      const bad = v.run(["check"]).json.report.problems.filter((p) => p.level === "error").map((p) => p.path);
      assert.ok(bad.includes("topics/s.md") && bad.includes("topics/t.md"), target);
    }
  },
  "P1 clean moves nothing while a live page cannot be read"(v) {
    v.put("topics/old.md", page("Topic", "Old", "x", "", "deprecated"));
    v.put("topics/linker.md", "---\ntitle: a: b: c\n---\n[old](old.md)\n");
    const moves = v.ok(["clean", "--apply"]).clean.moves;
    assert.deepEqual(moves.map((m) => m.moved), [false]);
    assert.match(moves[0].blocked, /topics\/linker\.md/);
    assert.ok(existsSync(join(v.root, "topics/old.md")));
  },
  "P1 common secrets are refused, and paths are not"(v) {
    const key = "wJalrXUtnFEMI/K7MDENG/" + "bPxRfiCYEXAMPLEKEY", token = "a8Kd03LmQ9zXw2Rt5Yb7" + "Nc4Vf6Gh1Js0Pq3Ue8Io";
    for (const line of ["aws_secret_access_key = " + key, "Authorization: Bearer " + token, "| API token | " + token + " |", "| API token | `" + token + "` |"]) assert.equal(v.run(["write", "topics/x.md", "--file", "-"], page("Topic", "X", line)).json.error?.code, "secret", line.slice(0, 20));
    for (const [n, line] of ["secret: projects/web-shop/notes/note-0013-capability", "The token: home/someone/Code/AI/web/extensions2/src", "| token | what it does in version 2 |", "Send Authorization: Bearer $TOKEN", "Bearer authentication with OAuth2"].entries()) v.ok(["write", "topics/y" + n + ".md", "--file", "-"], page("Topic", "Y" + n, line));
  },
  "P1 inbox lists what waits"(v) {
    v.ok(["write", "topics/live.md", "--file", "-"], page("Topic", "Live", "x"));
    const a = v.suggest("topics/d.md", page("Decision", "D", "x", "", "draft")), b = v.suggest("topics/live.md", page("Topic", "Live", "y")), c = v.suggest("topics/new.md", page("Topic", "New", "y"));
    v.put("topics/live.md", page("Topic", "Live", "z"));
    const list = v.ok(["inbox"]).suggestions;
    assert.deepEqual(list.map((s) => [s.path, s.target, s.type, s.age_days, s.needs_owner, s.change, s.problem]), [[a, "topics/d.md", "Decision", 0, true, "new", ""], [b, "topics/live.md", "Topic", 0, false, "outdated", ""], [c, "topics/new.md", "Topic", 0, false, "new", ""]]);
    assert.equal(list[0].digest, v.digest(a));
  },
  "P1 every change is a commit of its own files only"(v) {
    v.put("topics/mine.md", page("Topic", "Mine", "x")); v.put("topics/staged.md", page("Topic", "Staged", "x")); v.git("add", "topics/staged.md");
    const last = () => [v.git("log", "-1", "--format=%B").trim(), v.git("show", "--name-status", "--no-renames", "--format=", "HEAD").trim().split("\n").map((l) => l.replace("\t", " "))];
    const r = v.ok(["write", "topics/a.md", "--file", "-", "--by", "agent/me"], page("Topic", "A", "x"));
    assert.deepEqual(r.written.warnings, []);
    assert.deepEqual(last(), ["wiki: write topics/a.md\n\nBy: agent/me", ["A topics/a.md"]]);
    const wait = v.suggest("topics/a.md", page("Topic", "A", "y"));
    assert.deepEqual(last(), ["wiki: suggest topics/a.md\n\nBy: agent/writer", ["A " + wait]]);
    assert.equal(v.accept(wait, "--by", "agent/check").json.ok, true);
    const [message, files] = last();
    assert.equal(message, "wiki: accept topics/a.md\n\nBy: agent/check");
    assert.ok(files.includes("D " + wait) && files.includes("M topics/a.md"));
    v.ok(["reject", v.suggest("topics/b.md", page("Topic", "B", "y")), "--reason", "no"]);
    assert.ok(last()[1].some((f) => f.startsWith("A archive/inbox/")));
    v.put("topics/old.md", page("Topic", "Old", "x", "", "deprecated")); v.git("add", "topics/old.md"); v.git("commit", "-qm", "x", "--", "topics/old.md");
    v.ok(["clean", "--apply", "--by", "agent/clean"]);
    assert.ok(last()[1].includes("D topics/old.md") && last()[1].includes("A archive/topics/old.md"));
    assert.equal(v.git("status", "--porcelain", "--untracked-files=all").split("\n").filter((l) => l && !l.includes(".wiki/")).join(), "A  topics/staged.md,?? topics/mine.md");
  },
  "P1 a failed commit keeps the change and warns"(v) {
    writeFileSync(join(v.root, ".git/index.lock"), "");
    const r = v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x"));
    assert.ok(r.written.warnings.some((w) => w.rule === "git.commit"));
    assert.ok(existsSync(join(v.root, "topics/a.md")));
  },
  "P1 a vault without Git warns, also inside another repository"() {
    const v = new Vault(false);
    try {
      execFileSync("git", ["init", "-q", v.base]);
      assert.ok(v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x")).written.warnings.some((w) => /not a Git repository/.test(w.message)));
      assert.equal(execFileSync("git", ["-C", v.base, "diff", "--cached", "--name-only"], { encoding: "utf8" }), "");
    } finally { rmSync(v.base, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "P1 a text that somebody wrote by hand is in Git before it goes"(v) {
    const kept = (mark) => assert.ok(v.git("log", "-p", "--all").includes("+" + mark + "\n"), mark + " is in no commit");
    const by = page("Topic", "A", "BY-HAND-1");
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "first"));
    v.put("topics/a.md", by); v.put("topics/mine.md", page("Topic", "Mine", "NOT-YOURS"));
    assert.deepEqual(v.ok(["write", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "second")).written.warnings, []);
    kept("BY-HAND-1");
    v.put("topics/a.md", by.replace("HAND-1", "HAND-2"));
    const wait = v.suggest("topics/a.md", page("Topic", "A", "third")); v.put(wait, v.read(wait).replace("third", "BY-HAND-3"));
    assert.deepEqual(v.accept(wait, "--by", "agent/x").json.written.warnings, []);
    kept("BY-HAND-2"); kept("BY-HAND-3");
    const no = v.suggest("topics/b.md", page("Topic", "B", "x")); v.put(no, v.read(no).replace("\nx\n", "\nBY-HAND-4\n"));
    v.ok(["reject", no, "--reason", "no"]);
    assert.match(v.git("log", "-p", "--all", "--", no), /\+BY-HAND-4\n/);
    v.put("topics/old.md", page("Topic", "Old", "BY-HAND-5", "", "deprecated"));
    assert.equal(v.ok(["clean", "--apply"]).clean.moves[0].moved, true);
    assert.match(v.git("log", "-p", "--all", "--", "topics/old.md"), /\+BY-HAND-5\n/);
    assert.deepEqual(v.dirty(), ["?? topics/mine.md"]);
  },
  "P1 a text that cannot go into Git is named, and a later commit catches up"(v) {
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "first"));
    v.put("topics/a.md", page("Topic", "A", "BY-HAND")); v.put("topics/mine.md", page("Topic", "Mine", "x"));
    writeFileSync(join(v.root, ".git/index.lock"), "");
    const w = v.ok(["write", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "second")).written.warnings;
    assert.ok(w.some((x) => x.path === "topics/a.md" && /Git does not have/.test(x.message)), JSON.stringify(w));
    assert.ok(existsSync(join(v.root, ".git/index.lock")), "the lock of somebody else is gone");
    v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x"));
    rmSync(join(v.root, ".git/index.lock"));
    assert.deepEqual(v.ok(["write", "topics/c.md", "--file", "-"], page("Topic", "C", "x")).written.warnings, []);
    assert.deepEqual(v.dirty(), ["?? topics/mine.md"]);
    const none = new Vault(false);
    try {
      none.put("topics/a.md", page("Topic", "A", "BY-HAND"));
      const w2 = none.ok(["write", "topics/a.md", "--file", "-", "--expect", none.digest("topics/a.md")], page("Topic", "A", "second")).written.warnings;
      assert.ok(w2.some((x) => x.path === "topics/a.md" && /Git does not have/.test(x.message)));
    } finally { rmSync(none.base, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "P1 a Git step that takes too long leaves no lock"(v) {
    v.git("config", "filter.slow.clean", "sleep 120; cat"); v.put(".gitattributes", "topics/slow.md filter=slow\n");
    const w = v.ok(["write", "topics/slow.md", "--file", "-"], page("Topic", "Slow", "x")).written.warnings;
    assert.ok(w.some((x) => x.rule === "git.commit"), JSON.stringify(w));
    assert.deepEqual(readdirSync(join(v.root, ".git")).filter((n) => n.endsWith(".lock")), []);
    v.git("config", "filter.slow.clean", "cat");
    assert.deepEqual(v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x")).written.warnings, []);
    assert.deepEqual(v.dirty(), ["?? .gitattributes"]);
  },
  "P1 one file that Git cannot take does not stop the others"(v) {
    v.git("config", "filter.bad.clean", "false"); v.git("config", "filter.bad.required", "true"); v.put(".gitattributes", "topics/bad.md filter=bad\n"); v.put(".gitignore", v.read(".gitignore") + "topics/ignored.md\n");
    const warned = (slug, ...more) => v.ok(["write", "topics/" + slug + ".md", "--file", "-", ...more], page("Topic", slug, "x" + more.length)).written.warnings.map((w) => w.rule);
    assert.deepEqual([warned("bad"), warned("good"), warned("ignored"), warned("fine")], [["git.commit"], [], ["git.commit"], []]);
    assert.deepEqual(warned("ignored", "--expect", v.digest("topics/ignored.md")).sort(), ["git.commit", "git.old_text"]);
    assert.deepEqual(v.dirty(), [" M .gitignore", "?? .gitattributes", "?? topics/bad.md"]);
  },
  "P1 a Git setting of the caller cannot send a commit elsewhere"(v) {
    const other = join(v.base, "other"), git = (...a) => execFileSync("git", ["-C", other, "-c", "user.name=e", "-c", "user.email=e@example.com", ...a], { encoding: "utf8", stdio: "pipe" });
    mkdirSync(other); git("init", "-q"); git("commit", "-q", "--allow-empty", "-m", "theirs");
    const before = git("count-objects") + git("rev-parse", "HEAD"), at = join(other, ".git"), names = v.git("rev-parse", "--local-env-vars").trim().split("\n");
    const value = { GIT_OBJECT_DIRECTORY: at + "/objects", GIT_ALTERNATE_OBJECT_DIRECTORIES: at + "/objects", GIT_INDEX_FILE: at + "/index", GIT_WORK_TREE: other, GIT_CONFIG_COUNT: "x", GIT_PREFIX: "x/", GIT_SHALLOW_FILE: at + "/HEAD", GIT_GRAFT_FILE: at + "/HEAD", GIT_CONFIG_PARAMETERS: "'core.worktree=" + other + "'" };
    for (const [n, name] of [...new Set(["GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", ...names, "GIT_NAMESPACE"])].entries()) {
      const r = v.run(["write", "topics/e" + n + ".md", "--file", "-"], page("Topic", "E" + n, "x"), { [name]: value[name] ?? at });
      assert.deepEqual(r.json.written?.warnings, [], name + " " + r.text);
      v.git("fsck", "--strict"); v.git("cat-file", "-e", "HEAD:topics/e" + n + ".md");
    }
    assert.equal(git("count-objects") + git("rev-parse", "HEAD"), before);
  },
  "P1 a broken .git folder does not send the commit to the repository around it"() {
    const v = new Vault(false);
    try {
      const git = (...a) => execFileSync("git", ["-C", v.base, "-c", "user.name=e", "-c", "user.email=e@example.com", ...a], { encoding: "utf8", stdio: "pipe" });
      git("init", "-q"); git("config", "user.name", "e"); git("config", "user.email", "e@example.com"); git("commit", "-q", "--allow-empty", "-m", "outer"); mkdirSync(join(v.root, ".git"));
      const w = v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x")).written.warnings;
      assert.equal(git("rev-list", "--count", "HEAD").trim(), "1");
      assert.ok(w.some((x) => x.rule === "git.commit" && /top folder/.test(x.message)), JSON.stringify(w));
    } finally { rmSync(v.base, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "P2 no hook of the repository runs"(v) {
    const seen = join(v.base, "ran"), hook = join(v.base, "hook");
    writeFileSync(hook, "#!/bin/sh\necho $0 >> '" + shellPath(seen) + "'\n"); chmodSync(hook, 0o755);
    for (const name of ["post-index-change", "pre-commit", "post-commit", "prepare-commit-msg", "commit-msg", "reference-transaction"]) { writeFileSync(join(v.root, ".git/hooks", name), readFileSync(hook)); chmodSync(join(v.root, ".git/hooks", name), 0o755); }
    v.git("config", "core.fsmonitor", shellPath(hook));
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x"));
    assert.equal(existsSync(seen) ? readFileSync(seen, "utf8") : "", "");
    v.git("commit", "-q", "--allow-empty", "-m", "by hand"); assert.match(readFileSync(seen, "utf8"), /post-commit/, "the hooks of this test never run");
  },
  "P2 a file on this computer is not a source"(v) {
    for (const source of ["file:///etc/none.md", "FILE:/etc/none.md"]) {
      const text = page("Topic", "S", "x").replace("https://example.com", source);
      assert.equal(v.run(["write", "topics/s.md", "--file", "-"], text).json.error?.code, "invalid", source);
      v.put("topics/s.md", text);
      assert.ok(v.run(["check"]).json.report.problems.some((p) => p.rule === "source.bad"), source);
      rmSync(join(v.root, "topics/s.md"));
    }
  },
  "P2 check names lists that nobody renews, and clean respects their links"(v) {
    v.put("projects/index.md", "# Projects\n\n* [demo](demo/index.md) - 270 concepts\n");
    v.put("topics/index.md", "# My list\n\nRead [the old one](old.md) first.\n");
    v.put("topics/old.md", page("Topic", "Old", "x", "", "deprecated"));
    v.ok(["index"]);
    assert.deepEqual(v.run(["check"]).json.report.problems.filter((p) => p.rule === "index.unused").map((p) => [p.path, p.level]), [["projects/index.md", "warning"], ["topics/index.md", "warning"]]);
    const [move] = v.ok(["clean", "--apply"]).clean.moves;
    assert.equal(move.moved, false); assert.match(move.blocked, /topics\/index\.md/);
  },
  "P2 a suggested runbook cannot call itself verified"(v) {
    const said = "verified: { by: agent/writer, at: 2026-12-25T00:00:00Z }\n";
    for (const [n, status] of ["stable", "draft"].entries()) for (const who of [["--by", "agent/x"], ["--owner"]]) {
      const slug = "topics/r" + n + who.length + ".md", w = v.accept(v.suggest(slug, book(status, said).replace("Free the port", slug)), ...who).json.written;
      assert.deepEqual([w?.status, w?.trust, w?.warnings.map((x) => x.rule)], ["draft", "unverified", ["runbook.not_run"]]);
      assert.doesNotMatch(v.read(slug), /verified:/);
    }
    const ran = v.accept(v.suggest("topics/ran.md", book("stable", said)), "--by", "agent/x", "--ran", "All steps").json.written;
    assert.deepEqual([ran.status, ran.trust], ["stable", "machine-confirmed"]);
  },
  "P2 other spellings of human: are refused"(v) {
    for (const by of ["Human:owner", '" human:owner"', "HUMAN :owner", '"\\u00a0human:owner"']) {
      const text = page("Topic", "H", "x", "verified: { by: " + (by.startsWith('"') ? by : JSON.stringify(by)) + ", at: 2026-12-25T00:00:00Z }\n");
      for (const command of ["write", "suggest"]) assert.equal(v.run([command, "topics/h.md", "--file", "-"], text).json.error?.code, "owner", by);
    }
    assert.equal(v.accept(v.suggest("topics/i.md", page("Topic", "I", "x")), "--by", "Human:me").json.error?.code, "owner");
  },
  "P0 a suggestion made from an older text cannot undo a newer change"(v) {
    v.ok(["write", "topics/bread.md", "--file", "-"], page("Topic", "Bread", "Bake it."));
    const seen = v.digest("topics/bread.md"), newer = page("Topic", "Bread", "Bake it.\n\nAllergy: no walnuts.");
    v.ok(["write", "topics/bread.md", "--file", "-", "--expect", seen], newer);
    const draft = page("Topic", "Bread", "Bake it for an hour.");
    for (const more of [[], ["--expect", seen]]) {
      const r = v.run(["suggest", "topics/bread.md", "--file", "-", ...more], draft).json;
      assert.equal(r.error?.code, "conflict", "a suggestion on an old text was taken");
      assert.ok(!r.error.message.includes(v.digest("topics/bread.md")), "the refusal gives away the new digest");
    }
    assert.equal(v.read("topics/bread.md"), newer);
    assert.deepEqual(v.ok(["inbox"]).suggestions, []);
  },
  "P0 a list that somebody wrote or changed is never replaced, with and without Git"(v) {
    const none = new Vault(false);
    try {
      for (const w of [v, none]) {
        const mine = { "index.md": "# My irreplaceable list of destinations\n", "runbooks.md": "", "projects/demo/index.md": "# demo\n\n* [notes](notes/index.md) - 3 concepts\n" };
        for (const [path, text] of Object.entries(mine)) w.put(path, text);
        const r = w.ok(["write", "projects/demo/demo.md", "--file", "-"], page("Project", "demo", "x"));
        assert.equal(r.written.warnings.filter((x) => x.rule === "index.handmade").length, 3);
        w.ok(["index"]);
        for (const [path, text] of Object.entries(mine)) { assert.equal(w.read(path), text); rmSync(join(w.root, path)); }
        w.ok(["index"]);
        const changed = w.read("index.md").replace("# Wiki", "# Our wiki"); w.put("index.md", changed);
        w.ok(["write", "topics/c.md", "--file", "-"], page("Topic", "C", "x"));
        assert.equal(w.read("index.md"), changed); assert.ok(existsSync(join(w.root, "runbooks.md")));
      }
    } finally { rmSync(none.base, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "P1 a refused command commits nothing"(v) {
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "first"));
    const wait = v.suggest("topics/a.md", page("Topic", "A", "second")), choice = v.suggest("topics/d.md", page("Decision", "D", "x"));
    v.put("topics/a.md", page("Topic", "A", "BY-HAND")); v.put(choice, v.read(choice).replace("\nx\n", "\ny\n"));
    const head = v.head();
    assert.equal(v.accept(wait, "--by", "agent/x").json.error?.code, "conflict");
    assert.equal(v.accept(choice, "--by", "agent/x").json.error?.code, "owner");
    v.put("topics/o.md", page("Topic", "O", "x", "verified: { by: \"human:owner\", at: 2026-12-25T00:00:00Z }\n"));
    assert.equal(v.run(["write", "topics/o.md", "--file", "-", "--expect", v.digest("topics/o.md")], page("Topic", "O", "y")).json.error?.code, "owner");
    assert.equal(v.head(), head);
  },
  "P1 a secret in a change by hand stays out of Git, whatever command comes next"(v) {
    const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8", leak = (text) => text + "\nGITHUB_TOKEN=" + secret + "\n";
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "first"));
    v.ok(["write", "topics/old.md", "--file", "-"], page("Topic", "Old", "x", "", "deprecated"));
    const wait = v.suggest("topics/a.md", page("Topic", "A", "second")), no = v.suggest("topics/n.md", page("Topic", "N", "x"));
    for (const path of ["topics/a.md", "topics/old.md", no]) v.put(path, leak(v.read(path)));
    const head = v.head(), code = (r) => r.json.error?.code;
    assert.equal(code(v.run(["write", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "third"))), "secret");
    assert.equal(code(v.run(["reject", no, "--reason", "no"])), "secret");
    const late = v.ok(["suggest", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "fourth")).written.path;
    assert.equal(code(v.accept(late, "--by", "agent/x")), "secret");
    assert.match(v.ok(["clean", "--apply"]).clean.moves.find((m) => m.path === "topics/old.md").blocked, /secret/);
    assert.ok(v.read("topics/a.md").includes(secret) && existsSync(join(v.root, no)) && existsSync(join(v.root, wait)));
    // A page that waits for its commit gets a secret by hand before the next commit takes it along.
    writeFileSync(join(v.root, ".git/index.lock"), "");
    v.ok(["write", "topics/w.md", "--file", "-"], page("Topic", "W", "x"));
    v.put("topics/w.md", leak(v.read("topics/w.md"))); rmSync(join(v.root, ".git/index.lock"));
    v.ok(["write", "topics/z.md", "--file", "-"], page("Topic", "Z", "x"));
    assert.ok(v.head() !== head && !v.git("log", "-p", "--all").includes(secret), "the secret is in the history");
    v.git("cat-file", "-e", "HEAD:topics/z.md");
  },
  "P0 a page that cannot be read during the check for secrets stays out of Git, and waits"(v) {
    const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8", w = join(v.root, "topics/w.md"), notes = () => readdirSync(join(v.root, ".wiki/git")).filter((n) => n.endsWith(".ready"));
    writeFileSync(join(v.root, ".git/index.lock"), ""); v.ok(["write", "topics/w.md", "--file", "-"], page("Topic", "W", "x")); rmSync(join(v.root, ".git/index.lock"));
    v.put("topics/w.md", v.read("topics/w.md") + "\nGITHUB_TOKEN=" + secret + "\n"); hideFile(w);
    // Git takes a.md first, and its filter lets everybody read w.md again: the check could not read it, and Git can.
    v.git("config", "filter.free.clean", showLine(w) + "; cat"); writeFileSync(join(v.root, ".git/info/attributes"), "topics/a.md filter=free\n");
    assert.deepEqual(v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x")).written.warnings, []);
    assert.ok(v.read("topics/w.md").includes(secret), "the filter of this test never ran");
    assert.ok(!v.git("log", "-p", "--all").includes(secret), "the secret is in the history");
    v.git("cat-file", "-e", "HEAD:topics/a.md"); assert.equal(notes().length, 1);
    v.put("topics/w.md", page("Topic", "W", "clean")); v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x"));
    assert.match(v.git("show", "HEAD:topics/w.md"), /\nclean\n/); assert.deepEqual([notes(), v.dirty()], [[], []]);
  },
  "P1 a page that cannot be read when its own change is committed says so, and waits"(v) {
    const w = join(v.root, "topics/w.md"), text = page("Topic", "W", "one"); v.ok(["write", "topics/w.md", "--file", "-"], text);
    if (windows) return; // Git calls the filter there too, but only chmod can hide the page from it
    // Git compares the new text, which has the same length, and its filter hides the page before the program looks for secrets.
    v.git("config", "filter.hide.clean", "if grep -q two '" + w + "'; then chmod 0 '" + w + "'; fi; cat"); writeFileSync(join(v.root, ".git/info/attributes"), "topics/w.md filter=hide\n");
    const { warnings } = v.ok(["write", "topics/w.md", "--file", "-", "--expect", v.digest("topics/w.md")], text.replace("one", "two")).written; showFile(w);
    assert.ok(warnings.some((x) => x.rule === "git.commit" && /cannot be read now/.test(x.message)), JSON.stringify(warnings));
    v.git("config", "filter.hide.clean", "cat"); v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x"));
    assert.match(v.git("show", "HEAD:topics/w.md"), /\ntwo\n/); assert.deepEqual(v.dirty(), []);
  },
  "P1 a note about a waiting change that cannot be read is not thrown away"(v) {
    const dir = join(v.root, ".wiki/git"); writeFileSync(join(v.root, ".git/index.lock"), "");
    v.ok(["write", "topics/w.md", "--file", "-"], page("Topic", "W", "x")); rmSync(join(v.root, ".git/index.lock"));
    const note = join(dir, readdirSync(dir).find((n) => n.endsWith(".ready"))); hideFile(note);
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x")); assert.ok(existsSync(note), "the note is gone"); showFile(note);
    v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x")); assert.deepEqual([existsSync(note), v.dirty()], [false, []]);
  },
  "P1 clean moves nothing while a page or a list that it needs is held by somebody"(v) {
    v.put("topics/old.md", page("Topic", "Old", "x", "", "deprecated")); v.put("topics/live.md", page("Topic", "Live", "[old](old.md)"));
    const file = join(v.root, "topics/live.md"), stays = (name) => {
      const { moves } = v.ok(["clean", "--apply"]).clean;
      assert.deepEqual([moves.map((m) => m.moved), existsSync(join(v.root, "topics/old.md"))], [[false], true], name); assert.ok(moves[0].blocked.includes("cannot be read: " + name), moves[0].blocked);
    };
    hideFile(file); stays("topics/live.md"); rmSync(file);
    v.put("index.md", "[old](topics/old.md)\n"); hideFile(join(v.root, "index.md")); stays("index.md"); rmSync(join(v.root, "index.md"));
    v.put("wiki.yaml", "rules: simple\n"); v.put("topics/live.md", "[[old]]\n"); hideFile(file); stays("topics/live.md"); rmSync(file);
    assert.equal(v.ok(["clean", "--apply"]).clean.moves[0].moved, true);
  },
  "P1 inbox does not call a page free that it cannot read"(v) {
    assert.equal(v.accept(v.suggest("topics/a.md", page("Topic", "A", "x")), "--owner").json.written.trust, "owner-reviewed");
    v.suggest("topics/a.md", page("Topic", "A", "y")); hideFile(join(v.root, "topics/a.md"));
    const [one] = v.ok(["inbox"]).suggestions; assert.equal(one.needs_owner, true); assert.match(one.problem, /topics\/a\.md cannot be read/);
    hideFile(join(v.root, one.path)); assert.deepEqual(v.ok(["inbox"]).suggestions.map((s) => [s.digest, s.problem]), [["", "The file cannot be read"]]);
  },
  "P0 a text that Git cannot take is kept in a copy before it goes"(v) {
    const copies = (w) => readdirSync(join(w.root, ".wiki/kept")).map((n) => w.read(".wiki/kept/" + n));
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "first"));
    v.put("topics/a.md", page("Topic", "A", "BY-HAND")); writeFileSync(join(v.root, ".git/MERGE_HEAD"), v.head() + "\n");
    const w = v.ok(["write", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "second")).written.warnings.find((x) => x.rule === "git.old_text");
    assert.match(w.message, /A copy is in \.wiki\/kept\//); assert.deepEqual(copies(v), [page("Topic", "A", "BY-HAND")]);
    rmSync(join(v.root, ".git/MERGE_HEAD"));
    const none = new Vault(false);
    try {
      none.put("topics/a.md", page("Topic", "A", "ONE")); const wait = none.suggest("topics/a.md", page("Topic", "A", "two"));
      assert.equal(none.accept(wait, "--by", "agent/x").json.ok, true); assert.deepEqual(copies(none), [page("Topic", "A", "ONE")]);
      // Without a place for the copy the old text stays.
      rmSync(join(none.root, ".wiki/kept"), { recursive: true }); none.put(".wiki/kept", "x"); const now = none.read("topics/a.md");
      assert.equal(none.run(["write", "topics/a.md", "--file", "-", "--expect", none.digest("topics/a.md")], page("Topic", "A", "three")).json.ok, false);
      assert.equal(none.read("topics/a.md"), now);
    } finally { rmSync(none.base, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "P0 a secret in a name stays out of Git"(v) {
    const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8";
    assert.equal(v.run(["write", "topics/a.md", "--file", "-", "--by", secret], page("Topic", "A", "x")).json.error?.code, "secret");
    assert.equal(v.run(["write", "sources/" + secret + ".md", "--file", "-"], page("Source", "A", "x")).json.error?.code, "secret");
    const plain = "sk-" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8";
    assert.equal(v.run(["new", "E", "--about", "x", "--name", plain]).json.error?.code, "secret"); assert.ok(!existsSync(join(v.root, "topics/" + plain + ".md")));
    v.put("sources/" + secret + ".md", page("Source", "A", "x", "", "deprecated")); v.ok(["clean", "--apply"]); v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "x"));
    assert.ok(!v.git("log", "--all", "--name-only", "--format=%B").includes(secret));
  },
  "P1 a damaged header does not take a page from the owner"(v) {
    assert.equal(v.accept(v.suggest("topics/d.md", page("Decision", "D", "We take A.")), "--owner").json.ok, true);
    const good = v.read("topics/d.md");
    for (const bad of [good.replace("title: D", "title: a: b: c"), "<<<<<<< HEAD\n" + good + "=======\nx\n>>>>>>> b\n", good.replace(/^---\n/, "")]) {
      v.put("topics/d.md", bad);
      const at = v.digest("topics/d.md"), next = page("Topic", "D", "taken over");
      assert.equal(v.run(["write", "topics/d.md", "--file", "-", "--expect", at], next).json.error?.code, "owner");
      const wait = v.suggest("topics/d.md", next); assert.equal(v.accept(wait, "--by", "agent/x").json.error?.code, "owner");
      v.ok(["reject", wait, "--reason", "no"]);
    }
  },
  "P1 a suggestion cannot bring its own check along"(v) {
    const said = page("Topic", "T", "x", "verified: { by: agent/old, at: 2026-01-01T00:00:00Z }\n");
    assert.equal(v.accept(v.suggest("topics/t.md", said)).json.written.trust, "unverified");
    assert.equal(v.accept(v.suggest("topics/u.md", said.replace("title: T", "title: U")), "--by", "agent/x").json.written.trust, "machine-confirmed");
  },
  "P1 a path in other letters than the folder is refused"(v) {
    v.put("Inbox/mine.md", "x"); v.put("topics/Bread.md", page("Topic", "Bread", "x"));
    if (!existsSync(join(v.root, "inbox"))) return;
    assert.match(v.run(["suggest", "topics/n.md", "--file", "-"], page("Topic", "N", "x")).json.error?.message ?? "", /"Inbox"/);
    assert.equal(v.run(["write", "topics/bread.md", "--file", "-"], page("Topic", "Bread", "y")).json.error?.code, "path");
    assert.deepEqual(readdirSync(join(v.root, "Inbox")), ["mine.md"]);
  },
  "P1 a refused reject or clean leaves the suggestion as it was"(v) {
    const wait = v.suggest("topics/n.md", page("Topic", "N", "x")); v.put("Archive/old.md", "x");
    if (!existsSync(join(v.root, "archive"))) return;
    const before = v.read(wait), head = v.head();
    assert.equal(v.run(["reject", wait, "--reason", "no"]).json.error?.code, "path");
    assert.deepEqual([v.read(wait), v.head()], [before, head]);
    const old = "inbox/2026-01-01-o.md"; v.put(old, before.replace(/at: "20\d\d/, 'at: "2020').replace("title: N", "title: O")); const text = v.read(old);
    assert.equal(v.ok(["clean", "--apply"]).clean.moves[0].moved, false); assert.equal(v.read(old), text);
  },
  "P2 a runbook that nobody uses any more can go, without the check of somebody else"(v) {
    const said = "verified: { by: agent/old, at: 2026-01-01T00:00:00Z, ran: all }\n";
    v.ok(["write", "topics/r.md", "--file", "-"], book("stable", said));
    const next = book("deprecated", said);
    assert.equal(v.accept(v.suggest("topics/r.md", next)).json.written?.trust, "unverified");
    assert.equal(v.accept(v.suggest("topics/r.md", next + "x\n"), "--by", "agent/x").json.written?.trust, "unverified");
  },
  "P2 an accent typed in the other Unicode form finds its page"(v) {
    v.put("sources/caf\u00e9.md", page("Source", "C", "x"));
    if (existsSync(join(v.root, "sources/cafe\u0301.md"))) assert.equal(v.run(["show", "sources/cafe\u0301.md"]).json.ok, true);
  },
  "P1 a very old date is only an old date"(v) {
    v.put("topics/o.md", page("Topic", "O", "x").replace("2026-12-25T", "1700-01-01T"));
    v.put("inbox/2026-01-01-o.md", page("Topic", "O2", "x", 'suggested: { to: "topics/o2.md", base: "none", at: "1700-01-01T00:00:00Z" }\n'));
    assert.ok(v.ok(["show", "topics/o.md"]).page.age_days > 100000);
    assert.ok(v.ok(["inbox"]).suggestions[0].age_days > 100000); assert.equal(v.ok(["clean"]).clean.moves.length, 1);
  },
  "P1 a page without a status counts as stable"(v) {
    v.ok(["write", "topics/s.md", "--file", "-"], page("Topic", "Plain", "walnut").replace("status: stable\n", ""));
    assert.equal(v.ok(["find", "walnut", "--status", "stable"]).result.total, 1); assert.equal(v.ok(["find", "walnut", "--status", "draft"]).result.total, 0);
  },
  "P1 an open merge is an error, and an approval ends with a change by hand"(v) {
    const wait = v.suggest("topics/d.md", page("Decision", "D", "We take A."));
    assert.equal(v.accept(wait, "--owner").json.written.trust, "owner-reviewed");
    assert.equal(v.ok(["show", "topics/d.md"]).page.trust, "owner-reviewed");
    const good = v.read("topics/d.md"), rules = () => v.run(["check"]).json.report.problems.map((p) => p.rule + " " + p.level).filter((r) => !/^(link.orphan|index.stale)/.test(r));
    assert.deepEqual(rules(), []);
    v.put("topics/d.md", good.replace("We take A.", "We take B."));
    assert.equal(v.ok(["show", "topics/d.md"]).page.trust, "changed-since-check");
    assert.deepEqual(rules(), ["header.outdated warning"]);
    assert.equal(v.run(["write", "topics/d.md", "--file", "-", "--expect", v.digest("topics/d.md")], page("Topic", "D", "x")).json.error?.code, "owner");
    v.put("topics/d.md", good.replace("We take A.", "<<<<<<< HEAD\nWe take A.\n=======\nWe take B.\n>>>>>>> theirs"));
    assert.deepEqual(rules(), ["git.conflict error", "header.outdated warning"]);
    assert.ok(v.ok(["find", "take"]).result.matches[0].notes.some((n) => /could not merge/.test(n)));
    assert.equal(v.run(["write", "topics/m.md", "--file", "-"], v.read("topics/d.md").replace(/verified:.*\n/, "").replace("Decision", "Topic")).json.error?.code, "invalid");
  },
  "P1 line ends of Windows stay as they are, and the page is read like any other"(v) {
    const crlf = (text) => text.replaceAll("\n", "\r\n"), sum = (text) => "sha256:" + createHash("sha256").update(text).digest("hex");
    const text = crlf(page("Topic", "C", "See [me](c.md).\n\n## Part\n\nwalnut"));
    assert.equal(v.ok(["write", "topics/c.md", "--file", "-"], text).written.digest, sum(text)); assert.equal(v.read("topics/c.md"), text);
    const seen = v.ok(["show", "topics/c.md"]).page; assert.deepEqual([seen.title, seen.digest], ["C", sum(text)]);
    assert.equal(v.ok(["show", "topics/c.md", "--section", "part"]).page.markdown, "## Part\r\n\r\nwalnut\r\n");
    const next = text.replace("walnut", "hazel"), done = v.accept(v.suggest("topics/c.md", next), "--owner").json.written; assert.equal(done.trust, "owner-reviewed");
    assert.equal(v.ok(["show", "topics/c.md"]).page.trust, "owner-reviewed"); assert.match(v.read("topics/c.md"), /\r\nhazel\r\n$/);
    assert.equal(v.run(["write", "topics/c.md", "--file", "-", "--expect", v.digest("topics/c.md")], text).json.error?.code, "owner");
    v.put("topics/m.md", crlf(page("Topic", "M", "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x")));
    assert.ok(v.run(["check"]).json.report.problems.some((p) => p.path === "topics/m.md" && p.rule === "git.conflict"));
  },
  "P1 a change of many pages goes into Git, also when the names are too long for one command"(v) {
    const long = "a-name-that-makes-the-command-for-git-long-because-it-goes-on-and-on-and-on-until-it-is-over", n = 260;
    for (let i = 0; i < n; i++) v.put("topics/" + long + "-" + i + ".md", page("Topic", "Old " + i, "x", "", "deprecated"));
    const moves = v.ok(["clean", "--apply"]).clean; assert.deepEqual([moves.moves.filter((m) => m.moved).length, moves.warnings], [n, []]);
    assert.deepEqual(v.dirty(), []); assert.equal(v.git("ls-files", "--", "archive").trim().split("\n").length, n);
    assert.match(v.git("log", "-1", "--format=%B"), /^wiki: clean\n\nBy: /);
  },
  "patterns lists live pages, and match reads a relative gitdir"(v) {
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x", 'applies_to: ["real:src/**"]\n'));
    v.put("topics/old.md", page("Topic", "Old", "x", 'applies_to: ["real:x"]\n', "deprecated"));
    v.suggest("topics/w.md", page("Topic", "W", "x"));
    const repo = join(v.base, "folder"), tree = join(v.base, "deep/tree");
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=e", "-c", "user.email=e@example.com", ...a], { stdio: "pipe" });
    mkdirSync(join(repo, "src"), { recursive: true }); git("init", "-q"); git("remote", "add", "origin", "https://github.com/o/real.git"); git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", tree);
    rmSync(join(tree, ".git")); // Git for Windows hides it, and Node does not write over a hidden file
    writeFileSync(join(tree, ".git"), "gitdir: ../../folder/.git/worktrees/tree\n");
    mkdirSync(join(tree, "src")); writeFileSync(join(tree, "src/a.ts"), "1");
    assert.equal(v.run(["match", join(tree, "src/a.ts")]).text, "A (topics/a.md)\n");
    assert.deepEqual(v.ok(["patterns"]).pages, [{ path: "topics/a.md", title: "A", applies_to: ["real:src/**"] }]);
  },
  "match finds a repository whose folder ends in a backslash"(v) {
    if (windows) return; // there it separates two folders
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x", 'applies_to: ["real:src/**"]\n'));
    const repo = join(v.base, "odd\\"); mkdirSync(join(repo, "src"), { recursive: true }); execFileSync("git", ["-C", repo, "init", "-q"]); execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/o/real.git"]);
    assert.equal(v.run(["match", join(repo, "src/a.ts")]).text, "A (topics/a.md)\n");
  },
};

let failed = 0;
for (const [name, check] of Object.entries(cases)) {
  const v = new Vault();
  try { check(v); console.log("ok " + name); }
  catch (e) { failed++; console.log("FAILED " + name + "\n    " + String(e.message).split("\n").slice(0, 12).join("\n    ").slice(0, 700)); }
  finally { rmSync(v.base, { recursive: true, force: true, maxRetries: 20 }); }
}
process.exitCode = failed ? 1 : 0;
