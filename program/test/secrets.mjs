// Tries to store secrets as real processes, each in its own write, and reads the Git history afterwards.
// Every value is made up at run time, so this file holds no line that looks like a secret.
// All cases run even when one fails. Messages name the form, never the value.
// Usage: node test/secrets.mjs <path of the wiki program> [rounds]
import { spawnSync, execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const program = resolve(process.argv[2] ?? ""), rounds = Number(process.argv[3] ?? 2);
const small = "abcdefghijklmnopqrstuvwxyz", digits = "0123456789", hex = "0123456789abcdef", letters = small + small.toUpperCase() + digits;
const from = (set, n) => Array.from({ length: n }, () => set[randomInt(set.length)]).join("");
// A real key of this length holds a digit nearly always. Without the fixed "a7" one run in some hundred would fail by chance.
const key = (n = 40, set = letters) => "a7" + from(set, n - 2);
const base64 = (text) => Buffer.from(text).toString("base64");

/** What must be refused: the text before a fresh value, the value, and the text behind it. */
const secrets = {
  "AWS command output": () => ['  "SecretAccessKey": "', key(40, letters + "+/"), '",'],
  "SECRET_KEY=": () => ["SECRET_KEY=", key(), ""],
  "DJANGO_SECRET_KEY with quotes": () => ['DJANGO_SECRET_KEY = "', key(50), '"'],
  "Django's own signs": () => ["SECRET_KEY = 'django-insecure-", key(50, small + digits + "!@#%^&*(-_=+)"), "'"],
  "ENCRYPTION_KEY=": () => ["ENCRYPTION_KEY=", key(), ""],
  "ENCRYPTION_KEY in hex": () => ["export ENCRYPTION_KEY=", key(64, hex), ""],
  "ENCRYPTION_KEY in base64": () => ["ENCRYPTION_KEY: ", key(43, letters + "+/") + "=", ""],
  "a key in TypeScript": () => ['const signingKey: string = "', key(), '";'],
  "a key in Python": () => ['os.environ["SECRET_KEY_BASE"] = "', key(), '"'],
  "a named option": () => ["deploy --secret-key ", key(), " --force"],
  "a table": () => ["| SESSION_SECRET_V2 | `", key(), "` |"],
  "Authorization: Basic": () => ["Authorization: Basic ", base64("admin:" + key(16)), ""],
  "curl with Basic": () => ['curl -H "Authorization: Basic ', base64("me:" + key(9)), '" https://example.com'],
  "Slack webhook": () => ["https://hooks.slack.com/services/T" + from(digits, 8) + "/B" + from(digits, 8) + "/", key(24), ""],
  "Hugging Face token": () => ["use hf_", key(34), " here"],
  "aws_secret_access_key": () => ["aws_secret_access_key = ", key(), ""],
  "Authorization: Bearer": () => ["Authorization: Bearer ", key(), ""],
};
/** What must be stored: names, references, placeholders, hashes and paths. */
const harmless = [
  "primary_key = users_id", "cache_key: tool-output", "cache_key: tool-output-v2-2026-12-25-long", "The commit " + key(40, hex), "cache_key = " + key(64, hex),
  "Set SECRET_KEY in the environment.", "SECRET_KEY=$FOO", "SECRET_KEY=${PRODUCTION_SECRET_KEY_V2}", "SECRET_KEY=op://example/production-1/secret-key-2", 'SECRET_KEY = os.environ["SECRET_KEY"]',
  "SECRET_KEY: process.env.SECRET_KEY_V2_PRODUCTION", "SECRET_KEY=<40 random letters and digits>", "ENCRYPTION_KEY=your-key-here", "secret_key_path: projects/web-shop/notes/note-0013-capability",
  "Authorization: Basic <base64 of user:password>", "Basic authentication with OAuth2 is off", "Authorization: Basic $CREDENTIALS", "https://hooks.slack.com/" + "services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX",
  "The hf_transfer_max_parallel_downloads2 option", "idempotency_key: " + randomUUID(), "sort_key: created-at-2026-12-25-ascending", "token_count: 128000", "The tokenizer: cl100k_base", "keyboard: internationalization2",
  "secret: projects/web-shop/notes/note-0013-capability", "| token | what it does in version 2 |",
];

const base = mkdtempSync(join(tmpdir(), "wiki-secrets-")), vault = join(base, "vault");
mkdirSync(join(vault, "projects"), { recursive: true });
const git = (...args) => execFileSync("git", ["-C", vault, ...args], { encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 28 });
let n = 0;
const store = (line, command = "write", header = "") => {
  const path = "topics/p" + ++n + ".md";
  const text = "---\ntype: Topic\ntitle: Page " + n + "\ndescription: About page " + n + "\nstatus: stable\nsources:\n  - resource: https://example.com\ngenerated: { by: agent/e2e, at: 2026-12-25T00:00:00Z }\n" + header + "---\nText\n\n" + line + "\n";
  const r = spawnSync(program, [command, path, "--file", "-"], { env: { PATH: process.env.PATH, HOME: base, WIKI_VAULT: vault }, input: text, encoding: "utf8" });
  return { path, text: r.stdout, json: JSON.parse(r.stdout) };
};
let failed = 0;
const check = (name, body) => { try { body(); console.log("ok " + name); } catch (e) { failed += 1; console.log("FAIL " + name + ": " + e.message.split("\n")[0]); } };

try {
  git("init", "-q"); git("config", "user.name", "e2e"); git("config", "user.email", "e2e@example.com"); git("commit", "-q", "--allow-empty", "-m", "start");
  const values = [];
  for (const [name, make] of Object.entries(secrets)) check("refused: " + name, () => {
    for (let i = 0; i < rounds; i++) {
      const [before, value, behind] = make();
      values.push([name, value]);
      const r = store(before + value + behind, i % 2 ? "suggest" : "write");
      assert.equal(r.json.error?.code, "secret", "stored, or refused for another reason");
      assert.ok(!r.text.includes(value.slice(0, 12)), "the answer shows the value");
      assert.ok(!existsSync(join(vault, r.path)), "the page exists");
    }
  });
  for (const command of ["write", "suggest"]) check("refused: a key in an asked_as line, " + command, () => {
    const value = key();
    values.push(["asked_as", value]);
    const r = store("x", command, "asked_as:\n  - how to log in\n  - 'login fails with SECRET_KEY=" + value + "'\n");
    assert.equal(r.json.error?.code, "secret", "stored, or refused for another reason");
    assert.ok(!r.text.includes(value.slice(0, 12)), "the answer shows the value");
  });
  for (const [i, line] of harmless.entries()) check("stored: " + line.slice(0, 44) + " (" + i + ")", () => assert.equal(store(line).json.error?.code, undefined, "refused"));
  check("no secret is in the Git history", () => {
    const all = git("log", "-p", "--all");
    const found = new Set(values.filter(([, value]) => all.includes(value)).map(([name]) => name));
    assert.equal(found.size, 0, [...found].join(", "));
  });
} finally { rmSync(base, { recursive: true, force: true, maxRetries: 20 }); }
console.log(failed ? failed + " failed" : "all passed");
process.exitCode = failed ? 1 : 0;
