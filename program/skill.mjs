// Puts the files of skills/wiki/ into skill_files.blood, because Blood has no way to take a file in at build time.
// Usage, after each change in skills/wiki/: node skill.mjs. test/start.mjs fails when somebody forgot it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), from = join(here, "../skills/wiki");
const files = readdirSync(from, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith("."))
  .map((e) => join(e.parentPath ?? e.path, e.name).slice(from.length + 1).replaceAll("\\", "/")).sort();
const parts = files.map((name) => {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(join(from, name)));
  if (text.includes("\r")) throw new Error(name + " has the line ends of Windows");
  let marks = "#";
  while (text.includes('"' + marks)) marks += "#";
  return "    (" + JSON.stringify(name) + ", r" + marks + '"' + text + '"' + marks + "),\n";
});
writeFileSync(join(here, "skill_files.blood"), "namespace wiki\n\n// Made by skill.mjs from skills/wiki/. Change the files there, and run it again.\n\n"
  + "/// The files of the skill, each with its text.\npub const SKILL_FILES: [(str, str); " + files.length + "] = [\n" + parts.join("") + "]\n");
