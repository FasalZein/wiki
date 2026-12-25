// What only Windows does: its paths, its names, files that another program keeps open, its line ends.
// Usage, on Windows: node test/windows.mjs <path of the wiki program>
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import { shellPath, windows } from "./system.mjs";

const program = resolve(process.argv[2] ?? "");
if (!windows) { console.log("This script tests Windows only."); process.exit(1); }
const page = (title, body, more = "", type = "Topic") => "---\ntype: " + type + "\ntitle: " + title + "\ndescription: About " + title + "\nstatus: stable\nsources:\n  - resource: https://example.com\ngenerated: { by: agent/writer, at: 2026-12-25T00:00:00Z }\n" + more + "---\n" + body + "\n";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

class Home {
  constructor() {
    // The long name of the folder: TEMP can hold a short one such as RUNNER~1.
    this.dir = realpathSync.native(mkdtempSync(join(tmpdir(), "wiki-windows-")));
    this.root = join(this.dir, "notes");
    writeFileSync(join(this.dir, ".gitconfig"), "[user]\n\tname = Someone\n\temail = someone@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = true\n");
    this.ok(["init", this.root]);
  }
  run(args, input = "", more = {}) {
    const r = spawnSync(program, args, { cwd: this.dir, env: { PATH: process.env.PATH, HOME: this.dir, WIKI_VAULT: this.root, ...more }, input, encoding: "utf8" });
    let json; try { json = JSON.parse(r.stdout); } catch { json = {}; }
    return { code: r.status, text: r.stdout, error: r.stderr, json };
  }
  ok(args, input, more) { const r = this.run(args, input, more); assert.equal(r.json.ok, true, args.join(" ") + ": " + r.text + r.error); return r.json; }
  git(...args) { return execFileSync("git", ["-C", this.root, ...args], { encoding: "utf8", stdio: "pipe", env: { PATH: process.env.PATH, HOME: this.dir } }); }
  put(path, text) { mkdirSync(dirname(join(this.root, path)), { recursive: true }); writeFileSync(join(this.root, path), text); }
  read(path) { return readFileSync(join(this.root, path), "utf8"); }
  /** Another program that has the file open and lets others only do what "share" says. */
  async hold(path, share) {
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", "$f = [IO.File]::Open('" + join(this.root, path) + "', 'Open', 'Read', '" + share + "'); 'open'; [Console]::In.ReadLine() | Out-Null; $f.Close()"], { stdio: ["pipe", "pipe", "inherit"] });
    await new Promise((done) => child.stdout.once("data", done));
    return () => new Promise((done) => { child.once("close", done); child.stdin.end("\n"); });
  }
  /** Another program that keeps the file to itself until Git reads the page "first". Then Git waits until the file is free. */
  async holdUntilGitReads(path, first) {
    const flag = join(this.dir, "flag"), gone = join(this.dir, "gone");
    this.git("config", "filter.wait.clean", "touch '" + shellPath(flag) + "'; while [ ! -e '" + shellPath(gone) + "' ]; do sleep 0.1; done; cat"); writeFileSync(join(this.root, ".git/info/attributes"), first + " filter=wait\n");
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", "$f = [IO.File]::Open('" + join(this.root, path) + "', 'Open', 'Read', 'None'); 'open'; while (-not (Test-Path '" + flag + "')) { Start-Sleep -Milliseconds 50 }; $f.Close(); Set-Content '" + gone + "' x"], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((done) => child.stdout.once("data", done));
    return () => new Promise((done) => (child.exitCode === null ? child.once("close", done) : done()));
  }
}

const cases = {
  "the path of a page may have backslashes, and answers have none"(h) {
    assert.equal(h.ok(["write", "topics\\a.md", "--file", "-"], page("A", "x")).written.path, "topics/a.md");
    const { page: seen } = h.ok(["show", "topics\\a.md"]); assert.equal(seen.path, "topics/a.md");
    const wait = h.ok(["suggest", "topics\\b.md", "--file", "-"], page("B", "y")).written.path; assert.match(wait, /^inbox\/[^\\]*$/);
    assert.equal(h.ok(["accept", wait.replaceAll("/", "\\"), "--expect", h.ok(["show", wait]).page.digest]).written.path, "topics/b.md");
    for (const path of ["..\\out.md", "topics\\..\\..\\out.md", "C:\\out.md", "C:out.md", "\\out.md", "topics\\a.md:x.md", ".git\\x.md"]) for (const command of ["write", "suggest"]) assert.equal(h.run([command, path, "--file", "-"], page("Out", "x")).json.ok, false, path);
    assert.ok(!existsSync(join(h.dir, "out.md"))); assert.equal(h.read("topics/a.md"), page("A", "x"));
    assert.equal(h.git("status", "--porcelain", "--untracked-files=all"), "");
  },
  "names that Windows cannot hold are refused, and nothing is lost in a device"(h) {
    const simple = join(h.dir, "simple"); h.ok(["init", simple, "--rules", "simple"]);
    for (const path of ["nul.md", "topics/con.md", "topics/COM1.md", "aux/a.md", "topics/a?.md", "topics/a:b.md", "topics./a.md", "topics /a.md", "a|b.md"]) for (const command of ["write", "suggest"]) {
      const r = h.run([command, path, "--file", "-"], "text\n", { WIKI_VAULT: simple }); assert.equal(r.json.error?.code, "invalid", path + r.text); assert.match(r.text, /Windows/, path);
    }
    assert.match(h.run(["new", "Con", "--about", "x"]).text, /Windows keeps the name/);
    assert.equal(h.ok(["new", "Contact", "--about", "x"]).written.path, "topics/contact.md");
  },
  "a short name does not stand for the page with the long one"(h) {
    // The simple rules take any name, so only the look at the folder protects the page.
    writeFileSync(join(h.root, "wiki.yaml"), "rules: simple\r\n");
    const long = "topics/a-page-with-a-long-name.md", text = page("Long", "x"); h.ok(["write", long, "--file", "-"], text);
    const seen = h.ok(["show", long]).page.digest, others = ["Topics/a-page-with-a-long-name.md", "topics/A-Page-with-a-long-name.md"];
    // Some drives make no short names; then there is nothing to test with this one.
    if (existsSync(join(h.root, "topics/A-PAGE~1.md"))) others.push("topics/A-PAGE~1.md"); else console.log("   (this drive has no short names)");
    for (const path of others) assert.equal(h.run(["write", path, "--file", "-", "--expect", seen], page("Long", "y")).json.error?.code, "path", path);
    for (const path of [...others, "topics./a-page-with-a-long-name.md"]) assert.equal(h.run(["show", path]).json.error?.code, "path", path);
    assert.deepEqual([h.read(long), readdirSync(join(h.root, "topics"))], [text, ["a-page-with-a-long-name.md"]]);
  },
  async "a page that another program has open is replaced whole or not at all"(h) {
    const first = page("A", "first"), second = page("A", "second"); h.ok(["write", "topics/a.md", "--file", "-"], first);
    const digest = h.ok(["show", "topics/a.md"]).page.digest;
    let free = await h.hold("topics/a.md", "ReadWrite");
    const r = h.run(["write", "topics/a.md", "--file", "-", "--expect", digest], second); await free();
    assert.deepEqual([r.json.error?.code, h.read("topics/a.md")], ["busy", first], r.text); assert.match(r.json.error.message, /another program has topics\/a\.md open/);
    assert.deepEqual(readdirSync(join(h.root, "topics")), ["a.md"]);
    free = await h.hold("topics/a.md", "ReadWrite, Delete");
    h.ok(["write", "topics/a.md", "--file", "-", "--expect", digest], second); await free();
    assert.equal(h.read("topics/a.md"), second); assert.equal(h.git("status", "--porcelain"), "");
    // A page that nobody may even read is named, and the others are found.
    free = await h.hold("topics/a.md", "None"); h.ok(["write", "topics/b.md", "--file", "-"], page("B", "walnut"));
    assert.equal(h.ok(["find", "walnut"]).result.total, 1); await free();
    assert.equal(h.ok(["find", "second"]).result.total, 1);
  },
  "paths longer than 260 signs work, also in Git"(h) {
    const simple = join(h.dir, "simple"); h.ok(["init", simple, "--rules", "simple"]);
    const path = Array.from({ length: 5 }, (_, n) => "folder-" + n + "-" + "x".repeat(50)).join("/") + "/page.md", at = { WIKI_VAULT: simple };
    assert.deepEqual(h.ok(["write", path, "--file", "-"], "walnut\n", at).written.warnings, []);
    const seen = h.ok(["show", path], "", at).page; assert.equal(seen.markdown, "walnut\n");
    assert.deepEqual(h.ok(["write", path, "--file", "-", "--expect", seen.digest], "hazel\n", at).written.warnings, []);
    assert.equal(h.ok(["find", "hazel"], "", at).result.matches[0].path, path);
  },
  "the home folder and the name come from Windows when HOME and USER are not set"(h) {
    const env = { PATH: process.env.PATH, USERPROFILE: h.dir, USERNAME: "anna", WIKI_VAULT: h.root };
    const run = (...args) => JSON.parse(spawnSync(program, args, { env, encoding: "utf8" }).stdout);
    const { index } = run("sync"); assert.ok(index.startsWith(join(h.dir, ".cache", "wiki") + "\\") && !index.includes("/"), index); assert.ok(existsSync(index));
    assert.match(readFileSync(join(h.root, run("new", "Mine", "--about", "x").written.path), "utf8"), /person:anna/);
  },
  "the wiki is found under each spelling of its path, and the index stays outside"(h) {
    h.ok(["write", "topics/a.md", "--file", "-"], page("A", "walnut"));
    for (const root of [h.root.replaceAll("\\", "/"), h.root + "\\", h.root.toUpperCase(), "\\\\?\\" + h.root, "notes", ".\\notes"]) assert.equal(h.ok(["find", "walnut"], "", { WIKI_VAULT: root }).result.total, 1, root);
    for (const index of [join(h.root, "x.idx"), join(h.root.toUpperCase(), "sub", "x.idx"), h.root.replaceAll("\\", "/") + "/x.idx", "notes\\x.idx"]) assert.match(h.run(["--index", index, "find", "walnut"]).json.error?.message ?? "", /outside/, index);
    assert.ok(!existsSync(join(h.root, "sub")));
    // The line for PowerShell sets the variable to the very path.
    const odd = join(h.dir, "it's Anna’s $x & y"), line = h.ok(["init", odd]).started.export.replace(/^setx WIKI_VAULT /, "Write-Output ");
    assert.equal(execFileSync("powershell.exe", ["-NoProfile", "-Command", line], { encoding: "utf8" }).trim(), odd);
  },
  "match knows a file by its Windows path, also in a worktree"(h) {
    h.ok(["write", "topics/a.md", "--file", "-"], page("A", "x", 'applies_to: ["real:src/**"]\n'));
    const repo = join(h.dir, "folder"), tree = join(h.dir, "tree"), git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=e", "-c", "user.email=e@example.com", ...a], { stdio: "pipe" });
    mkdirSync(join(repo, "src", "deep"), { recursive: true }); git("init", "-q"); git("remote", "add", "origin", "C:\\hubs\\real.git"); git("commit", "-q", "--allow-empty", "-m", "x"); git("worktree", "add", "-q", tree);
    mkdirSync(join(tree, "src"));
    for (const file of [join(repo, "src", "deep", "a.ts"), join(repo, "src", "a.ts").replaceAll("\\", "/"), join(tree, "src", "a.ts"), "folder\\src\\a.ts", "real:src/a.ts"]) assert.equal(h.run(["match", file]).text, "A (topics/a.md)\n", file);
    for (const file of [join(repo, "a.ts"), join(h.dir, "a.ts"), "C:\\a.ts"]) assert.deepEqual([h.run(["match", file]).code, h.run(["match", file]).text], [0, ""], file);
  },
  async "a page that another program holds during a commit stays out of Git, and waits"(h) {
    const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8", lock = join(h.root, ".git/index.lock"), notes = () => readdirSync(join(h.root, ".wiki/git")).filter((n) => n.endsWith(".ready"));
    writeFileSync(lock, ""); h.ok(["write", "topics/w.md", "--file", "-"], page("W", "x")); rmSync(lock);
    h.put("topics/w.md", h.read("topics/w.md") + "\nGITHUB_TOKEN=" + secret + "\n"); const freed = await h.holdUntilGitReads("topics/w.md", "topics/a.md");
    assert.deepEqual(h.ok(["write", "topics/a.md", "--file", "-"], page("A", "x")).written.warnings, []); await freed();
    assert.ok(!h.git("log", "-p", "--all").includes(secret), "the secret is in the history"); h.git("cat-file", "-e", "HEAD:topics/a.md"); assert.equal(notes().length, 1);
    h.put("topics/w.md", page("W", "clean")); h.ok(["write", "topics/b.md", "--file", "-"], page("B", "x"));
    assert.match(h.git("show", "HEAD:topics/w.md"), /\nclean\n/); assert.equal(notes().length, 0);
  },
  async "clean moves nothing while another program holds a page"(h) {
    h.put("topics/old.md", page("Old", "x").replace("stable", "deprecated")); h.put("topics/live.md", page("Live", "[old](old.md)"));
    const free = await h.hold("topics/live.md", "None"), { moves } = h.ok(["clean", "--apply"]).clean; await free();
    assert.deepEqual([moves.map((m) => m.moved), existsSync(join(h.root, "topics/old.md"))], [[false], true]); assert.match(moves[0].blocked, /cannot be read: topics\/live\.md/);
  },
  "the process between the program and Git starts nothing but Git"(h) {
    const out = join(h.dir, "ran"), line = "echo x > " + shellPath(out);
    h.put("note.md", "x\n"); h.git("add", "note.md");
    for (const args of [["cmd.exe", "/c", "echo x> " + out], [h.root, "-c", "alias.x=!" + line, "x"], [h.root, "-c", "core.editor=" + line + ";", "commit", "--allow-empty", "-e"], [h.root, "commit", "--allow-empty", "-e", "-m", "x"], [h.root, "commit", "-q", "--only", "--", "note.md"]]) {
      assert.notEqual(h.run(["--run-git", ...args], "", { GIT_EDITOR: line + ";" }).code, 0, args.join(" ")); assert.ok(!existsSync(out), args.join(" "));
    }
    assert.equal(h.run(["--run-git", h.root, "status", "--porcelain=v1"]).code, 0);
  },
  "a variable that is no valid text does not stop Git"(h) {
    const script = "[Environment]::SetEnvironmentVariable('ODD', [string][char]0xD800); & '" + program + "' new Odd --about x";
    const said = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8", env: { ...process.env, HOME: h.dir, WIKI_VAULT: h.root } }); // without PATHEXT PowerShell does not wait for the program
    assert.deepEqual(JSON.parse(said).written.warnings, []); h.git("cat-file", "-e", "HEAD:topics/odd.md");
  },
  "Git that writes other line ends does not change a new wiki, and check names a clone where it did"(h) {
    assert.match(h.read(".gitattributes"), /^\*\.md -text$/m);
    const wait = h.ok(["suggest", "topics/a.md", "--file", "-"], page("A", "We take A.", "", "Decision")).written.path;
    h.ok(["accept", wait, "--expect", h.ok(["show", wait]).page.digest, "--owner"]);
    const digest = h.ok(["show", "topics/a.md"]).page.digest, clone = (name, ...more) => { execFileSync("git", ["clone", "-q", ...more, h.root, join(h.dir, name)], { stdio: "pipe", env: { PATH: process.env.PATH, HOME: h.dir } }); return { WIKI_VAULT: join(h.dir, name) }; };
    const good = clone("good", "-c", "core.autocrlf=false"), plain = clone("plain");
    // A wiki from before the file .gitattributes. Its default clone is the one with the problem.
    h.git("rm", "-q", ".gitattributes"); h.git("commit", "-qm", "without the rule"); const bad = clone("bad"), late = h.ok(["show", "topics/a.md"], "", plain).page;
    assert.deepEqual([late.digest, late.trust], [digest, "owner-reviewed"]);
    const seen = h.ok(["show", "topics/a.md"], "", good).page; assert.deepEqual([seen.digest, seen.trust], [digest, "owner-reviewed"]);
    const rules = (at) => h.ok(["check"], "", at).report.problems.map((p) => p.rule);
    for (const at of [good, plain]) assert.ok(!rules(at).includes("git.line_ends")); assert.ok(readFileSync(join(h.dir, "bad/topics/a.md"), "utf8").includes("\r\n")); assert.ok(rules(bad).includes("git.line_ends"));
    // Also there the page stays the owner's, and a change goes into Git with the line ends of the others.
    const there = h.ok(["show", "topics/a.md"], "", bad).page;
    assert.equal(h.run(["write", "topics/a.md", "--file", "-", "--expect", there.digest], page("A", "B"), bad).json.error?.code, "owner");
    assert.deepEqual(h.ok(["new", "Next", "--about", "x", "--text", "y"], "", bad).written.warnings, []);
    // An approval in a default clone counts for the others with the rule, and gives a warning without it.
    const approve = (at, path) => h.ok(["accept", path, "--owner", "--expect", h.ok(["show", path], "", at).page.digest], "", at).written;
    const early = h.ok(["suggest", "topics/c.md", "--file", "-"], page("C", "We take C.", "", "Decision")).written.path, worse = clone("worse");
    assert.deepEqual(approve(worse, early).warnings.map((w) => w.rule), ["git.line_ends"]);
    const mine = h.ok(["suggest", "topics/d.md", "--file", "-"], page("D", "We take D.", "", "Decision"), plain).written.path, given = approve(plain, mine); assert.deepEqual(given.warnings, []);
    execFileSync("git", ["clone", "-q", plain.WIKI_VAULT, join(h.dir, "other")], { stdio: "pipe", env: { PATH: process.env.PATH, HOME: h.dir } });
    const other = h.ok(["show", "topics/d.md"], "", { WIKI_VAULT: join(h.dir, "other") }).page; assert.deepEqual([other.digest, other.trust], [given.digest, "owner-reviewed"]);
    assert.equal(execFileSync("git", ["-C", bad.WIKI_VAULT, "status", "--porcelain"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: h.dir } }), "");
  },
  async "a writer that is killed during a commit leaves no lock"(h) {
    h.git("config", "filter.slow.clean", "sleep 3; cat"); writeFileSync(join(h.root, ".git/info/attributes"), "topics/slow.md filter=slow\n");
    const child = spawn(program, ["write", "topics/slow.md", "--file", "-"], { env: { PATH: process.env.PATH, HOME: h.dir, WIKI_VAULT: h.root }, stdio: ["pipe", "ignore", "ignore"] });
    child.stdin.end(page("Slow", "x"));
    const lock = join(h.root, ".git/index.lock"); for (let i = 0; i < 500 && !existsSync(lock); i++) await sleep(10);
    assert.ok(existsSync(lock), "the commit never began"); child.kill("SIGKILL"); await new Promise((done) => child.once("close", done));
    for (let i = 0; i < 1500 && existsSync(lock); i++) await sleep(10);
    assert.ok(!existsSync(lock), "the lock stays");
    h.git("config", "filter.slow.clean", "cat"); assert.deepEqual(h.ok(["write", "topics/b.md", "--file", "-"], page("B", "x")).written.warnings, []);
    assert.equal(h.git("status", "--porcelain", "--untracked-files=all"), "");
  },
  "letters of every language come through arguments, names, input and output"(h) {
    const simple = join(h.dir, "Notizen 京都 é"); h.ok(["init", simple, "--rules", "simple"]); const at = { WIKI_VAULT: simple };
    h.ok(["write", "Käse 京都 🧀.md", "--file", "-"], "Der Käse reift. 🧀\n", at);
    assert.equal(h.ok(["find", "Käse"], "", at).result.matches[0].path, "Käse 京都 🧀.md"); assert.equal(h.ok(["show", "Käse 京都 🧀.md"], "", at).page.markdown, "Der Käse reift. 🧀\n");
    assert.deepEqual(h.ok(["check"], "", at).report.problems, []);
  },
};

let failed = 0;
for (const [name, check] of Object.entries(cases)) {
  const h = new Home();
  try { await check(h); console.log("ok " + name); }
  catch (e) { failed++; console.log("FAILED " + name + "\n    " + String(e.stack).split("\n").slice(0, 14).join("\n    ").slice(0, 1800)); }
  finally { rmSync(h.dir, { recursive: true, force: true, maxRetries: 20 }); }
}
process.exitCode = failed ? 1 : 0;
