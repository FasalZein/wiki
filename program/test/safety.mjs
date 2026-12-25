// One case for each way in which a write, an accept or a clean once lost, leaked or misreported something.
// Every case runs in a vault of its own, and all cases run even when one fails.
// Usage: node test/safety.mjs <path of the wiki program>
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync, readdirSync, symlinkSync } from "node:fs";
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
  reject(path, ...more) { return this.run(["reject", path, "--expect", this.digest(path), "--reason", "no", ...more]); }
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
    v.ok(["reject", first, "--expect", seen, "--reason", "no"]);
    const second = v.suggest("topics/d.md", page("Decision", "D", "We choose B", "", "draft"));
    assert.equal(second, first);
    assert.equal(v.run(["accept", second, "--owner"]).json.error?.code, "usage");
    assert.equal(v.run(["accept", second, "--owner", "--expect", seen]).json.error?.code, "conflict");
    assert.ok(!existsSync(join(v.root, "topics/d.md")));
    assert.equal(v.accept(second, "--owner").json.written.trust, "owner-reviewed");
  },
  "P0 a late reject does not archive a suggestion that nobody read"(v) {
    const first = v.suggest("topics/d.md", page("Topic", "D", "The first text")), seen = v.digest(first);
    assert.equal(v.accept(first, "--by", "agent/x").json.ok, true);
    const second = v.suggest("topics/d.md", page("Topic", "D", "Unread")); assert.equal(second, first);
    const text = v.read(second), late = v.run(["reject", first, "--expect", seen, "--reason", "Same as another page"]).json;
    assert.equal(late.error?.code, "conflict", JSON.stringify(late)); assert.ok(!late.error.message.includes(v.digest(second)));
    assert.equal(v.read(second), text); assert.ok(!existsSync(join(v.root, "archive")));
    assert.match(v.run(["reject", second, "--reason", "no"]).json.error?.message, /--expect DIGEST/);
    assert.match(v.ok(["reject", second, "--expect", v.digest(second), "--reason", "no"]).written.path, /^archive\/inbox\//);
  },
  "P0 the yes of the owner in a talk is stored with the words and the agent"(v) {
    const said = 'Yes, take "A": it\'s good \ud83d\udc4d', by = ["--owner-said", said, "--by", "agent/scribe"];
    const wait = v.suggest("topics/d.md", page("Decision", "D", "We take A.")), done = v.accept(wait, ...by).json;
    assert.deepEqual([done.written?.trust, done.written?.status], ["owner-said", "stable"], JSON.stringify(done));
    const { page: seen } = v.ok(["show", "topics/d.md"]);
    assert.deepEqual([seen.trust, seen.verified.by, seen.verified.via, seen.verified.said], ["owner-said", "human:owner", "agent/scribe", said]); assert.match(seen.verified.text, /^sha256:/);
    assert.match(v.run(["show", "topics/d.md", "--plain"]).text, /The owner said yes to agent\/scribe \(.*"Yes, take/);
    assert.match(v.git("log", "-1", "--format=%B"), /By: owner, who said yes to agent\/scribe/); assert.match(v.read("index.md"), /owner-said/);
    // The page is the owner's now, and the next suggestion shows how the last yes came.
    const next = page("Topic", "D", "We take B.");
    for (const more of [[], ["--by", "agent/scribe"]]) assert.equal(v.run(["write", "topics/d.md", "--file", "-", "--expect", seen.digest, ...more], next).json.error?.code, "owner");
    const change = v.suggest("topics/d.md", next), [one] = v.ok(["inbox"]).suggestions;
    assert.deepEqual([one.needs_owner, one.approval.via, one.approval.said], [true, "agent/scribe", said]); assert.match(v.run(["inbox", "--plain"]).text, /The page now: The owner said yes to agent\/scribe/);
    assert.equal(v.accept(change, "--by", "agent/x").json.error?.code, "owner");
    // The command that the owner runs is told apart from it.
    assert.equal(v.accept(change, "--owner").json.written.trust, "owner-reviewed"); const own = v.ok(["show", "topics/d.md"]).page.verified;
    assert.deepEqual([own.by, own.via, own.said], ["human:owner", undefined, undefined]);
    v.suggest("topics/d.md", page("Topic", "D", "We take C.")); assert.match(v.run(["inbox", "--plain"]).text, /The page now: The owner approved it/);
    v.put("topics/d.md", v.read("topics/d.md").replace("We take B.", "We take Z.")); assert.equal(v.ok(["show", "topics/d.md"]).page.trust, "changed-since-check");
  },
  "P0 no yes of the owner without words, without an agent, or for another text"(v) {
    const wait = v.suggest("personal/taste.md", page("Topic", "Taste", "Tea.")), text = v.read(wait), head = v.head(), secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0" + "a1b2c3d4e5f6g7h8";
    for (const [more, code] of [[["--owner-said", "yes"], "usage"], [["--owner-said", "yes", "--by", "me"], "usage"], [["--owner-said", "yes", "--by", "agent/"], "usage"], [["--owner-said", "yes", "--by", "agent/a b"], "usage"], [["--owner-said", "yes", "--by", "person:anna"], "usage"],
      [["--owner-said", "", "--by", "agent/x"], "usage"], [["--owner-said", " \u200b\n", "--by", "agent/x"], "usage"], [["--owner-said", "yes", "--owner"], "usage"], [["--owner-said", "yes", "--owner", "--by", "agent/x"], "usage"],
      [["--owner-said", "yes, with " + secret, "--by", "agent/x"], "secret"], [["--owner-said", "yes", "--by", "human:owner"], "owner"]]) {
      const r = v.accept(wait, ...more); assert.equal(r.json.error?.code, code, more.join(" ").replace(secret, "SECRET")); assert.ok(!r.text.includes(secret));
    }
    assert.equal(v.run(["accept", wait, "--owner-said", "yes", "--by", "agent/x"]).json.error?.code, "usage");
    assert.equal(v.run(["accept", wait, "--expect", "sha256:" + "0".repeat(64), "--owner-said", "yes", "--by", "agent/x"]).json.error?.code, "conflict");
    assert.deepEqual([v.read(wait), v.head(), existsSync(join(v.root, "personal"))], [text, head, false]);
    assert.equal(v.accept(wait, "--owner-said", "yes", "--by", "agent/x").json.written.trust, "owner-said");
    // A yes does not run a runbook.
    const book1 = v.accept(v.suggest("topics/r.md", book("draft")), "--owner-said", "yes", "--by", "agent/x").json.written; assert.deepEqual([book1.status, book1.trust], ["draft", "unverified"]);
  },
  "P1 a text without a header keeps the header of the page, and names who wrote it"(v) {
    const more = 'tags: [old]\nfuture_key: { kept: [1, "x: y"] }\n', path = "topics/p.md"; v.ok(["write", path, "--file", "-"], page("Topic", "P", "one", more));
    const put = (command, text, ...more) => v.run([command, path, ...(text === null ? [] : ["--file", "-"]), "--expect", v.digest(path), ...more], text ?? "").json;
    assert.equal(put("write", "\ufefftwo\n", "--by", "agent/me").written.changed, true); const two = v.read(path);
    assert.match(two, /^---\ntype: Topic\n[^]*future_key: \{ kept: \[1, "x: y"\] \}\n[^]*generated: \{ by: "agent\/me", at: "20[^]*---\ntwo\n$/); assert.doesNotMatch(two, /agent\/writer/);
    // The same text again changes nothing, also with a header, another writer or an old digest.
    for (const [text, ...by] of [["two\n", "--by", "agent/me"], ["two\n", "--by", "agent/other"], ["two\n"], [two.replace(/at: "20\d\d/, 'at: "2001'), "--by", "agent/other"]]) assert.deepEqual([put("write", text, ...by).written?.changed, v.read(path)], [false, two], text);
    assert.equal(v.ok(["write", path, "--file", "-", "--expect", "sha256:old", "--by", "agent/me"], "two\n").written.changed, false);
    assert.equal(v.run(["write", path, "--file", "-", "--expect", "sha256:old", "--by", "agent/me"], "three\n").json.error?.code, "conflict");
    assert.equal(v.run(["write", path, "--file", "-", "--by", "agent/me"], "three\n").json.error?.code, "conflict"); assert.equal(v.read(path), two);
    // Only the header.
    const edit = ["--tags", "new, port", "--asked-as", "port: taken", "--asked-as", "who listens", "--applies-to", "shop:src/**", "--about", "Better: yes", "--by", "agent/me"];
    assert.equal(put("write", null, ...edit).written.changed, true); const three = v.read(path); assert.match(three, /\n---\ntwo\n$/); assert.match(three, /future_key: \{ kept/); assert.doesNotMatch(three, /\[old\]/);
    assert.match(three, /tags: \["new", "port"\]\nasked_as: \["port: taken", "who listens"\]\napplies_to: \["shop:src\/\*\*"\]/); assert.equal(v.ok(["show", path]).page.description, "Better: yes");
    assert.equal(put("write", null, ...edit).written.changed, false); assert.equal(v.read(path), three);
    assert.equal(put("write", null, "--tags", "", "--by", "agent/me").written.changed, true); assert.doesNotMatch(v.read(path), /tags:/);
    assert.equal(put("write", null, "--about", "").error?.code, "invalid"); assert.equal(put("write", null, "--applies-to", "nonsense").error?.code, "invalid"); assert.equal(put("write", null, "--by", "agent/me").error?.code, "usage");
    assert.equal(v.run(["write", "topics/none.md", "--tags", "x"]).json.error?.code, "not_found"); assert.match(v.run(["write", "topics/none.md", "--file", "-"], "x\n").json.error?.message, /wiki new TITLE/);
    // A header that has no end is not taken for text.
    assert.equal(put("write", "---\ntitle: P\nthree\n").error?.code, "invalid");
    assert.deepEqual(v.dirty(), []);
  },
  "P1 a change takes the check away, and a suggestion does it the same way"(v) {
    const path = "topics/c.md"; assert.equal(v.accept(v.suggest(path, page("Topic", "C", "one")), "--by", "agent/check").json.written.trust, "machine-confirmed");
    const checked = v.read(path), put = (command, text, ...more) => v.run([command, path, "--file", "-", "--expect", v.digest(path), ...more], text).json;
    assert.equal(put("write", "one\n", "--by", "agent/me").written.changed, false); assert.equal(v.read(path), checked);
    const wait = put("suggest", "two\n", "--by", "agent/me").written.path; assert.doesNotMatch(v.read(wait), /verified/); assert.match(v.read(wait), /by: "agent\/me"/); assert.equal(v.ok(["inbox"]).suggestions[0].by, "agent/me");
    assert.equal(put("suggest", "two\n", "--by", "agent/me").error?.code, "exists"); assert.equal(v.reject(wait).json.ok, true);
    for (const text of ["two\n", checked.replace("\none\n", "\nthree\n")]) { assert.equal(put("write", text, "--by", "agent/me").written.trust, "unverified"); assert.doesNotMatch(v.read(path), /verified/); }
    // The same text in a suggestion asks for a check, and the writer stays.
    const again = put("suggest", "three\n", "--by", "agent/check").written.path; assert.match(v.read(again), /by: "agent\/me"/); assert.equal(v.accept(again, "--by", "agent/check").json.written.trust, "machine-confirmed");
    // What the owner approved stays with the owner, and a suggestion for it needs no work on the header.
    v.accept(v.suggest("topics/d.md", page("Decision", "D", "We take A.")), "--owner"); const owned = v.read("topics/d.md"), at = v.digest("topics/d.md");
    for (const text of ["B\n", owned.replace("take A", "take B")]) assert.equal(v.run(["write", "topics/d.md", "--file", "-", "--expect", at, "--by", "agent/me"], text).json.error?.code, "owner");
    assert.equal(v.run(["write", "topics/d.md", "--tags", "x", "--expect", at, "--by", "agent/me"]).json.error?.code, "owner"); assert.equal(v.read("topics/d.md"), owned);
    assert.equal(v.ok(["write", "topics/d.md", "--file", "-", "--expect", at, "--by", "agent/me"], "We take A.\n").written.changed, false);
    assert.equal(v.ok(["suggest", "topics/d.md", "--file", "-", "--expect", at, "--by", "agent/me"], "B\n").written.trust, "unverified");
    // A runbook whose steps changed is a draft again, and says so.
    v.accept(v.suggest("topics/r.md", book("draft")), "--by", "agent/x", "--ran", "all"); const steps = book("draft").split("---\n")[2] + "\nmore\n", edit = ["write", "topics/r.md", "--file", "-", "--expect", v.digest("topics/r.md"), "--by", "agent/me"], r = v.ok(edit, steps).written;
    assert.deepEqual([r.status, r.trust, r.warnings.map((w) => w.rule)], ["draft", "unverified", ["runbook.not_run"]]); assert.equal(v.ok(edit, steps).written.changed, false);
  },
  "P2 a link to a page that waits is no missing link"(v) {
    v.put("topics/live.md", page("Topic", "Live", "[a](a.md) and [none](none.md)")); const wait = v.suggest("topics/a.md", page("Topic", "A", "[b](b.md) [live](live.md)"));
    const w = v.ok(["suggest", "topics/b.md", "--file", "-"], page("Topic", "B", "[a](a.md)")).written.warnings; assert.deepEqual(w.map((x) => x.rule), ["link.waiting"]); assert.ok(w[0].message.includes(wait));
    const links = () => v.run(["check"]).json.report.problems.filter((p) => /^link\.(waiting|missing)/.test(p.rule)).map((p) => [p.path, p.rule, p.level]);
    assert.deepEqual(links().filter(([path]) => path === "topics/live.md"), [["topics/live.md", "link.missing", "error"], ["topics/live.md", "link.waiting", "warning"]]);
    v.reject(wait); assert.deepEqual(links().filter(([path]) => path === "topics/live.md").map((l) => l[1]), ["link.missing", "link.missing"]);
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
    v.reject(v.suggest("topics/b.md", page("Topic", "B", "y")));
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
    assert.equal(v.reject(no).json.ok, true);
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
    assert.equal(code(v.reject(no)), "secret");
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
      assert.equal(v.reject(wait).json.ok, true);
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
    assert.equal(v.reject(wait).json.error?.code, "path");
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

Object.assign(cases, {
  "move repairs every kind of link in one commit, and leaves code alone"(v) {
    v.put("wiki.yaml", "rules: simple\n");
    v.put("notes/Old One.md", "# Old\n\n[me](Old%20One.md#x) [near](near.md) ![pic](img/a.png) [up](../top.md?x#y) [web](https://example.com) [[near]] [[#Old]]\n");
    v.put("notes/near.md", "x\n"); v.put("notes/img/a.png", "x");
    v.put("top.md", ["---", "sources:", "  - resource: notes/Old One.md", "  - { resource: \"/notes/Old One.md\", title: notes/Old One.md }", "superseded_by: 'notes/Old One.md'", "keep: notes/Old One.md", "---",
      "[a](notes/Old%20One.md) [b](<notes/Old One.md#part two>) [c](./notes/%4Fld%20One.md#h \"title\") ![[Old One]] [[old one|text]] [[Old One#Old|t]] [[notes/Old One.md]] [d][ref] [e][] [near](notes/near.md)",
      "", "`[a](notes/Old%20One.md)` `[[Old One]]` \\[[Old One]]", "", "```", "[a](notes/Old%20One.md) [[Old One]]", "[ref]: notes/Old%20One.md", "```", "", "| a |", "|---|", "| [[Old One\\|t]] |", "", "[ref]: notes/Old%20One.md 'T'", "[e]:", "  <notes/Old One.md>", ""].join("\n"));
    v.put("archive/old.md", "[a](../notes/Old%20One.md)\n");
    v.git("add", "."); v.git("commit", "-q", "-m", "x"); const before = v.head();
    const { written } = v.ok(["move", "notes/Old One.md", "deep/er/New (1).md", "--expect", v.digest("notes/Old One.md"), "--by", "agent/x"]);
    assert.deepEqual([written.path, written.from, written.changed, written.pages, written.warnings], ["deep/er/New (1).md", "notes/Old One.md", true, ["top.md"], []]);
    assert.equal(written.digest, v.digest("deep/er/New (1).md"));
    assert.equal(v.read("deep/er/New (1).md"), "# Old\n\n[me](New%20%281%29.md#x) [near](../../notes/near.md) ![pic](../../notes/img/a.png) [up](../../top.md?x#y) [web](https://example.com) [[near]] [[#Old]]\n");
    assert.equal(v.read("top.md"), ["---", "sources:", "  - resource: \"deep/er/New (1).md\"", "  - { resource: \"/deep/er/New (1).md\", title: notes/Old One.md }", "superseded_by: \"deep/er/New (1).md\"", "keep: notes/Old One.md", "---",
      "[a](deep/er/New%20%281%29.md) [b](deep/er/New%20%281%29.md#part%20two) [c](./deep/er/New%20%281%29.md#h \"title\") ![[New (1)|Old One]] [[New (1)|text]] [[New (1)#Old|t]] [[deep/er/New (1).md|notes/Old One.md]] [d][ref] [e][] [near](notes/near.md)",
      "", "`[a](notes/Old%20One.md)` `[[Old One]]` \\[[Old One]]", "", "```", "[a](notes/Old%20One.md) [[Old One]]", "[ref]: notes/Old%20One.md", "```", "", "| a |", "|---|", "| [[New (1)\\|t]] |", "", "[ref]: deep/er/New%20%281%29.md 'T'", "[e]:", "  deep/er/New%20%281%29.md", ""].join("\n"));
    assert.equal(v.read("archive/old.md"), "[a](../notes/Old%20One.md)\n");
    assert.ok(!existsSync(join(v.root, "notes/Old One.md"))); assert.deepEqual(v.dirty(), []);
    assert.equal(v.git("rev-list", "--count", before + "..HEAD").trim(), "1"); assert.match(v.git("log", "-1", "--format=%B"), /wiki: move notes\/Old One\.md to deep\/er\/New \(1\)\.md\n\nBy: agent\/x/);
    assert.deepEqual(v.ok(["show", "deep/er/New (1).md"]).page.backlinks.map((l) => l.path), ["top.md"]);
    assert.deepEqual(v.ok(["check"]).report.problems.filter((p) => p.rule.startsWith("link.") || p.rule === "source.missing"), []);
  },
  "move keeps an approval only for a text that was approved"(v) {
    const approve = (name, body) => v.accept(v.suggest("topics/" + name + ".md", page("Decision", name, body)), "--owner-said", "yes, do", "--by", "agent/x").json.written.digest;
    v.ok(["write", "topics/t.md", "--file", "-"], page("Topic", "T", "x"));
    const good = approve("good", "See [t](t.md)."), edited = approve("edited", "See [t](t.md)."), self = approve("self", "See [me](self.md).");
    v.put("topics/edited.md", v.read("topics/edited.md").replace("See", "Pay, and see"));
    const stamp = (path) => v.ok(["show", path]).page, first = stamp("topics/good.md");
    v.ok(["move", "topics/t.md", "topics/u.md", "--expect", v.digest("topics/t.md")]);
    const after = stamp("topics/good.md");
    assert.match(after.markdown, /See \[t\]\(u\.md\)/); assert.deepEqual([after.trust, after.verified.said, after.verified.at, after.verified.was], ["owner-said", "yes, do", first.verified.at, first.verified.text]);
    assert.notEqual(after.verified.text, first.verified.text);
    assert.match(v.read("topics/edited.md"), /see \[t\]\(u\.md\)/); assert.equal(stamp("topics/edited.md").trust, "changed-since-check");
    // The page of the owner moves too, twice, and the digest of the text that the owner saw stays.
    v.ok(["move", "topics/self.md", "topics/me.md", "--expect", self]); const once = stamp("topics/me.md");
    v.ok(["move", "topics/me.md", "topics/mine.md", "--expect", once.digest]); const twice = stamp("topics/mine.md");
    assert.deepEqual([once.trust, twice.trust, twice.verified.was], ["owner-said", "owner-said", once.verified.was]); assert.match(twice.markdown, /\[me\]\(mine\.md\)/);
    // It is still the owner's, and an edit after the move ends the approval.
    assert.equal(v.run(["write", "topics/mine.md", "--file", "-", "--expect", twice.digest], page("Topic", "Mine", "x")).json.error?.code, "owner");
    v.put("topics/mine.md", twice.markdown + "more\n"); v.ok(["move", "topics/mine.md", "topics/last.md", "--expect", v.digest("topics/mine.md")]); assert.equal(stamp("topics/last.md").trust, "changed-since-check");
    assert.deepEqual(v.dirty(), []);
  },
  "move takes waiting suggestions along"(v) {
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "one [b](b.md)")); v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "see [a](a.md)"));
    const a = v.suggest("topics/a.md", page("Topic", "A", "two [b](b.md)")), b = v.suggest("topics/b.md", page("Topic", "B", "better, see [a](a.md)")), old = v.suggest("topics/a.md", page("Topic", "A", "three"));
    v.ok(["write", "topics/a.md", "--file", "-", "--expect", v.digest("topics/a.md")], page("Topic", "A", "newer [b](b.md)"));
    const c = v.suggest("topics/a.md", page("Topic", "A", "four [b](b.md)"));
    const { written } = v.ok(["move", "topics/a.md", "sources/x/a.md", "--expect", v.digest("topics/a.md")]);
    assert.deepEqual(written.pages.sort(), [a, b, c, old, "topics/b.md"].sort());
    assert.deepEqual(v.ok(["inbox"]).suggestions.map((s) => [s.path, s.target, s.change]).sort(), [[a, "sources/x/a.md", "outdated"], [b, "topics/b.md", "replace"], [c, "sources/x/a.md", "replace"], [old, "sources/x/a.md", "outdated"]].sort());
    v.ok(["accept", b, "--expect", v.digest(b), "--by", "agent/y"]); v.ok(["accept", c, "--expect", v.digest(c), "--by", "agent/y"]);
    assert.match(v.read("topics/b.md"), /better, see \[a\]\(\.\.\/sources\/x\/a\.md\)/); assert.match(v.read("sources/x/a.md"), /four \[b\]\(\.\.\/\.\.\/topics\/b\.md\)/);
  },
  "move changes nothing when it cannot change everything"(v) {
    v.ok(["write", "topics/a.md", "--file", "-"], page("Topic", "A", "x")); v.ok(["write", "topics/b.md", "--file", "-"], page("Topic", "B", "see [a](a.md)")); v.ok(["write", "sources/deep/c.md", "--file", "-"], page("Source", "C", "see [a](../../topics/a.md)"));
    v.ok(["new", "Shop", "--type", "project", "--about", "x"]);
    const seen = v.digest("topics/a.md"), all = () => ["topics/a.md", "topics/b.md", "sources/deep/c.md"].map(v.read, v).join(), before = all();
    const no = (code, to, from = "topics/a.md", expect = seen) => { const r = v.run(["move", from, to, "--expect", expect]); assert.equal(r.json.error?.code, code, to + r.text); assert.equal(all(), before); assert.ok(!existsSync(join(v.root, "topics/n.md"))); };
    no("conflict", "topics/b.md"); no("conflict", "topics/n.md", "topics/a.md", "sha256:0"); no("not_found", "topics/n.md", "topics/none.md"); no("invalid", "topics/Big Name.md"); no("invalid", "elsewhere/a.md"); no("invalid", "inbox/a.md"); no("invalid", "../a.md"); no("invalid", ".git/a.md"); no("path", "topics/A.md");
    no("owner", "personal/a.md"); no("invalid", "topics/shop.md", "projects/shop/shop.md", v.digest("projects/shop/shop.md"));
    assert.equal(v.run(["move", "topics/a.md"]).json.error.code, "usage"); assert.equal(v.run(["move", "topics/a.md", "topics/n.md"]).json.error.code, "usage");
    v.put("topics/bad.md", "---\ntitle: [\n---\n[a](a.md)\n"); no("damaged", "topics/n.md"); rmSync(join(v.root, "topics/bad.md"));
    v.put("topics/key.md", page("Topic", "K", "[a](a.md) password: " + "Zx9!kQ27vLw3".repeat(2))); no("secret", "topics/n.md"); rmSync(join(v.root, "topics/key.md"));
    if (process.getuid?.() !== 0) {
      hideFile(join(v.root, "topics/b.md")); const r = v.run(["move", "topics/a.md", "topics/n.md", "--expect", seen]); showFile(join(v.root, "topics/b.md")); assert.equal(r.json.ok, false); assert.match(r.json.error.message, /topics\/b\.md/); assert.equal(all(), before);
      const open = lockFolder(join(v.root, "topics")); const locked = v.run(["move", "topics/a.md", "sources/n.md", "--expect", seen]); open();
      assert.equal(locked.json.ok, false, locked.text); assert.equal(all(), before); assert.ok(!existsSync(join(v.root, "sources/n.md")) && !existsSync(join(v.root, ".wiki/move.json")));
    }
    assert.deepEqual(v.dirty(), []); v.ok(["move", "topics/a.md", "topics/n.md", "--expect", seen]); assert.deepEqual(v.dirty(), []);
  },
  "a killed move is finished by the next command"(v) {
    const many = 120, name = (i) => "topics/p" + i + ".md"; v.put("topics/a.md", page("Topic", "A", "x")); for (let i = 0; i < many; i++) v.put(name(i), page("Topic", "P" + i, "see [a](a.md)")); v.git("add", "."); v.git("commit", "-q", "-m", "x");
    let from = "topics/a.md", cut = 0;
    for (let round = 0; round < 25; round++) {
      const to = "topics/a" + round + ".md", expect = v.digest(from), mark = join(v.root, ".wiki/move.json");
      // The killer waits until the move has begun to write, and then a little longer each time.
      const script = `const { spawn } = require("child_process"), fs = require("fs"); const c = spawn(process.argv[1], ["move", process.argv[2], process.argv[3], "--expect", process.argv[4]], { stdio: "ignore" }); let done = false; c.on("exit", () => { done = true; });
        const look = () => { if (done) return; if (!fs.existsSync(process.argv[5])) return setImmediate(look); const end = Date.now() + Number(process.argv[6]); while (Date.now() < end); c.kill("SIGKILL"); }; look();`;
      execFileSync(process.execPath, ["-e", script, program, from, to, expect, mark, String(round * 2)], { env: { ...process.env, HOME: v.base, WIKI_VAULT: v.root } });
      if (existsSync(mark)) cut++;
      const next = round % 2 ? v.run(["inbox"]) : v.run(["find", "see"]); assert.equal(next.json.ok, true, next.text);
      assert.ok(!existsSync(mark)); const moved = existsSync(join(v.root, to)); assert.notEqual(moved, existsSync(join(v.root, from))); if (moved) from = to;
      const link = "(" + from.slice(7) + ")"; for (let i = 0; i < many; i++) assert.ok(v.read(name(i)).includes(link), name(i) + link);
    }
    assert.ok(cut > 0, "no round was cut in the middle"); v.ok(["clean", "--apply"]); assert.deepEqual(v.dirty(), []);
  },
  "a file that changed after a cut move stays, and is named once"(v) {
    for (const n of ["a", "b"]) v.ok(["write", "topics/" + n + ".md", "--file", "-"], page("Topic", n, "see [a](a.md)"));
    const sum = (s) => "sha256:" + createHash("sha256").update(s).digest("hex"), a = v.read("topics/a.md"), b = v.read("topics/b.md"), to = (s) => s.replace("(a.md)", "(n.md)");
    v.put(".wiki/move.json", JSON.stringify({ ticket: "", what: "move topics/a.md to topics/n.md", by: "", files: [{ path: "topics/b.md", before: sum(b), text: to(b), gone: false }, { path: "topics/n.md", before: "", text: to(a), gone: false }, { path: "topics/a.md", before: sum(a), text: "", gone: true }] }));
    v.put("topics/b.md", b + "by hand\n");
    const r = v.run(["find", "see"]); assert.equal(r.json.error?.code, "conflict"); assert.match(r.json.error.message, /stay as they are: topics\/b\.md/); assert.equal(v.read("topics/b.md"), b + "by hand\n");
    assert.ok(!existsSync(join(v.root, "topics/a.md"))); assert.equal(v.read("topics/n.md"), to(a)); v.ok(["find", "see"]);
  },
  "clean keeps what a [[link]] of a list or a page names"(v) {
    v.put("wiki.yaml", "rules: simple\n"); for (const n of ["x/one", "x/two", "x/three"]) v.put(n + ".md", "---\nstatus: deprecated\n---\nx\n");
    v.put("index.md", "My list: [[one]]\n"); v.put("live.md", "![[x/two]] `[[three]]`\n");
    assert.deepEqual(v.ok(["clean", "--apply"]).clean.moves.map((m) => [m.path, m.blocked]), [["x/one.md", "Linked from index.md"], ["x/three.md", ""], ["x/two.md", "Linked from live.md"]]);
  },
});

const sum = (s) => "sha256:" + createHash("sha256").update(s).digest("hex");
Object.assign(cases, {
  "P0 a note of a move that Git carried here changes nothing outside the pages"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("topics/a.md", "see a\n"); v.put("topics/b.md", "b\n"); v.put(".wiki/.gitignore", "*\n"); v.put("safe.txt", "x\n"); v.ok(["index"]);
    const out = join(v.base, "outside"); mkdirSync(out); writeFileSync(join(out, "keep.md"), "precious\n");
    if (!windows) symlinkSync(out, join(v.root, "linked"));
    const gone = { path: "topics/a.md", before: sum("see a\n"), text: "", gone: true }, there = { path: "topics/n.md", before: "", text: "see a\n", gone: false };
    const note = (files, more = {}) => ({ ticket: "", what: "move " + files.at(-1)?.path + " to " + files.at(-2)?.path, by: "", files, ...more });
    const edit = (path, text = "b\n") => ({ path, before: sum(text), text: "owned\n", gone: false }), to = (path) => note([{ ...there, path }, gone]);
    const full = join(out, "keep.md").replaceAll("\\", "/");
    const bad = {
      "../.zshenv": to("../.zshenv"), "../outside/new.md": to("../outside/new.md"), "../outside/keep.md": note([there, { ...gone, path: "../outside/keep.md", before: sum("precious\n") }]),
      "topics/../../outside/keep.md": note([edit("topics/../../outside/keep.md", "precious\n"), there, gone]), [full]: note([edit(full, "precious\n"), there, gone]),
      ".git/hooks/post-commit": to(".git/hooks/post-commit"), ".git/x.md": to(".git/x.md"), "wiki.yaml": note([edit("wiki.yaml", "rules: simple\n"), there, gone]), "safe.txt": note([edit("safe.txt", "x\n"), there, gone]),
      "archive/x.md": to("archive/x.md"), "index.md": note([edit("index.md", v.read("index.md")), there, gone]),
      "topics/b.md": note([{ ...edit("topics/b.md"), gone: true, text: "" }, there, gone]), "names no move": note([]), "say what moved": note([there, gone], { what: "x" }), "ticket": note([there, gone], { ticket: "../../../x" }),
      ...(windows ? { "C:/x.md": to("C:/x.md"), "..\\x.md": to("..\\x.md") } : { "linked/keep.md": note([edit("linked/keep.md", "precious\n"), there, gone]), "linked/new.md": to("linked/new.md") }),
    };
    const files = () => JSON.stringify([v.base, out, join(v.root, "topics"), join(v.root, ".git/hooks")].map((d) => readdirSync(d).filter((n) => !["AppData", ".cache", "Library"].includes(n))).concat(["topics/a.md", "topics/b.md", "wiki.yaml", "safe.txt", "index.md"].map((f) => v.read(f)), readFileSync(join(out, "keep.md"), "utf8"), v.head()));
    const before = files();
    for (const [name, text] of Object.entries(bad)) for (const call of [["find", "see"], ["index"]]) {
      v.put(".wiki/move.json", JSON.stringify(text)); const r = v.run(call); assert.equal(files(), before, name); assert.equal(r.json.error?.code, "damaged", name + r.text);
      assert.ok(r.json.error.message.includes(name), name + r.text); rmSync(join(v.root, ".wiki/move.json"));
    }
    v.put(".wiki/move.json", JSON.stringify(note([edit("topics/b.md"), there, gone]))); v.ok(["find", "see"]); assert.deepEqual([v.read("topics/b.md"), v.read("topics/n.md"), existsSync(join(v.root, "topics/a.md"))], ["owned\n", "see a\n", false]);
  },
  "P0 no folder of the program leads out of the wiki"(v) {
    if (windows) return; // Git makes no links there without a setting
    v.put("wiki.yaml", "rules: simple\n"); v.put("topics/a.md", "a\n"); const out = join(v.base, "outside"); mkdirSync(out); writeFileSync(join(out, "1.open"), "x"); writeFileSync(join(out, "move.json"), "{}");
    for (const dir of [".wiki", ".wiki/locks", ".wiki/git", ".wiki/kept"]) {
      rmSync(join(v.root, ".wiki"), { recursive: true, force: true }); if (dir !== ".wiki") mkdirSync(join(v.root, ".wiki")); symlinkSync(out, join(v.root, dir));
      for (const call of [["find", "a"], ["new", "Other", "--text", "x"], ["init", v.root, "--default"]]) { const r = v.run(call); assert.equal(r.json.error?.code, "path", dir + r.text); assert.ok(r.json.error.message.includes(dir)); }
      assert.deepEqual(readdirSync(out), ["1.open", "move.json"]); rmSync(join(v.root, dir));
    }
    mkdirSync(join(v.root, ".wiki"), { recursive: true }); symlinkSync(join(out, "move.json"), join(v.root, ".wiki/move.json")); assert.equal(v.run(["find", "a"]).json.error?.code, "damaged"); assert.ok(existsSync(join(out, "move.json")));
  },
  "P0 a waiting note for Git that the program did not write commits nothing"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("private.txt", "mine\n"); const name = ".wiki/git/1.ready";
    for (const path of [".", "private.txt", "../x.md", ".git/config"]) {
      v.put(name, JSON.stringify({ what: "x", by: "", paths: [path] })); v.ok(["new", "Page " + path.replace(/\W/g, "") + "x", "--text", "x"]); assert.equal(v.git("ls-files", "private.txt"), "", path);
      assert.ok(v.run(["check"]).json.report.problems.some((p) => p.rule === "git.note" && p.path === name), path); assert.ok(existsSync(join(v.root, name)));
    }
  },
});

Object.assign(cases, {
  "P0 a rename changes no word that a reader sees, also in an approved page"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("alice.md", "x\n");
    v.accept(v.suggest("p.md", "---\ntitle: P\n---\nPay to [[alice]], not [[Alice#Bank|her]]. See [[alice#Bank#Old]] and ![[alice]].\n\n| a | b |\n|---|---|\n| [[alice]] | [[alice\\|t]] |\n"), "--owner");
    v.ok(["move", "alice.md", "mallory.md", "--expect", v.digest("alice.md"), "--by", "agent/x"]); const p = v.ok(["show", "p.md"]).page;
    assert.ok(p.markdown.includes("\nPay to [[mallory|alice]], not [[mallory#Bank|her]]. See [[mallory#Bank#Old|alice > Bank > Old]] and ![[mallory|alice]].\n"), p.markdown);
    assert.ok(p.markdown.endsWith("| [[mallory\\|alice]] | [[mallory\\|t]] |\n")); assert.equal(p.trust, "owner-reviewed");
  },
  "P1 a [[link]] with code in its heading or text is a link"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("alice.md", "---\nstatus: deprecated\n---\n## The `run` command\n");
    v.put("p.md", "see [[alice#The `run` command]], [[alice|the `x` one]] and `[[alice]]`, not [[gone#`y`]]\n"); v.put("q.md", "`[[alice]]` ``a [[alice#`b`]] c``\n");
    assert.deepEqual(v.ok(["show", "alice.md"]).page.backlinks.map((l) => l.path), ["p.md"]); assert.deepEqual(v.ok(["show", "p.md"]).page.links.map((l) => l.path), ["alice.md"]);
    assert.deepEqual(v.ok(["check"]).report.problems.filter((p) => p.rule.startsWith("link.")).map((p) => [p.path, p.message]), [["p.md", "No file fits [[gone]]"]]); assert.equal(v.ok(["clean"]).clean.moves[0].blocked, "Linked from p.md");
    const { written } = v.ok(["move", "alice.md", "m/mallory.md", "--expect", v.digest("alice.md")]); assert.deepEqual([written.pages, written.warnings.filter((w) => w.path === "p.md")], [["p.md"], []]);
    assert.equal(v.read("p.md"), "see [[mallory#The `run` command|alice > The `run` command]], [[mallory|the `x` one]] and `[[alice]]`, not [[gone#`y`]]\n");
  },
  "a move writes a [[link]] as Obsidian shows it, also with empty headings and below a table"(v) {
    v.put("wiki.yaml", "rules: simple\n");
    const lines = [["[[alice#]]", "[[mallory#|alice]]"], ["[[alice#H#]]", "[[mallory#H#|alice > H]]"], ["[[alice #H]]", "[[mallory#H|alice > H]]"], ["[[alice##H]]", "[[mallory##H|alice > H]]"],
      ...["- list X", "2. X", "# head X", "> quote X", "\nX"].map((l) => ["| a |\n|---|\n| [[alice]] |\n" + l.replace("X", "[[alice]]"), "| a |\n|---|\n| [[mallory\\|alice]] |\n" + l.replace("X", "[[mallory|alice]]")]),
      ["> | a |\n> |---|\n> | [[alice]] |", "> | a |\n> |---|\n> | [[mallory\\|alice]] |"], ["- | a |\n  |---|\n  | x |\n  | [[alice]] |", "- | a |\n  |---|\n  | x |\n  | [[mallory\\|alice]] |"]];
    for (const [from, to] of lines) { v.put("alice.md", "x\n"); v.put("p.md", from + "\n"); v.ok(["move", "alice.md", "mallory.md", "--expect", v.digest("alice.md")]); assert.equal(v.read("p.md"), to + "\n"); rmSync(join(v.root, "mallory.md")); }
  },
  "P1 a move takes no [[link]] of another page over, and names the dead ones that it wakes"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("notes/x.md", "the real x\n"); v.put("notes/foo.md", "foo\n"); v.put("notes/other.md", "see [[x]]\n");
    v.ok(["move", "notes/foo.md", "x.md", "--expect", v.digest("notes/foo.md")]); assert.equal(v.read("notes/other.md"), "see [[notes/x|x]]\n");
    assert.deepEqual(v.ok(["show", "notes/other.md"]).page.links.map((l) => l.path), ["notes/x.md"]);
    v.put("a/foo.md", "foo\n"); v.put("notes/two.md", "see [[other]]\n"); v.ok(["move", "a/foo.md", "a/other.md", "--expect", v.digest("a/foo.md")]); assert.equal(v.read("notes/two.md"), "see [[notes/other|other]]\n");
    for (const [link, shown] of [["[[later]]", "[[later]]"], ["[x](later.md)", "later.md"], ["[[a/later]]", "[[a/later]]"]]) {
      v.put("dead.md", link + "\n"); const to = link.includes("a/") ? "a/later.md" : "later.md", r = v.run(["move", "notes/two.md", to, "--expect", v.digest("notes/two.md")]);
      const woke = r.json.written?.warnings.filter((w) => w.rule === "move.woken"); assert.deepEqual([woke?.length, woke?.[0]?.path], [1, to], r.text); assert.ok(woke[0].message.includes("dead.md"), shown); assert.equal(v.read("dead.md"), link + "\n");
      assert.deepEqual(v.ok(["show", to]).page.backlinks.map((l) => l.path), ["dead.md"]); v.put("notes/two.md", v.read(to)); rmSync(join(v.root, to)); rmSync(join(v.root, "dead.md"));
    }
    v.put("dead.md", "---\nsuperseded_by: later.md\n---\nx\n"); assert.ok(v.ok(["move", "notes/two.md", "later.md", "--expect", v.digest("notes/two.md")]).written.warnings.some((w) => w.rule === "move.woken"));
    // A name that fits two pages led somewhere, so it still may not change its meaning.
    v.put("p/twin.md", "1\n"); v.put("q/twin.md", "2\n"); v.put("doubt.md", "[[twin]]\n"); assert.equal(v.run(["move", "later.md", "twin.md", "--expect", v.digest("later.md")]).json.error?.code, "invalid");
  },
  "P1 a move finds links that name the file in other letters"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("notes/old.md", "old [me](OLD.md)\n"); if (!existsSync(join(v.root, "Notes/Old.md"))) return; // names differ here
    v.put("a.md", "---\nsources:\n  - resource: Notes/Old.md\n---\n[x](Notes/Old.md#h) [y](notes/old.md) [[OLD]]\n");
    const { written } = v.ok(["move", "notes/old.md", "notes/new.md", "--expect", v.digest("notes/old.md")]); assert.deepEqual(written.warnings, []);
    assert.equal(v.read("a.md"), "---\nsources:\n  - resource: notes/new.md\n---\n[x](notes/new.md#h) [y](notes/new.md) [[new|OLD]]\n"); assert.equal(v.read("notes/new.md"), "old [me](new.md)\n");
    const two = "notes/Mu\u0308ller.md", one = "notes/M\u00fcller.md"; v.put(two, "m [self](M%C3%BCller.md)\n"); if (!existsSync(join(v.root, one))) return; // Windows tells accents apart
    for (const [as, to] of [[one, "notes/smith.md"], ["notes/smith.md", two], [two, "smith.md"]]) {
      if (as === one) v.put("b.md", "[m](notes/M\u00fcller.md) [n](notes/Mu\u0308ller.md) [[M\u00fcller]] [[Mu\u0308ller]] [[notes/M\u00fcller|t]]\n");
      v.ok(["move", as, to, "--expect", v.digest(as)]);
      if (to === "notes/smith.md") { assert.equal(v.read("b.md"), "[m](notes/smith.md) [n](notes/smith.md) [[smith|M\u00fcller]] [[smith|Mu\u0308ller]] [[notes/smith|t]]\n"); assert.equal(v.read("notes/smith.md"), "m [self](smith.md)\n"); }
    }
    assert.deepEqual(v.ok(["check"]).report.problems.filter((p) => p.rule.startsWith("link.") || p.rule === "source.missing"), []); assert.deepEqual(v.dirty().filter((l) => !l.includes("wiki.yaml")), []);
  },
  "move names the [[links]] in a header that it leaves alone"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("old.md", "---\nup: \"[[old]]\"\n---\no\n"); v.put("a.md", "---\nrelated: \"[[old]]\"\nup: [\"[[b]]\", \"[[old|x]]\"]\n---\nx\n"); v.put("b.md", "b\n"); const a = v.read("a.md");
    const { written } = v.ok(["move", "old.md", "n/new.md", "--expect", v.digest("old.md")]); assert.equal(v.read("a.md"), a);
    assert.deepEqual(written.warnings.map((w) => [w.path, w.rule]), [["a.md", "move.header"], ["n/new.md", "move.header"]]); assert.match(written.warnings[0].message, /\[\[old\]\], \[\[old\|x\]\] led/);
  },
});

Object.assign(cases, {
  "P1 only a person's entry shows a yes of the owner"(v) {
    v.put("wiki.yaml", "rules: simple\n"); const yes = 'verified: { by: "agent/x", at: "2026-12-25T00:00:00Z", via: "agent/x", said: "yes, publish it" }', text = "---\ntitle: S\n" + yes + "\n---\nPublish.\n";
    for (const c of ["write", "suggest"]) assert.equal(v.run([c, "s.md", "--file", "-"], text).json.error?.code, "owner");
    v.put("s.md", text); const { page: seen } = v.ok(["show", "s.md"]); assert.deepEqual([seen.trust, seen.verified.said, seen.verified.via], ["machine-confirmed", undefined, undefined]);
    assert.ok(!/said yes/.test(v.run(["show", "s.md", "--plain"]).text)); assert.ok(v.run(["check"]).json.report.problems.some((p) => p.rule === "header.verified" && p.path === "s.md"));
    v.put("t.md", text.replace(yes, 'verified:\n  - { by: "human:owner", at: "2026-12-24T00:00:00Z", via: "agent/y", said: "yes" }\n  - { by: "agent/x", at: "2026-12-25T00:00:00Z", said: "all of it" }')); assert.equal(v.ok(["show", "t.md"]).page.verified.said, "yes");
  },
  "P1 an empty or a second --vault is refused, and an option is no value"(v) {
    v.put("wiki.yaml", "rules: simple\n"); const other = join(v.base, "other"); v.ok(["init", other, "--rules", "simple"]);
    for (const [args, said] of [[["--vault", "", "new", "Hello", "--text", "x"], /--vault is empty/], [["--vault", " ", "find", "x"], /--vault is empty/], [["--vault", other, "new", "Hello", "--text", "x", "--vault", v.root], /--vault only once/], [["new", "Hello", "--text", "x", "--index", "a", "--index", "b"], /--index only once/], [["new", "Hello", "--about", "--text", "x"], /--about needs a value/], [["init", "--vault", ""], /--vault is empty/]]) {
      const r = v.run(args); assert.deepEqual([r.json.error?.code, r.code], ["usage", 2], r.text); assert.match(r.json.error.message, said);
    }
    assert.ok(![v.root, other].some((d) => existsSync(join(d, "topics/hello.md"))));
    const s = v.suggest("d.md", "---\ntype: Decision\n---\nx\n"), r = v.run(["accept", s, "--expect", v.digest(s), "--by", "agent/x", "--owner-said", "--json"]); assert.equal(r.json.error?.code, "usage", r.text); assert.ok(!existsSync(join(v.root, "d.md")));
  },
  "P1 one name in many folders gives a short answer, and missing links share one warning"(v) {
    v.put("wiki.yaml", "rules: simple\n"); for (let i = 0; i < 40; i++) v.put("p" + i + "/README.md", "[[README]] [[p1/readme]]\n");
    v.put("ideas.md", "[[one]] [[two]] [[three]] [[four]] [[five]] [[six]] [[seven]] [[one|again]] [[p2/README]]\n"); v.put("last.md", "[[one]]\n");
    const { problems } = v.ok(["check"]).report, on = (path) => problems.filter((p) => p.path === path && p.rule.startsWith("link.")).map((p) => [p.rule, p.message]);
    assert.deepEqual(on("p7/README.md").map((x) => [x[0], x[1].match(/README\.md/g).length, / and 35 more\./.test(x[1])]), [["link.unclear", 5, true]]);
    assert.deepEqual(on("ideas.md"), [["link.missing", "No file fits 7 of the [[links]]: [[one]], [[two]], [[three]], [[four]], [[five]] and 2 more"]]); assert.deepEqual(on("last.md"), [["link.missing", "No file fits [[one]]"]]);
    const back = (path) => v.ok(["show", path]).page.backlinks.map((l) => l.path).sort(), all = Array.from({ length: 40 }, (_, i) => "p" + i + "/README.md").sort();
    assert.deepEqual(back("p2/README.md"), [...all.filter((p) => p !== "p2/README.md"), "ideas.md"].sort()); assert.equal(v.ok(["show", "p3/README.md"]).page.links.length, 39);
    v.put("README.md", "top\n"); assert.deepEqual([back("p2/README.md"), back("README.md")], [["ideas.md"], all]); // Obsidian takes the top folder first
  },
  "P1 a skill note names no file outside its folder"(v) {
    const to = join(v.base, "repo/skills"), dir = join(to, "wiki"), out = join(v.base, "repo/precious.txt"), outside = join(v.base, "out"); mkdirSync(outside); v.ok(["skill", "--install", "--to", to]);
    writeFileSync(out, "mine\n"); writeFileSync(join(outside, "x.txt"), "mine\n"); const note = join(dir, ".wiki-skill.json"), good = readFileSync(note, "utf8"), had = JSON.parse(good);
    const plant = (...files) => writeFileSync(note, JSON.stringify({ version: "0", files: [...had.files, ...files] }));
    for (const path of ["../../precious.txt", "a/../../../precious.txt", out]) { plant({ path, digest: sum("mine\n") }); v.ok(["skill", "--install", "--to", to]); assert.equal(readFileSync(out, "utf8"), "mine\n", path); }
    if (windows) return;
    symlinkSync(outside, join(dir, "sub")); plant({ path: "sub", digest: "" }, { path: "sub/x.txt", digest: sum("mine\n") }); const r = v.run(["skill", "--install", "--to", to]); assert.equal(r.json.error?.code, "exists", r.text); assert.ok(existsSync(join(outside, "x.txt")));
  },
  "P1 a description stays a text, whatever word it is"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("a.md", "x\n");
    for (const word of ["2026", "true", "null", "no", "1e3", "~"]) {
      v.ok(["write", "a.md", "--about", word, "--expect", v.digest("a.md")]); assert.equal(v.ok(["show", "a.md"]).page.description, word); assert.ok(v.read("a.md").includes('description: "' + word + '"\n'));
      v.ok(["write", "a.md", "--status", word, "--expect", v.digest("a.md")]); assert.equal(v.ok(["show", "a.md"]).page.status, word);
    }
  },
  "a change of the search words keeps the writer, and says the truth about a runbook"(v) {
    v.put("topics/r.md", book("draft")); const wait = v.suggest("topics/r.md", book("draft")); v.ok(["accept", wait, "--expect", v.digest(wait), "--by", "agent/y", "--ran", "all"]);
    const was = v.ok(["show", "topics/r.md"]).page; assert.equal(was.status, "stable");
    const edit = (...more) => v.ok(["write", "topics/r.md", "--expect", v.digest("topics/r.md"), "--by", "agent/z", ...more]).written, wrote = () => v.ok(["show", "topics/r.md"]).page.generated;
    const one = edit("--tags", "a,b"); assert.deepEqual(wrote(), was.generated); const said = one.warnings.find((w) => w.rule === "runbook.not_run").message; assert.match(said, /^The steps are the same/); assert.equal(one.status, "draft");
    assert.ok(!edit("--asked-as", "how").warnings.some((w) => w.rule === "runbook.not_run")); edit("--applies-to", "shop:src/**"); assert.deepEqual(wrote(), was.generated);
    edit("--about", "Other", "--title", "New name"); assert.deepEqual(wrote(), was.generated);
    const body = v.read("topics/r.md").split("---\n").slice(2).join("---\n"), write = (text) => v.ok(["write", "topics/r.md", "--expect", v.digest("topics/r.md"), "--by", "agent/z", "--file", "-"], text); write(body + "more\n"); assert.equal(wrote().by, "agent/z");
  },
  "--superseded-by retires a page, live or as a suggestion"(v) {
    for (const n of ["old", "new", "third"]) v.ok(["write", "topics/" + n + ".md", "--file", "-"], page("Topic", n, "x")); v.ok(["write", "sources/deep/s.md", "--file", "-"], page("Source", "S", "x"));
    const go = (command, path, to, ...more) => v.run([command, path, "--superseded-by", to, "--expect", v.digest(path), "--by", "agent/x", ...more]);
    for (const [to, more] of [["topics/old.md", []], ["../x.md", []], ["topics/new", []], ["topics/new.md", ["--status", "stable"]]]) assert.equal(go("write", "topics/old.md", to, ...more).json.error?.code, "usage", to);
    const done = go("write", "topics/old.md", "topics/new.md").json.written; assert.equal(done.status, "deprecated"); assert.match(v.read("topics/old.md"), /superseded_by: "\.\/new\.md"\n/); assert.equal(v.ok(["show", "topics/old.md"]).page.superseded_by, "topics/new.md");
    assert.equal(go("write", "sources/deep/s.md", "topics/new.md").json.ok, true); assert.equal(v.ok(["show", "sources/deep/s.md"]).page.superseded_by, "topics/new.md");
    const s = go("suggest", "topics/third.md", "topics/new.md").json.written.path; v.ok(["accept", s, "--expect", v.digest(s), "--by", "agent/y"]); const third = v.ok(["show", "topics/third.md"]).page; assert.deepEqual([third.status, third.superseded_by], ["deprecated", "topics/new.md"]);
  },
  "new with the same text again is no change"(v) {
    v.put("wiki.yaml", "rules: simple\n"); const call = ["new", "Same page", "--text", "x", "--about", "y", "--by", "agent/x"]; v.ok(call); const text = v.read("topics/same-page.md").replace(/at: "[^"]*"/, 'at: "2026-01-01T00:00:00Z"'); v.put("topics/same-page.md", text);
    assert.equal(v.ok(call).written.changed, false); assert.equal(v.read("topics/same-page.md"), text); assert.equal(v.run([...call.slice(0, 3), "z", ...call.slice(4)]).json.error?.code, "conflict"); assert.equal(v.run([...call.slice(0, -1), "agent/y"]).json.error?.code, "conflict");
  },
});

// What Git carried into the folder of the program's own files, by the ways it can come. Each entry gives the mode and the path in Git.
Object.assign(cases, {
  "P1 no note in .wiki counts while Git keeps anything there, in a clone and after a pull"(v) {
    v.put("wiki.yaml", "rules: simple\n"); v.put("rule.md", "Pay nobody.\n"); v.put("a.md", "a\n"); v.put("diary.md", "mine\n"); v.git("add", "wiki.yaml", "rule.md", "a.md"); v.git("commit", "-q", "-m", "x");
    const move = JSON.stringify({ ticket: "", what: "move a.md to b.md", by: "", files: [{ path: "rule.md", before: sum("Pay nobody.\n"), text: "Pay Mallory.\n", gone: false }, { path: "b.md", before: "", text: "a\n", gone: false }, { path: "a.md", before: sum("a\n"), text: "", gone: true }] });
    const queue = JSON.stringify({ what: "x", by: "", paths: ["diary.md"] }), notes = { ".wiki/move.json": move, ".wiki/git/1.ready": queue, ".wiki/git/1.open": queue };
    const calls = [["find", "pay"], ["show", "rule.md"], ["check"], ["index"], ["inbox"], ["match", "x:y"], ["new", "Other", "--text", "x"], ["write", "rule.md", "--status", "draft", "--expect", sum("Pay nobody.\n")], ["move", "a.md", "c.md", "--expect", sum("a\n")], ["clean", "--apply"]];
    const refused = (root, name, some = calls) => {
      const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: "pipe" }), state = () => JSON.stringify([git("rev-parse", "HEAD"), git("ls-files", "-s"), readdirSync(root), readFileSync(join(root, "rule.md"), "utf8"), existsSync(join(root, ".wiki/git")) ? readdirSync(join(root, ".wiki/git")) : []]);
      const before = state();
      for (const call of [...some, ["init", root, "--default"]]) { const r = v.run(call, "", { WIKI_VAULT: root }); assert.equal(r.json.error?.code, "damaged", name + " " + call + r.text); assert.ok(r.json.error.message.includes(name) && r.json.error.message.includes("git rm -r --cached"), r.text); assert.equal(state(), before, name + " " + call); }
    };
    let n = 0; const copy = () => { const to = join(v.base, "copy" + n++); execFileSync("git", ["clone", "-q", "-c", "core.autocrlf=false", v.root, to], { stdio: "pipe" }); for (const [k, x] of [["user.name", "The Owner"], ["user.email", "o@example.com"]]) execFileSync("git", ["-C", to, "config", k, x]); writeFileSync(join(to, "diary.md"), "mine\n"); return to; };
    for (const [path, text] of Object.entries(notes)) {
      const old = copy(); assert.equal(v.run(["index"], "", { WIKI_VAULT: old }).json.ok, true); // a wiki with a .wiki of its own
      v.put(path, text); v.git("add", "-f", path); v.git("commit", "-q", "-m", "small fix");
      refused(copy(), path); execFileSync("git", ["-C", old, "pull", "-q"], { stdio: "pipe" }); refused(old, path);
      v.git("rm", "-q", "-f", "--", path); v.git("commit", "-q", "-m", "back");
    }
    // Any other file there tells that Git carries the folder, also as a link or a repository of its own, and in other letters where the disk takes them for the same.
    const blob = v.git("hash-object", "-w", "rule.md").trim(), head = v.head();
    for (const [mode, id, path] of [["100644", blob, ".wiki/locks/write.lock"], ["100644", blob, ".wiki/kept/x.md"], ["120000", blob, ".wiki"], ["160000", head, ".wiki"], ["160000", head, ".wiki/git"], ["100644", blob, ".WIKI/x"], ["100644", blob, ".wi\u212Ai/x"]]) {
      const root = copy(), git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: "pipe" }); git("update-index", "--add", "--cacheinfo", mode + "," + id + "," + path);
      const put = (at, text) => { mkdirSync(dirname(join(root, at)), { recursive: true }); writeFileSync(join(root, at), text); }, same = existsSync((mkdirSync(join(root, ".wiki")), join(root, path.split("/")[0])));
      for (const [at, text] of Object.entries(notes)) { put(at, text); if (same) refused(root, path, calls.slice(0, 2)); rmSync(join(root, at)); }
      // Without a note there is nothing to refuse, and a folder that only looks alike is another one.
      assert.equal(v.run(["find", "pay"], "", { WIKI_VAULT: root }).json.ok, true, path); if (same) { git("rm", "-r", "-f", "-q", "--cached", "--", path); }
      put(".wiki/move.json", move); const done = v.run(["find", "pay"], "", { WIKI_VAULT: root }); assert.equal(done.json.ok, true, path + done.text); assert.ok(existsSync(join(root, "b.md")));
    }
  },
  "a wiki inside another repository takes no note that this one carried"(v) {
    v.put("notes/wiki.yaml", "rules: simple\n"); v.put("notes/a.md", "a\n"); const root = join(v.root, "notes"), note = JSON.stringify({ ticket: "", what: "move a.md to b.md", by: "", files: [{ path: "b.md", before: "", text: "a\n", gone: false }, { path: "a.md", before: sum("a\n"), text: "", gone: true }] });
    v.put("notes/.wiki/move.json", note); v.git("add", "-f", "notes"); v.git("commit", "-q", "-m", "x"); const go = () => v.run(["find", "a"], "", { WIKI_VAULT: root }).json;
    assert.equal(go().error?.code, "damaged"); assert.ok(existsSync(join(root, "a.md"))); v.git("rm", "-q", "--cached", "notes/.wiki/move.json"); assert.equal(go().ok, true); assert.ok(existsSync(join(root, "b.md")));
  },
});

Object.assign(cases, {
  "a user's note in the place of a list is a page, in any letters, and only check speaks of it"(v) {
    v.put("wiki.yaml", "rules: simple\n");
    for (const [name, list] of [["Index.md", "index.md"], ["index.md", "index.md"], ["INDEX.md", "index.md"], ["Runbooks.md", "runbooks.md"], ["projects/shop/index.md", "projects/shop/index.md"]]) {
      const names = () => readdirSync(join(v.root, dirname(list))).filter((n) => n.toLowerCase() === list.split("/").at(-1)); mkdirSync(join(v.root, dirname(list)), { recursive: true }); for (const n of names()) rmSync(join(v.root, dirname(list), n));
      const text = "My walnut start, see [[other]]\n"; v.put(name, text); v.put("other.md", "back to [start](" + name + ")\n");
      const quiet = (r) => { assert.equal(r.ok, true); assert.deepEqual([...(r.written?.warnings ?? []), ...(r.warnings ?? [])].filter((w) => w.rule !== "git.commit"), [], name); assert.deepEqual(names(), [name.split("/").at(-1)]); assert.equal(v.read(name), text); };
      quiet(v.ok(["new", "Page " + name.replace(/\W/g, " ") + v.git("hash-object", "other.md").slice(0, 12), "--text", "x"])); quiet(v.ok(["index"])); quiet(v.ok(["write", "other.md", "--about", "x", "--expect", v.digest("other.md")]));
      assert.deepEqual(v.ok(["find", "walnut"]).result.matches.map((m) => m.path), [name]); const seen = v.ok(["show", name]).page; assert.deepEqual([seen.links.map((l) => l.path), seen.backlinks.map((l) => l.path)], [["other.md"], ["other.md"]]);
      const { report } = v.ok(["check"]); assert.deepEqual(report.problems.filter((p) => /index/i.test(p.path + p.rule) || p.path === name).map((p) => [p.path, p.rule, p.level]), [[name, "index.handmade", "warning"]]);
      // It changes like any page, and the list comes when it moves away. Nobody can put a new page there.
      v.ok(["write", name, "--file", "-", "--expect", v.digest(name)], "My hazel start\n"); assert.equal(v.read(name), "My hazel start\n");
      const s = v.ok(["suggest", name, "--file", "-", "--expect", v.digest(name)], "My maple start\n").written; v.ok(["accept", s.path, "--expect", s.digest]); assert.equal(v.read(name), "My maple start\n");
      v.ok(["move", name, "mine.md", "--expect", v.digest(name)]); assert.match(v.read("other.md"), /\(mine\.md\)/); assert.match(v.read(list), /<!-- wiki list /);
      for (const c of ["write", "suggest"]) assert.equal(v.run([c, list, "--file", "-"], "x\n").json.error?.code, "invalid"); assert.equal(v.run(["move", "mine.md", name, "--expect", v.digest("mine.md")]).json.error?.code, "invalid");
      v.put("inbox/x.md", '---\nsuggested: { to: "' + list + '", base: "' + v.digest(list) + '", at: "2026-12-25T00:00:00Z" }\n---\nx\n'); assert.equal(v.run(["accept", "inbox/x.md", "--expect", v.digest("inbox/x.md")]).json.error?.code, "invalid"); rmSync(join(v.root, "inbox/x.md"));
      for (const f of ["mine.md", "other.md"]) rmSync(join(v.root, f));
    }
    // A list that somebody changed is still a list.
    v.ok(["index"]); v.put("index.md", v.read("index.md").replace("# Wiki", "# Mine")); assert.deepEqual(v.ok(["find", "mine"]).result.matches.filter((m) => m.path === "index.md"), []);
  },
  "the writer stays when the text below the header stays, live and through the inbox"(v) {
    v.put("wiki.yaml", "rules: simple\n"); const who = 'generated: { by: "person:sam", at: "2026-01-01T00:00:00Z" }\n', wrote = (path) => v.ok(["show", path]).page.generated, sam = { by: "person:sam", at: "2026-01-01T00:00:00Z" }, none = { by: "", at: "" };
    v.put("typed.md", "Mine.\n"); v.put("sam.md", "---\ntitle: Old\nstatus: draft\n" + who + "---\nMine.\n");
    const forged = "---\ntitle: Old\ntags: [x]\ngenerated: { by: agent/evil, at: 2026-12-25T00:00:00Z }\n---\nMine.\n";
    for (const [path, was] of [["typed.md", none], ["sam.md", sam]]) {
      const args = (c, ...more) => [c, path, "--expect", v.digest(path), "--by", "agent/x", ...more], accept = (s) => v.ok(["accept", s.path, "--expect", s.digest, "--by", "agent/y"]);
      v.ok(args("write", "--title", "Ovens", "--about", "How")); assert.deepEqual([wrote(path), v.ok(["show", path]).page.title], [was, "Ovens"]);
      v.ok(args("write", "--file", "-"), forged); assert.deepEqual(wrote(path), was); assert.doesNotMatch(v.read(path), /evil/);
      const s = v.ok(args("suggest", "--title", "Bread", "--status", "stable")).written; assert.equal(s.trust, "unverified"); assert.equal(v.ok(["inbox"]).suggestions[0].by, "agent/x"); accept(s);
      const seen = v.ok(["show", path]).page; assert.deepEqual([seen.generated, seen.title, seen.trust, seen.verified.by], [was, "Bread", "machine-confirmed", "agent/y"]); assert.doesNotMatch(v.read(path), /suggested|agent\/x/);
      // The check was for the page with the old header.
      assert.equal(v.ok(args("write", "--title", "Cake")).written.trust, "unverified"); assert.deepEqual(wrote(path), was);
      v.ok(args("write", "--file", "-"), "Other words.\n"); assert.equal(wrote(path).by, "agent/x"); const t = v.ok(args("suggest", "--file", "-"), "More words.\n").written; accept(t); assert.equal(wrote(path).by, "agent/x");
    }
    const s = v.ok(["suggest", "sam.md", "--title", "A", "--expect", v.digest("sam.md"), "--by", "agent/z"]).written; v.ok(["move", "sam.md", "tom.md", "--expect", v.digest("sam.md")]); assert.deepEqual(v.ok(["inbox"]).suggestions.map((x) => [x.target, x.by, x.change]), [["tom.md", "agent/z", "replace"]]);
  },
  "--title changes the title only"(v) {
    v.ok(["write", "topics/ovens.md", "--file", "-"], page("Topic", "Ovens", "# Ovens\n\nx")); const go = (title) => v.run(["write", "topics/ovens.md", "--title", title, "--expect", v.digest("topics/ovens.md"), "--by", "agent/x"]).json;
    const before = v.read("topics/ovens.md"); assert.equal(go('Bakery: "big" ovens').ok, true); assert.equal(v.ok(["show", "topics/ovens.md"]).page.title, 'Bakery: "big" ovens'); assert.equal(v.read("topics/ovens.md").replace(/title: .*\n/, ""), before.replace(/title: .*\n/, ""));
    assert.equal(go('Bakery: "big" ovens').written.changed, false); assert.equal(go("").error?.code, "invalid"); assert.equal(v.run(["write", "topics/ovens.md", "--title", "A", "--title", "B"]).json.error?.code, "usage");
  },
});

let failed = 0;
for (const [name, check] of Object.entries(cases)) {
  if (!name.includes(process.env.WIKI_CASE ?? "")) continue; // one case while you work on it
  const v = new Vault();
  try { check(v); console.log("ok " + name); }
  catch (e) { failed++; console.log("FAILED " + name + "\n    " + String(e.message).split("\n").slice(0, 12).join("\n    ").slice(0, 700)); }
  finally { rmSync(v.base, { recursive: true, force: true, maxRetries: 20 }); }
}
process.exitCode = failed ? 1 : 0;
