// The first steps of a new user, and two people who share a wiki, as real processes in empty folders.
// Usage: node test/start.mjs <path of the wiki program>
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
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
  "[[links]] count in show and check, by name, by path and with a doubt"(h) {
    h.ok("", ["init", "v", "--rules", "simple"]);
    h.put("v/Home.md", "[[lake trip#Day 1|our trip]] ![[lake.png]] [[a/Twin]] [[Twin]] [[Gone]] ![[gone.png]] [[#here]] [[Home]] `[[Code]]`\n");
    h.put("v/Places/Lake Trip.md", "[[../Home]] [[./b]]\n"); h.put("v/Places/b.md", "x\n"); h.put("v/assets/lake.png", "x"); h.put("v/a/Twin.md", "x\n"); h.put("v/b/twin.md", "x\n");
    const show = (p) => { const { page } = h.ok("v", ["show", p]); return [page.links.map((l) => l.path), page.backlinks.map((l) => l.path)]; };
    assert.deepEqual(show("Home.md"), [["Places/Lake Trip.md", "a/Twin.md", "assets/lake.png", "b/twin.md"], ["Places/Lake Trip.md"]]);
    assert.deepEqual(show("Places/Lake Trip.md"), [["Home.md", "Places/b.md"], ["Home.md"]]); assert.deepEqual(show("b/twin.md")[1], ["Home.md"]);
    const { report } = h.ok("v", ["check"]); assert.equal(report.errors, 0);
    assert.deepEqual(report.problems.filter((p) => p.rule.startsWith("link.")).map((p) => [p.path, p.rule, p.level, p.message.match(/\[\[(?!links).*?\]\]/g).join()]).sort(), [["Home.md", "link.missing", "warning", "[[Gone]],[[gone.png]]"], ["Home.md", "link.unclear", "warning", "[[Twin]]"]]);
    // A move writes the path where the bare name would be a doubt, and refuses where it is one already.
    const move = (from, to) => h.run("v", ["move", from, to, "--expect", h.seen("v", from)[0]]);
    assert.equal(move("a/Twin.md", "a/Other.md").json.error?.code, "invalid"); h.put("v/Home.md", "[[lake trip]] [[a/Twin]]\n");
    assert.equal(move("a/Twin.md", "c/Lake Trip.md").json.ok, true); assert.equal(h.read("v/Home.md"), "[[Places/Lake Trip|lake trip]] [[c/Lake Trip|a/Twin]]\n");
  },
  "the skill is in the program, and an installation replaces nothing that a person made"(h) {
    const from = fileURLToPath(new URL("../../skills/wiki/", import.meta.url)), files = readdirSync(from, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => join(e.parentPath ?? e.path, e.name).slice(from.length).replaceAll("\\", "/")).sort();
    const text = (name) => readFileSync(join(from, name), "utf8").replaceAll("\r\n", "\n"), run = (...args) => h.run("", ["skill", ...args]);
    assert.equal(run("--list").text, files.join("\n") + "\n"); assert.deepEqual(run("--list", "--json").json.files, files);
    assert.equal(run().text, text("SKILL.md")); for (const f of files) assert.equal(run(f).text, text(f), "run node skill.mjs: " + f); assert.equal(run("--json").json.skill.text, text("SKILL.md"));
    assert.equal(run("none.md").json.error.code, "not_found"); for (const args of [["--to", "x"], ["--replace"], ["--list", "--install"], ["SKILL.md", "--install"]]) assert.equal(run(...args).code, 2, args.join());
    const install = (...more) => { const r = run("--install", ...more); assert.equal(r.json.ok, true, r.text); return r.json.installed.map((p) => p.state); }, refused = (says) => { const r = run("--install"); assert.equal(r.json.error?.code, "exists", r.text); assert.match(r.json.error.message, says); assert.match(r.json.error.message, /--replace/); };
    const shared = ".agents/skills/wiki", claude = ".claude/skills/wiki", main = shared + "/SKILL.md", has = (dir) => { for (const f of files) assert.equal(h.read(dir + "/" + f), text(f)); };
    assert.deepEqual(install(), ["new", "new"]); has(shared); has(claude); assert.deepEqual(install(), ["unchanged", "unchanged"]);
    h.ok("", ["init", "w"]); const old = () => h.ok("w", ["check"]).report.problems.filter((p) => p.rule === "skill.version"); assert.deepEqual(old(), []);
    // Another version of the program wrote these files.
    const note = join(shared, ".wiki-skill.json"), sum = (s) => "sha256:" + createHash("sha256").update(s).digest("hex");
    h.put(main, "older\n"); h.put(shared + "/gone.md", "older too\n"); h.put(note, JSON.stringify({ version: "0.0.9", files: [{ path: "SKILL.md", digest: sum("older\n") }, { path: "gone.md", digest: sum("older too\n") }] }));
    assert.equal(old().length, 1); assert.match(old()[0].message, /0\.0\.9.*skill --install/); assert.equal(h.run("w", ["find", "x"]).json.problems.length, 0);
    assert.deepEqual(install(), ["updated", "unchanged"]); has(shared); assert.ok(!existsSync(join(h.dir, shared, "gone.md"))); assert.deepEqual(old(), []);
    // A changed file, a file more, and a skill that a person made. A refusal writes nothing anywhere.
    h.put(main, "mine\n"); rmSync(join(h.dir, claude), { recursive: true }); refused(/SKILL\.md was changed/); assert.equal(h.read(main), "mine\n"); assert.ok(!existsSync(join(h.dir, claude)));
    const r = run("--install", "--replace").json.installed; assert.deepEqual(r.map((p) => p.state), ["replaced", "new"]); assert.equal(readFileSync(join(r[0].kept, "SKILL.md"), "utf8"), "mine\n"); assert.equal(dirname(r[0].kept), realpathSync(join(h.dir, ".agents"))); has(shared);
    h.put(shared + "/notes.md", "mine\n"); refused(/notes\.md is not from this program/); rmSync(join(h.dir, shared, "notes.md"));
    rmSync(join(h.dir, claude), { recursive: true }); h.put(claude, "a file\n"); refused(/no folder/); rmSync(join(h.dir, claude));
    const link = (to) => { rmSync(join(h.dir, claude), { recursive: true, force: true }); symlinkSync(to, join(h.dir, claude), windows ? "junction" : "dir"); };
    link(join(h.dir, shared)); assert.deepEqual(install(), ["unchanged", "linked"]);
    h.put("own/SKILL.md", "mine\n"); link(join(h.dir, "own")); refused(/is a link/); assert.deepEqual(install("--replace"), ["unchanged", "replaced"]); assert.equal(h.read("own/SKILL.md"), "mine\n"); has(claude);
    // Files without the note, as after a crash or a copy by hand, count when they are the same.
    rmSync(join(h.dir, note)); assert.deepEqual(install(), ["updated", "unchanged"]);
    assert.deepEqual(install("--to", join(h.dir, "else where")), ["new"]); has("else where/wiki");
  },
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
    assert.deepEqual(started.warnings, []);
    for (const [path, text] of Object.entries(notes)) if (path !== ".gitignore") assert.equal(h.read("v/" + path), text, path);
    assert.match(h.read("v/.gitignore"), /^secret\.txt\n[^]*\/runbooks\.md\n/); assert.doesNotMatch(h.read("v/.gitignore"), /^\/index\.md$/m);
    // The state of the windows in Obsidian changes all day, and its settings are the user's to share.
    h.put("v/.obsidian/workspace.json", "{}"); h.put("v/.obsidian/workspace-mobile.json", "{}"); const waits = h.git("v", "status", "--porcelain", "--untracked-files=all"); assert.match(waits, /\.obsidian\/app\.json/); assert.doesNotMatch(waits, /workspace/);
    h.put("caps/Index.md", "# Mine\n"); assert.deepEqual(h.ok("", ["init", "caps"]).started.warnings, []); assert.doesNotMatch(h.read("caps/.gitignore"), /^\/index\.md$/m); assert.equal(h.read("caps/Index.md"), "# Mine\n");
    const { report } = h.ok("v", ["check"]);
    assert.deepEqual([report.pages, report.errors, report.problems.map((p) => p.rule)], [4, 0, ["index.handmade"]], JSON.stringify(report.problems));
    const hit = h.ok("v", ["find", "cold"]).result.matches[0];
    assert.deepEqual([hit.path, hit.title], ["Places/Lake (1).md", "Lake (1)"]);
    assert.deepEqual(h.ok("v", ["show", "Places/Lake (1).md"]).page.backlinks.map((b) => b.path), ["Day 1.md"]);
    assert.equal(h.ok("v", ["new", "Boats", "--text", "Red ones."]).written.path, "topics/boats.md");
    assert.equal(h.ok("v", ["new", "My taste", "--personal"]).written.status, "stable");
    const seen = h.ok("v", ["show", "Day 2.md"]).page;
    h.ok("v", ["write", "Day 2.md", "--file", "-", "--expect", seen.digest], "Sun at last.\n");
    assert.equal(h.read("v/Day 2.md"), "---\ntags: travel\nstatus: done\n---\nSun at last.\n");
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
  "without a name the commands take the default wiki, and init writes it once"(h) {
    // Windows has two names for a folder, such as RUNNER~1, so the folders are compared and not their names.
    const file = ".config/wiki/vault", at = (name) => realpathSync.native(join(h.dir, name)), is = (path, name) => realpathSync.native(path) === at(name), told = (name, where = file) => /^[^\n]+\n$/.test(h.read(where)) && is(h.read(where).trimEnd(), name);
    const one = h.ok("", ["init", "one"]).started; assert.deepEqual([one.default.written, is(one.default.vault, "one"), told("one")], [true, true, true]);
    const two = h.ok("", ["init", "two"]).started; assert.deepEqual([two.default.written, is(two.default.vault, "one"), told("one")], [false, true, true]);
    h.ok("", ["new", "In one", "--about", "x"]); h.ok("two", ["new", "In two", "--about", "x"]); assert.ok(existsSync(join(h.dir, "one/topics/in-one.md")) && existsSync(join(h.dir, "two/topics/in-two.md")));
    assert.equal(h.ok("two", ["find", "one two", "--vault", at("one")]).result.matches[0].title, "In one");
    assert.match(h.run("", ["init", "three", "--plain"]).text, /The default wiki stays .*one\. Choose this one with: wiki init .*three.* --default[^]*wiki --vault .*three.* new /);
    // A wiki that exists only becomes the default. Its files stay.
    const head = h.git("two", "rev-parse", "HEAD"), again = h.ok("", ["init", "two", "--default"]).started; assert.deepEqual([again.default.written, again.created, again.rules, told("two"), h.git("two", "rev-parse", "HEAD")], [true, [], "strict", true, head]);
    assert.equal(h.run("", ["init", "two", "--default", "--rules", "simple"]).json.error.code, "exists");
    assert.ok(told("two")); h.ok("one", ["init", "four"]); assert.ok(told("two"));
    const own = { XDG_CONFIG_HOME: join(h.dir, "own") }; assert.match(h.run("", ["find", "x"], "", own).json.error.message, /WIKI_VAULT/); assert.equal(h.run("one", ["init", "five"], "", own).json.started.default.written, false); assert.ok(!existsSync(join(h.dir, "own")));
    assert.equal(h.run("", ["init", "six"], "", own).json.started.default.written, true); assert.ok(told("six", "own/wiki/vault")); assert.ok(told("two"));
    // A file from an editor of Windows is fine. A path that is no wiki, two lines or half a path are named with the file.
    h.put(file, "\ufeff" + at("one") + "\r\n"); assert.equal(h.ok("", ["find", "one"]).result.total, 1);
    for (const [text, says] of [[join(h.dir, "gone"), /there is no wiki.*--default/], [h.dir, /there is no wiki/], ["one", /full path/], ["", /full path/], [at("one") + "\n" + at("two"), /one line/]]) { h.put(file, text); const r = h.run("", ["find", "x"]); assert.equal(r.json.error?.code, "settings", text); assert.match(r.json.error.message, says); assert.ok(r.json.error.message.includes("vault")); }
    assert.equal(h.ok("two", ["find", "two"]).result.total, 1); h.ok("", ["init", "one", "--default"]); assert.ok(told("one"));
    // A place that takes no file does not stop the new wiki.
    rmSync(join(h.dir, ".config"), { recursive: true }); h.put(".config", "x"); assert.ok(h.ok("", ["init", "seven"]).started.warnings.some((w) => w.rule === "default.unwritten")); assert.ok(existsSync(join(h.dir, "seven/wiki.yaml")));
  },
  "init chooses the rules by what is in the folder, and says why"(h) {
    h.put("notes/Day 1.md", "[[Day 2]]\n"); const { started } = h.ok("", ["init", "notes"]); assert.equal(started.rules, "simple"); assert.match(started.why, /1 Markdown page already.*rules: strict/); assert.match(h.read("notes/wiki.yaml"), /^rules: simple$/m); assert.equal(h.ok("notes", ["check"]).report.errors, 0);
    h.put("said/a.md", "x\n"); assert.equal(h.ok("", ["init", "said", "--rules", "strict"]).started.rules, "strict"); h.put("empty/photo.jpg", "x"); const none = h.ok("", ["init", "empty"]).started; assert.deepEqual([none.rules, none.why], ["strict", undefined]);
    // An older wiki without the settings file has the strict rules, and keeps them.
    h.put("older/projects/shop/shop.md", "---\ntype: Project\ntitle: Shop\n---\nx\n"); assert.equal(h.ok("", ["init", "older"]).started.rules, "strict");
    const no = h.run("", ["init", "notes", "--rules", "strict"]).json.error; assert.equal(no.code, "exists"); assert.match(no.message, /simple rules.*"rules: strict" in .*wiki\.yaml/);
  },
  "init warns when Git makes up a name"(h) {
    assert.ok(!h.ok("", ["init", "w"]).started.warnings.some((w) => w.rule === "git.name"));
    const bare = new Home(false);
    try {
      const env = { GIT_CONFIG_NOSYSTEM: "1" }, rules = (more) => bare.run("", ["init", "w" + Object.keys(more).length], "", { ...env, ...more }).json.started.warnings.map((w) => w.rule);
      // Where Git finds no name at all, it refuses the commit, and that warning names the commands too.
      assert.ok(["git.name", "git.commit"].includes(rules({})[0])); assert.deepEqual(rules({ GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.com" }), []);
    } finally { rmSync(bare.dir, { recursive: true, force: true, maxRetries: 20 }); }
  },
  "help explains one command, and lists all as data"(h) {
    const all = h.ok("", ["help", "--json"]), named = (name) => all.commands.find((c) => c.name === name), flag = (name, option) => named(name).options.find((o) => o.name === option);
    assert.deepEqual([flag("accept", "--expect").required, flag("accept", "--expect").value, flag("accept", "--owner").value, flag("new", "--source").repeat, flag("new", "--tags").repeat, named("show").argument_required], [true, "DIGEST", "", true, false, true]);
    for (const { name, options, example } of all.commands) {
      const text = h.run("", ["help", name]); assert.equal(text.code, 0); assert.equal(h.run("", [name, "--help"]).text, text.text); assert.ok(text.text.startsWith("wiki " + name) && text.text.includes("\nExample:\n  " + example + "\n")); assert.deepEqual(h.ok("", [name, "--help", "--json"]).commands.map((c) => c.name), [name]);
      for (const o of options) assert.ok(text.text.includes(o.name) && o.meaning && !/\n/.test(o.meaning), name + o.name);
      // The parser takes what the list says: every option, and a second one only where the list allows it.
      const word = named(name).argument_required ? ["x", ...(named(name).second_argument ? ["y"] : [])] : [], call = (...more) => h.run("", [name, ...word, ...more, "--vault", join(h.dir, "none")]).json.error?.message ?? "";
      for (const o of options.filter((o) => name !== "init" && name !== "skill")) { const one = o.value ? [o.name, "x"] : [o.name], rest = options.filter((r) => r.required && r !== o).flatMap((r) => [r.name, "x"]); assert.match(call(...one, ...rest), /There is no folder/, name + one); if (o.value) (o.repeat ? assert.match : assert.doesNotMatch)(call(...one, ...one, ...rest), /There is no folder/, name + one); if (o.required) assert.match(call(...rest), new RegExp("needs " + o.name)); }
    }
    h.ok("", ["init", "w"]); h.put("text.md", "x\n"); h.put("page.md", "x\n");
    for (const { name, example } of all.commands) if (name !== "init") { const args = example.match(/"[^"]*"|\S+/g).slice(1).map((a) => a.replace(/^"|"$/g, "")), r = h.run("w", args); assert.notEqual(r.code, 2, example + r.text); }
    assert.match(h.run("", ["--version"]).text, /^wiki \d+\.\d+\.\d+\n$/); assert.equal(h.run("", ["--help"]).text, h.run("", ["help"]).text);
    for (const [args, near] of [[["shwo"], "show"], [["help", "acept"], "accept"], [["new", "x", "--tag", "a"], "--tags"], [["write", "x", "--fiel", "a"], "--file"], [["suggest", "x", "--body", "a"], "--about, --status"], [["new", "x", "--body", "a"], "--text"], [["accept", "x", "--owner-says", "a"], "--owner-said"], [["show", "x", "--tags", "a"], "--section"], [["find", "x", "--limit=3"], "--limit N"]]) { const r = h.run("", args); assert.equal(r.code, 2); assert.ok(r.json.error.message.includes(near), args + r.text); }
  },
  "new fills the lists of the header, and can suggest"(h) {
    h.ok("", ["init", "w"]); const more = ["--about", "x", "--source", "https://example.com", "--by", "agent/x"];
    const { written } = h.ok("w", ["new", "Port", ...more, "--text", "Run lsof.", "--tags", "net, mac", "--asked-as", "who: listens", "--asked-as", "port taken", "--applies-to", "shop:src/**"]);
    assert.deepEqual([written.path, written.trust], ["topics/port.md", "unverified"]); assert.match(h.read("w/topics/port.md"), /tags: \["net", "mac"\]\nasked_as: \["who: listens", "port taken"\]\napplies_to: \["shop:src\/\*\*"\]\ngenerated: /); assert.equal(h.run("w", ["match", "shop:src/a.ts"]).text, "Port (topics/port.md)\n");
    const wait = h.ok("w", ["new", "Use trains", "--type", "decision", ...more, "--text", "We do.", "--suggest"]).written; assert.match(wait.path, /^inbox\//); assert.ok(!existsSync(join(h.dir, "w/topics/use-trains.md"))); const [one] = h.ok("w", ["inbox"]).suggestions; assert.deepEqual([one.target, one.by, one.change], ["topics/use-trains.md", "agent/x", "new"]);
    assert.equal(h.run("w", ["new", "Use trains", "--type", "decision", ...more, "--text", "We do.", "--suggest"]).json.error.code, "exists"); assert.equal(h.run("w", ["new", "Port", ...more, "--suggest"]).json.error.code, "conflict");
    const book = h.run("w", ["new", "Mix", "--type", "runbook", ...more, "--text", "Run 6 minutes"]).json.error; assert.deepEqual([book.code, book.problems[0].rule], ["invalid", "runbook.headings"]); assert.match(book.message, /## When to use\n## Before you start\n## Steps\n## Check\n## If it fails\n## Undo/);
    // The start page shows the runbooks only when there are some.
    assert.doesNotMatch(h.read("w/index.md"), /[Rr]unbook/); h.ok("w", ["new", "Mix", "--type", "runbook", ...more]); assert.match(h.read("w/index.md"), /\(runbooks\.md\)/);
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
