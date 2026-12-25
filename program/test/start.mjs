// The first steps of a new user, and two people who share a wiki, as real processes in empty folders.
// Usage: node test/start.mjs <path of the wiki program>
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import { windows } from "./system.mjs";

const program = resolve(process.argv[2] ?? "");

class Home {
  constructor(name = true) {
    this.dir = mkdtempSync(join(tmpdir(), "wiki-start-"));
    if (name) writeFileSync(join(this.dir, ".gitconfig"), "[user]\n\tname = Someone\n\temail = someone@example.com\n[init]\n\tdefaultBranch = main\n");
  }
  run(root, args, input = "", more = {}) {
    const r = spawnSync(program, args, { cwd: this.dir, env: { PATH: process.env.PATH, HOME: this.dir, USER: "someone", ...(root ? { WIKI_VAULT: join(this.dir, root) } : {}), ...more }, input, encoding: "utf8" });
    let json; try { json = JSON.parse(r.stdout); } catch { json = {}; }
    return { code: r.status, text: r.stdout, error: r.stderr, json };
  }
  ok(root, args, input) { const r = this.run(root, args, input); assert.equal(r.json.ok, true, args.join(" ") + ": " + r.text + r.error); return r.json; }
  git(root, ...args) { return execFileSync("git", ["-C", join(this.dir, root), ...args], { encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, HOME: this.dir } }); }
  put(path, text) { mkdirSync(dirname(join(this.dir, path)), { recursive: true }); writeFileSync(join(this.dir, path), text); }
  read(path) { return readFileSync(join(this.dir, path), "utf8"); }
  clone(from, to, ...set) { execFileSync("git", ["clone", "-q", ...set.flatMap((s) => ["-c", s]), join(this.dir, from), join(this.dir, to)], { stdio: "pipe", env: { PATH: process.env.PATH, HOME: this.dir } }); }
  decision(title) { return "---\ntype: Decision\ntitle: " + title + "\ndescription: About it\nstatus: stable\nsources:\n  - resource: https://example.com\ngenerated: { by: agent/x, at: 2026-12-25T00:00:00Z }\n---\nWe do it.\n"; }
  seen(root, path) { const { page } = this.ok(root, ["show", path]); return [page.digest, page.trust]; }
  /** Accepts what waits, as the owner. */
  accept(root, path) { const { written } = this.ok(root, ["accept", path, "--owner", "--expect", this.seen(root, path)[0]]); assert.equal(written.trust, "owner-reviewed"); return written; }
  /** Makes a page that the owner approves, without a warning, and returns its digest. */
  approve(root, title) {
    const { written } = this.ok(root, ["suggest", "topics/" + title.toLowerCase().replaceAll(" ", "-") + ".md", "--file", "-"], this.decision(title));
    const done = this.accept(root, written.path); assert.deepEqual(done.warnings, []); return done.digest;
  }
  /** The rules that check finds broken, without those about links and lists. */
  rules(root) { return this.ok(root, ["check"]).report.problems.map((p) => p.rule).filter((r) => r !== "link.orphan" && r !== "index.stale" && r !== "header.outdated" && r !== "page.similar"); }
}

const cases = {
  "init makes a wiki in an empty folder, and new fills it"(h) {
    const { started } = h.ok("", ["init", "my notes"]);
    assert.deepEqual([started.rules, started.git, started.warnings, started.created], ["strict", true, [], [".gitignore", ".gitattributes", "wiki.yaml"]]);
    assert.match(started.export, windows ? /^setx WIKI_VAULT '[A-Z]:\\.*\\my notes'$/ : /^export WIKI_VAULT='.*my notes'$/);
    assert.equal(h.git("my notes", "status", "--porcelain", "--untracked-files=all"), "");
    assert.equal(h.run("", ["init", "my notes"]).json.error.code, "exists");
    const w = "my notes";
    assert.match(h.run(w, ["new", "Port taken"]).json.error.message, /--about/);
    assert.equal(h.ok(w, ["new", "Port taken", "--about", "Find the program on a port", "--text", "Run lsof."]).written.path, "topics/port-taken.md");
    assert.match(h.run(w, ["new", "Port taken", "--about", "x"]).json.error.message, /already a page/);
    assert.match(h.run(w, ["new", "Fees", "--about", "x", "--project", "shop"]).json.error.message, /new "Its name" --type Project --name shop/);
    h.ok(w, ["new", "Shop", "--type", "project", "--about", "The web shop"]);
    assert.match(h.read(w + "/" + h.ok(w, ["new", "Fees", "--about", "How fees work", "--project", "shop", "--source", "https://example.com/fees"]).written.path), /Part of \[Shop\]\(shop\.md\)/);
    assert.equal(h.ok(w, ["new", "Free the port", "--type", "runbook", "--about", "x", "--project", "shop"]).written.status, "draft");
    assert.equal(h.ok(w, ["new", "My taste", "--personal", "--about", "x"]).written.status, "draft");
    assert.equal(h.ok(w, ["new", "Use trains", "--type", "decision", "--about", "x"]).written.status, "draft");
    assert.match(h.run(w, ["new", "By an agent", "--about", "x", "--by", "agent/x"]).json.error.message, /--source/);
    const { report } = h.ok(w, ["check"]);
    assert.equal(report.errors, 0, JSON.stringify(report.problems));
    assert.equal(h.ok(w, ["find", "port"]).result.matches.length, 2);
    assert.equal(h.git(w, "status", "--porcelain", "--untracked-files=all"), "");
    assert.match(h.read(w + "/index.md"), /topics\/port-taken\.md/);
  },
  "a folder that is no wiki, a missing folder and a wrong setting say what to do"(h) {
    h.put("plain/a.md", "text");
    assert.match(h.run("plain", ["find", "x"]).json.error.message, /not a wiki yet.*wiki init/);
    assert.match(h.run("nowhere", ["find", "x"]).json.error.message, /no folder.*wiki init/);
    assert.match(h.run("", ["find", "x"]).json.error.message, /WIKI_VAULT/);
    h.ok("", ["init", "w"]); h.put("w/wiki.yaml", "rules: loose\n");
    assert.match(h.run("w", ["find", "x"]).json.error.message, /strict or simple/);
    assert.equal(h.run("", ["init", "x", "--rules", "loose"]).code, 2);
    assert.ok(!existsSync(join(h.dir, "x")));
  },
  "a folder of notes becomes a wiki with the simple rules and keeps every file"(h) {
    const notes = { "Day 1.md": "# Day 1\n\nWe saw [the lake](Places/Lake%20%281%29.md) and [[Day 2]].\n", "Day 2.md": "---\ntags: travel\nstatus: done\n---\nRain all day.\n",
      "Places/Lake (1).md": "Deep and cold.\n", "index.md": "# My own start page\n", ".obsidian/app.json": "{}", ".gitignore": "secret.txt" };
    for (const [path, text] of Object.entries(notes)) h.put("v/" + path, text);
    const { started } = h.ok("", ["init", "v", "--rules", "simple"]);
    assert.deepEqual(started.warnings.map((w) => w.rule), ["index.handmade"]);
    for (const [path, text] of Object.entries(notes)) if (path !== ".gitignore") assert.equal(h.read("v/" + path), text, path);
    assert.match(h.read("v/.gitignore"), /^secret\.txt\n[^]*\/runbooks\.md\n/); assert.doesNotMatch(h.read("v/.gitignore"), /^\/index\.md$/m);
    const { report } = h.ok("v", ["check"]);
    assert.deepEqual([report.pages, report.errors, report.problems.map((p) => p.rule)], [3, 0, ["index.handmade"]], JSON.stringify(report.problems));
    const hit = h.ok("v", ["find", "cold"]).result.matches[0];
    assert.deepEqual([hit.path, hit.title], ["Places/Lake (1).md", "Lake (1)"]);
    assert.deepEqual(h.ok("v", ["show", "Places/Lake (1).md"]).page.backlinks.map((b) => b.path), ["Day 1.md"]);
    assert.equal(h.ok("v", ["new", "Boats", "--text", "Red ones."]).written.path, "topics/boats.md");
    assert.equal(h.ok("v", ["new", "My taste", "--personal"]).written.status, "stable");
    const seen = h.ok("v", ["show", "Day 2.md"]).page;
    h.ok("v", ["write", "Day 2.md", "--file", "-", "--expect", seen.digest], "Sun at last.\n");
    assert.equal(h.read("v/Day 2.md"), "Sun at last.\n");
    assert.match(h.git("v", "log", "-p", "--", "Day 2.md"), /-Rain all day/);
    for (const bad of ["<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n", "---\na: b: c\n---\nx\n"]) assert.equal(h.run("v", ["write", "bad.md", "--file", "-"], bad).json.error.code, "invalid");
    for (const path of ["inbox/a.md", "archive/a.md", "../a.md", ".git/a.md", "index.md"]) assert.equal(h.run("v", ["write", path, "--file", "-"], "x\n").json.ok, false, path);
  },
  "the simple rules hold for every command"(h) {
    h.put("v/.trash/gone.md", "walnut in the trash\n"); h.put("v/guide/index.md", "walnut in the guide, see [[Old Song|a song]]\n"); h.put("v/log.md", "walnut in the log\n");
    h.put("v/Links.md", "[a](obsidian://open?vault=x) [b](tel:123) [c](/Places/Lake.md)\n"); h.put("v/Old Song.md", "---\nstatus: deprecated\n---\nla\n"); h.put("v/inbox/idea.md", "An idea.\n");
    h.ok("", ["init", "v", "--rules", "simple"]);
    assert.deepEqual(h.ok("v", ["find", "walnut"]).result.matches.map((m) => m.path).sort(), ["guide/index.md", "log.md"]);
    const { report } = h.ok("v", ["check"]); assert.deepEqual([report.errors, report.problems.filter((p) => p.rule === "link.bad").length], [0, 3], JSON.stringify(report.problems));
    const plain = "A plain note.\n\n---\n\nWith a line.\n", wait = h.ok("v", ["suggest", "Plain.md", "--file", "-"], plain).written.path;
    const digest = () => h.ok("v", ["show", wait]).page.digest;
    assert.equal(h.run("v", ["suggest", "Plain.md", "--file", "-"], plain).json.error.code, "exists");
    h.put("v/notes/sub/old.md", "---\nstatus: deprecated\n---\nla\n"); h.put("v/names it.md", "[[sub/old]]\n"); h.put("v/way/index.md", "---\nstatus: deprecated\n---\nhazel\n");
    const moves = h.ok("v", ["clean", "--apply"]).clean.moves; assert.deepEqual(moves.map((m) => [m.path, m.moved]), [["Old Song.md", false], ["notes/sub/old.md", false], ["way/index.md", true]]);
    assert.equal(h.ok("v", ["find", "hazel", "--archive"]).result.total, 1);
    h.ok("v", ["accept", wait, "--expect", digest()]); assert.equal(h.read("v/Plain.md"), plain);
    h.ok("v", ["suggest", "Plain.md", "--file", "-", "--expect", h.ok("v", ["show", "Plain.md"]).page.digest], "Better.\n");
    assert.equal(h.ok("v", ["accept", wait, "--expect", digest(), "--owner"]).written.trust, "owner-reviewed");
    assert.match(h.read("v/Plain.md"), /^---\nverified: .*\n---\nBetter\.\n$/); assert.equal(h.ok("v", ["show", "Plain.md"]).page.trust, "owner-reviewed");
    const [move] = moves; assert.match(move.blocked, /guide\/index\.md/);
  },
  "Git without a name, and a folder inside another repository, are said and not hidden"(h) {
    const bare = new Home(false);
    try {
      const env = { GIT_CONFIG_NOSYSTEM: "1", EMAIL: "", GIT_CONFIG_COUNT: "" };
      writeFileSync(join(bare.dir, ".gitconfig"), "[user]\n\tuseConfigOnly = true\n");
      const r = bare.run("", ["init", "w"], "", env).json;
      assert.ok(r.started.warnings.some((w) => w.rule === "git.commit" && /git config --global user\.name/.test(w.message)), JSON.stringify(r));
      writeFileSync(join(bare.dir, ".gitconfig"), "[user]\n\tname = A\n\temail = a@example.com\n");
      bare.ok("w", ["new", "A", "--about", "x"]);
      assert.equal(bare.git("w", "status", "--porcelain", "--untracked-files=all"), "");
    } finally { rmSync(bare.dir, { recursive: true, force: true, maxRetries: 20 }); }
    mkdirSync(join(h.dir, "code")); h.git("code", "init", "-q");
    const { started } = h.ok("", ["init", "code/wiki"]);
    assert.deepEqual([started.git, started.warnings.map((w) => w.rule)], [false, ["git.none"]]);
    assert.ok(!existsSync(join(h.dir, "code/wiki/.git")));
  },
  "two people add pages, and Git merges them without a conflict"(h) {
    h.ok("", ["init", "one"]); h.ok("one", ["new", "Shop", "--type", "Project", "--about", "The web shop"]);
    execFileSync("git", ["clone", "-q", "--bare", join(h.dir, "one"), join(h.dir, "hub.git")]);
    execFileSync("git", ["clone", "-q", join(h.dir, "hub.git"), join(h.dir, "two")], { env: { PATH: process.env.PATH, HOME: h.dir } });
    h.git("one", "remote", "add", "origin", join(h.dir, "hub.git")); h.git("one", "fetch", "-q"); h.git("one", "branch", "-u", "origin/main");
    // A fresh copy has no lists yet, and that is no error.
    const fresh = h.ok("two", ["check"]).report;
    assert.deepEqual([fresh.errors, new Set(fresh.problems.map((p) => p.rule))], [0, new Set(["index.stale"])]);
    for (const [who, title] of [["one", "Fees"], ["two", "Returns"]]) h.ok(who, ["new", title, "--about", "About " + title, "--project", "shop"]);
    h.git("one", "push", "-q"); h.git("two", "pull", "-q", "--no-rebase", "--no-edit"); h.git("two", "push", "-q"); h.git("one", "pull", "-q", "--no-rebase", "--no-edit");
    for (const who of ["one", "two"]) {
      h.ok(who, ["index"]);
      assert.match(h.read(who + "/projects/shop/index.md"), /Fees[^]*Returns/);
      assert.equal(h.git(who, "status", "--porcelain", "--untracked-files=all"), "");
      assert.equal(h.ok(who, ["check"]).report.errors, 0);
      assert.equal(h.git(who, "ls-files", "--", "index.md", "runbooks.md", "projects/shop/index.md", ".wiki"), "");
    }
    // Somebody adds a list to Git after all: check names the command that takes it out.
    h.git("one", "add", "-f", "index.md");
    assert.match(h.ok("one", ["check"]).report.problems.find((p) => p.rule === "index.tracked").message, /git rm --cached index\.md/);
  },
  "a clone has the same line ends, whatever its Git is set to, and an approval counts in both"(h) {
    h.ok("", ["init", "one"]); assert.match(h.read("one/.gitattributes"), /^#.*\n\*\.md -text\n$/); assert.equal(h.git("one", "ls-files", "--", ".gitattributes"), ".gitattributes\n");
    const digest = h.approve("one", "Use trains");
    h.clone("one", "two", "core.autocrlf=true"); assert.deepEqual(h.seen("two", "topics/use-trains.md"), [digest, "owner-reviewed"]);
    const next = h.approve("two", "Use boats"); h.git("one", "pull", "-q", join(h.dir, "two")); assert.deepEqual(h.seen("one", "topics/use-boats.md"), [next, "owner-reviewed"]);
    for (const w of ["one", "two"]) assert.deepEqual(h.rules(w), []);
  },
  "init leaves the rules for line ends that are there, and names the line that they need"(h) {
    for (const [n, [rules, warned]] of [["* text=auto\n", 1], ["*.md text eol=crlf\n", 1], ["*.png binary\n", 1], ["*.md -text\n", 0], ["* text=auto eol=lf\n", 0]].entries()) {
      h.put("a" + n + "/.gitattributes", rules); const { warnings, created } = h.ok("", ["init", "a" + n]).started;
      assert.deepEqual([h.read("a" + n + "/.gitattributes"), created.includes(".gitattributes"), h.git("a" + n, "ls-files", "--", ".gitattributes")], [rules, false, ""]);
      assert.deepEqual(warnings.map((w) => w.rule), warned ? ["git.line_ends"] : [], rules); if (warned) assert.match(warnings[0].message, /last line of \.gitattributes.*: \*\.md -text$/);
    }
    // Pages that are in Git already keep the state that they have.
    h.put("old/a.md", "x\n"); h.git("old", "init", "-q"); h.git("old", "add", "."); h.git("old", "commit", "-qm", "x"); h.clone("old", "far", "core.autocrlf=true");
    assert.match(h.ok("", ["init", "old", "--rules", "simple"]).started.warnings.find((w) => w.rule === "git.line_ends").message, /\*\.md -text$/); assert.ok(!existsSync(join(h.dir, "old/.gitattributes")));
    assert.match(h.ok("", ["init", "far", "--rules", "simple"]).started.warnings.find((w) => w.rule === "git.line_ends").message, /a\.md has other line ends here than in Git/); assert.ok(!existsSync(join(h.dir, "far/.gitattributes")));
  },
  "check and accept name a clone with other line ends, and the clone that they advise is good"(h) {
    for (const [n, [rules, ...set]] of [["", "core.autocrlf=true"], ["", "core.autocrlf=yes"], ["* text=auto\n", "core.autocrlf=false", "core.eol=crlf"]].entries()) {
      const one = "one" + n, bad = "bad" + n, good = "good" + n, back = "back" + n; h.ok("", ["init", one]);
      if (rules) h.put(one + "/.gitattributes", rules); else h.git(one, "rm", "-q", "--ignore-unmatch", ".gitattributes");
      h.git(one, "commit", "-q", "--allow-empty", "-am", "other rules"); const digest = h.approve(one, "Use trains"), wait = h.ok(one, ["suggest", "topics/late.md", "--file", "-"], h.decision("Late")).written.path;
      h.clone(one, bad, ...set); assert.ok(h.read(bad + "/topics/use-trains.md").includes("\r\n")); assert.deepEqual(h.rules(bad), ["git.line_ends"]);
      const done = h.accept(bad, wait); assert.deepEqual(done.warnings.map((w) => [w.path, w.rule]), [["topics/late.md", "git.line_ends"]], set.join());
      const said = done.warnings[0].message.match(/git clone (.*) ADDRESS/)[1].split(" ").filter((a) => a !== "-c");
      // The warning is right: the approval does not count for others.
      h.clone(bad, good, ...said); assert.deepEqual(h.seen(good, "topics/use-trains.md"), [digest, "owner-reviewed"]); assert.equal(h.seen(good, "topics/late.md")[1], "changed-since-check");
      assert.ok(!h.rules(good).includes("git.line_ends"));
      // A page that has the same line ends in both places gives no warning, also in the bad clone.
      const own = h.approve(bad, "Use boats"); h.clone(bad, back, ...said); assert.deepEqual(h.seen(back, "topics/use-boats.md"), [own, "owner-reviewed"]);
    }
  },
  "a user name of Windows counts only on Windows"(h) {
    h.ok("", ["init", "w"]); const { written } = h.run("w", ["new", "Mine", "--about", "x"], "", { USER: "", USERNAME: "anna" }).json;
    assert.match(h.read("w/" + written.path), windows ? /person:anna/ : /person:unknown/);
  },
  "a person reads plain text, and a program gets JSON"(h) {
    assert.match(h.run("", ["init", "w", "--plain"]).text, windows ? /is a wiki now, with the strict rules[^]*setx WIKI_VAULT / : /is a wiki now, with the strict rules[^]*export WIKI_VAULT=/);
    assert.equal(h.run("w", ["new", "Lake", "--about", "Where to swim", "--text", "Cold.", "--plain"]).text, "Stored topics/lake.md\n");
    assert.match(h.run("w", ["find", "cold", "--plain"]).text, /^Lake  \(topics\/lake\.md\)\n    Topic, stable, unverified\n    Cold\.\n/);
    assert.match(h.run("w", ["show", "topics/lake.md", "--plain"]).text, /Digest sha256:[0-9a-f]{64}\n\n---\ntype: "Topic"/);
    assert.match(h.run("w", ["check", "--plain"]).text, /1 page, 0 errors, 1 warning\n$/);
    const no = h.run("w", ["show", "topics/none.md", "--plain"]);
    assert.deepEqual([no.code, no.text, no.error], [1, "", "No page at topics/none.md\n"]);
    for (const args of [["inbox"], ["clean"], ["index"], ["sync"]]) assert.doesNotMatch(h.run("w", [...args, "--plain"]).text, /^\{/);
    assert.match(h.run("", ["version"]).text, /^wiki \d+\.\d+\.\d+\n$/);
  },
};

let failed = 0;
for (const [name, check] of Object.entries(cases)) {
  const h = new Home();
  try { check(h); console.log("ok " + name); }
  catch (e) { failed++; console.log("FAILED " + name + "\n    " + String(e.stack).split("\n").slice(0, 14).join("\n    ").slice(0, 1500)); }
  finally { rmSync(h.dir, { recursive: true, force: true, maxRetries: 20 }); }
}
process.exitCode = failed ? 1 : 0;
