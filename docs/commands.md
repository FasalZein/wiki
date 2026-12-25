# Commands

```
wiki [--vault DIR] COMMAND
```

The wiki is `--vault DIR`, else the folder in `WIKI_VAULT`, else the default wiki. The path of the default wiki is the one line in `~/.config/wiki/vault`, or in `$XDG_CONFIG_HOME/wiki/vault`. On Windows `~` is `%USERPROFILE%`, unless `HOME` is set. `init` writes this file. When its path is no wiki, commands stop with the code `settings` and name the file.

`wiki help` lists all commands. `wiki help COMMAND` and `wiki COMMAND --help` explain one, with an example. The answer to an unknown command or option names the nearest one, or the options that there are.

Options for every command:

| Option | Meaning |
|---|---|
| `--vault DIR` | which wiki |
| `--plain`, `--json` | choose the output. A terminal gets plain text, a pipe gets JSON |
| `--index FILE` | where the search index is; it must be outside the wiki |
| `--` | what follows is not an option |

An option that may not be repeated is refused when it comes twice, also `--vault`. A value follows its option after a blank, not after `=`. An empty `--vault` is refused, and so is the name of an option as a value: that is what a script gives when a variable is empty. A text that is such a name goes in with `--file -`.

`version` and `match` always print text, and so does `help` without `--json`. `patterns` always prints JSON. `--file -` reads standard input.

## Start

### `init [DIR] [--rules strict|simple] [--default] [--by NAME]`

Makes a folder a wiki: it writes `wiki.yaml`, adds the lists and `.obsidian/workspace*` to `.gitignore`, starts a Git repository and writes the lists. It also writes `.gitattributes` with the line `*.md -text`, so that Git gives a page the same line ends on every computer. When there is a `.gitattributes` already, or pages are in Git, it writes none, and warns with `git.line_ends` when the line is needed. Files that are there stay as they are, and are not committed. Without `DIR` it takes `--vault`, or else the current folder. It warns about a folder such as `Inbox/`, which differs from one of the program's folders only in capital letters, and when Git does not know your name or email.

**Rules.** Without `--rules`, an empty folder gets the strict rules, and a folder that holds Markdown pages the simple ones; `why` in the answer says so. A folder with the project pages of an older wiki keeps the strict rules. In a wiki that exists, `init` answers `exists` and says how to change the rules: write them in `wiki.yaml`.

**Default wiki.** `init` makes the new wiki the default when there is no default file and `WIKI_VAULT` is not set. `--default` makes it the default in any case. For a wiki that exists, `init DIR --default` changes only the default. `default` in the answer holds the `file`, the `vault` in it, and `written`.

### `new TITLE`

Makes a page and writes its header.

| Option | Meaning |
|---|---|
| `--about TEXT` | the description; the strict rules need it |
| `--text TEXT`, `--file FILE` | the body, without a header |
| `--source WHERE` | a source; may be repeated. Without one the source is the writer, when that is `person:NAME` (a `Project` page gets none). With another writer the strict rules need `--source` |
| `--project NAME` | put the page into this project and link to the project page, which must exist |
| `--personal` | put the page into `personal/` |
| `--type TYPE` | `Topic` (default), `Runbook`, `Decision`, `Lesson`, `Source` or `Project` |
| `--name FILE-NAME` | the file name, when the title gives none or you want another |
| `--tags A,B` | tags, with commas between them |
| `--asked-as TEXT` | how a person would ask for the page; may be repeated |
| `--applies-to REPO:GLOB` | files that the page is about; may be repeated |
| `--suggest` | put the page into the inbox, and not live |
| `--by NAME` | who wrote it, stored as you give it, such as `agent/x`. The default is `person:` and your user name |

A runbook starts as a draft. With the strict rules a decision and a personal page do too. A runbook without text gets the six headings. With the strict rules a text for a runbook needs them, and the refusal shows them. `new` never replaces a page. The same call again is no change.

## Read

### `find WORDS`

Searches the pages. Put several words in quotes.

| Option | Meaning |
|---|---|
| `--project NAME`, `--personal` | only this project, or only personal pages |
| `--type TYPE`, `--status STATUS` | only these pages; a page without a status counts as stable |
| `--limit N` | how many results; 20 by default |
| `--deprecated`, `--inbox`, `--archive` | also search replaced pages, suggestions, the archive |
| `--github`, `--sessions`, `--since`, `--timeout` | see [Search outside the wiki](#search-outside-the-wiki) |

### `show PATH [--section HEADING]`

Prints a page with its digest, trust, age and backlinks. JSON also has its links, sources and `applies_to`. `--section` prints one part.

### `inbox`

Lists the suggestions that wait, with target, digest, whether the owner is needed (also when the live page cannot be read), and whether each is `new`, `replace` or `outdated` (the page changed since). When the owner approved the live page, `approval` says when, and for a yes that an agent passed on also `via` and `said`.

### `match FILE`

Prints `Title (path)` for each live page whose `applies_to` covers the file. `FILE` is a path, or `repository:path`. It prints nothing when no page does, or when the file is in no Git repository. The repository name is the last part of its `origin` address, so worktrees and renamed folders work; without an origin it is the name of the main checkout's folder. A relative file name with a colon goes in as `./name`. On Windows a path such as `C:\code\shop\a.ts` works too.

### `patterns`

Path, title and `applies_to` of every live page, as JSON.

## Change

Each change goes into Git. `--by NAME` says who makes it. `--by` cannot start with `human:`, and a `--by` or a path that looks like a secret is refused. A path must have the same capital and small letters as on the disk. On Windows it may have `\` for `/`, and names that Windows cannot hold, such as `con.md`, are refused.

### `write PATH [--file FILE] [--expect DIGEST] [--by NAME]` and options for the header

Stores a page. To replace a page, give the digest that `show` printed; it proves which text you changed. The same text again is no change, also from another writer.

- **A text without a header** is enough for a page that exists. The page keeps its header, also keys that the program does not know, and gets the new text. A `verified` entry goes away, because nobody checked the new text.
- **`--by NAME`** removes `verified`, with or without a header in the file. When the text below the header is new, it also sets `generated` to this name and the time. When that text stays, the writer stays: `generated` is as it was, and a page that had none gets none.
- **`--title`, `--about`, `--status`, `--tags`, `--asked-as` and `--applies-to`** change these lines of the header. They replace the whole line, and an empty value removes it. Without `--file` only the header changes.
- **`--superseded-by PATH`** retires the page: PATH in the wiki replaces it, and the status becomes `deprecated`. An empty value removes only the line, so give a `--status` too.
- A runbook that loses its check becomes a draft, also when only its header changed. The warning `runbook.not_run` says which it was.
- `via` and `said` in `verified` are refused in an entry that names no person: they are for a yes of the owner.

`write` refuses a header with a `human:` entry, a page that the owner approved, and a damaged page that can [hide an approval](#owner-approval). With the strict rules it also refuses decisions and personal pages unless they are drafts.

### `suggest PATH [--file FILE] [--expect DIGEST] [--by NAME]` and options for the header

Puts a page, or a change of one, into `inbox/`. It takes the same options as `write`. For a page that exists, `--expect` with the digest from `show` is needed. With the simple rules it also takes a note without a header. The same suggestion twice is refused. A suggestion with the text that is live asks for a new check of it. `suggested` in the header names who suggested it, and `inbox` shows that name as `by`, because the writer of the text can be somebody else.

### `move OLD NEW --expect DIGEST [--by NAME]`

Moves or renames a page, and repairs every link to it and every relative link in it, in one commit. `--expect` takes the digest that `show` printed.

- **What is repaired:** Markdown links and pictures, with `#heading`, encoded signs and link definitions; `[[links]]` with `#heading` and `|text`; `superseded_by`; `sources` that name the page; and the targets of waiting suggestions. Only the target of a link changes, and a reader sees the same words: `[[old]]` becomes `[[new|old]]`. When the new place would take the name in a `[[link]]` to another page, that link gets a path. A link that names the file in other letters, as a Mac allows, is found too. Code, raw HTML and old pages in `archive/` stay as they are. `[[links]]` in a header stay too, and the warning `move.header` names them. `pages` in the answer names the other files that changed.
- **All or nothing.** It refuses when the digest is old, when there is a file at NEW, when NEW breaks the rules for places, when the links of any live or waiting page cannot be read, and when a link cannot be repaired safely or would lead to another page than before. A link that leads to no file now does not stop a move to the name it waits for: it leads to the page then, and the warning `move.woken` names the pages with such links. Under the strict rules a project page stays in its folder, and a page without an approval that is no draft does not move into or out of `personal/`. A new name that differs only in capital letters needs two moves.
- **Approvals.** A check that counted for the text before the move counts for it after: the program sets `text` to the new digest, and `was` keeps the digest of the text that somebody saw. A page that had changed since its check stays `changed-since-check`. Anybody may move a page that the owner approved.
- **After a crash** the next command of any kind finishes the move first. When somebody changed one of the files in between, that file stays as it is, and that command stops once with `conflict` and names it. The note of the move is `.wiki/move.json`. When it names anything that no move writes, every command stops with `damaged` and changes nothing until you remove the note: it can have come with a copy of somebody else's wiki. The same happens to any note while [Git keeps files in `.wiki`](format.md#the-programs-own-files).

### `accept INBOX-PATH --expect DIGEST [--by NAME | --owner-said TEXT --by agent/NAME | --owner] [--ran TEXT]`

Makes the suggestion with this digest live. `show` and `inbox` give the digest.

- `--by NAME` records that NAME checked it.
- `--owner-said TEXT --by agent/NAME` records the owner's approval that an agent passes on. The agent showed the owner this text, and the owner said yes in the words in TEXT. The words and the agent are stored with the digest of the text. Words that look like a secret are refused.
- `--owner` records the owner's approval, when the owner runs the command.
- With none of them, no new check is recorded, and a `verified` entry that the suggestion brought along is removed, unless its digest names this very text.
- The record holds a digest of the text. A later change by hand makes the trust `changed-since-check`.
- A runbook stays a draft unless `--ran` names the steps that were run.
- When the live page changed after the suggestion was made, `accept` refuses it.

### `reject INBOX-PATH --expect DIGEST --reason TEXT [--by NAME]`

Moves the suggestion with this digest to `archive/inbox/` with the reason. When another suggestion lies at the path by now, the answer is `conflict`.

## Care

### `check [--repo NAME=CHECKOUT]`

Checks every page: the rules in [format.md](format.md), secrets, unresolved merge marks, links and lists. With `--repo`, which may be repeated, it also asks Git whether files in `applies_to` changed after the page was checked. The exit status is 1 when there are errors. The warning `skill.version` says that an installed [skill](#skill-name---list---install---to-dir---replace) comes from another version of the program.

### `clean [--apply] [--by NAME]`

Lists replaced pages and suggestions older than 30 days. `--apply` moves them to `archive/` and removes unfinished files that a killed writer left. A page stays when a live page or a list you wrote links to it, also by a `[[link]]`. Nothing moves while the links of a live or waiting page cannot be read. Links inside such a page are not repaired; `move` repairs them, but it does not move pages into the archive.

### `index [--by NAME]`

Writes the lists again, for example after `git pull`. It also commits changes that still wait.

### `sync [--full]`

Brings the search index up to date. Commands that need it do this themselves. `--full` reads every page.

### `skill [NAME] [--list] [--install [--to DIR] [--replace]]`

The skill tells an agent how to use the wiki. Its files are part of the program, so it needs no wiki.

- `wiki skill` prints `SKILL.md`, `wiki skill NAME` another file, and `wiki skill --list` the names. These print text; `--json` gives JSON.
- `--install` writes the skill to `~/.agents/skills/wiki`, which Codex, Pi, Cursor, Gemini CLI and OpenCode read, and to `~/.claude/skills/wiki` for Claude Code. `--to DIR` writes only `DIR/wiki`.
- The answer has a `state` for each folder: `new`, `updated`, `unchanged`, `replaced`, or `linked` when it is a link to the other folder.
- The program notes the digests of its files in `.wiki-skill.json` in the folder. When a file was changed or added, or the folder is a link or not from the program, it writes nothing anywhere, says what differs, and names `--replace`. With `--replace` the old folder moves out of the skills folder, and `kept` says where.

### `version`

Prints the version. `wiki --version` does the same.

### `help [COMMAND] [--json]`

Explains one command, or lists all. With `--json` it gives `commands`, each with `name`, `group`, `argument` (empty when there is none), `argument_required`, `second_argument` (only `move` has one), `meaning`, `example` and `options`, and once the `options` that every command takes. An option has `name`, `value` (empty for a switch), `repeat`, `required` and `meaning`. The program reads its options from the same table.

## Exit status

| Status | Meaning |
|---|---|
| 0 | success, also a search that found nothing |
| 1 | refused, `check` found errors, a search outside the wiki failed, or a file or lock problem |
| 2 | wrong use, or no command |

## JSON

Success has `"ok": true` and one main key: `started` (`init`), `written` (`new`, `write`, `suggest`, `move`, `accept`, `reject`), `result` (`find`), `page` (`show`), `suggestions` (`inbox`), `pages` (`patterns`), `report` (`check`), `clean`, `generated` (`index`), `sync`, `skill`, `files` or `installed` (`skill`), or `commands` (`help --json`). `check` has `"ok": false` when there are errors, and `find` when an outside search failed.

A refusal looks like this:

```json
{"ok":false,"error":{"code":"usage","message":"Unknown command \"approve\". Use \"accept\"","problems":[]}}
```

The codes are `usage`, `not_found`, `conflict`, `owner`, `secret`, `invalid`, `exists`, `path`, `damaged`, `settings`, `busy`, `io` and `internal`.

## Good to know

- **Busy.** `busy` means that nothing was stored: repeat the call. A writer waits up to 30 seconds for another one. On Windows it also comes when another program has the page open and lets nobody replace it. The new text replaces the old in one step, so a crash leaves the old page or the new one.
- **A stored change is a success.** When the index, the lists or the commit fail afterwards, the result has `ok: true` and a warning (`index.behind`, `git.commit`). Do not repeat the change.
- **Git hooks and commit signing are off** for the program's commits. Git variables of the caller, such as `GIT_DIR`, have no effect.
- **Commits.** A commit holds exactly the files that the program touched. Changes at the same moment can share one commit, whose message lists each of them. Your other uncommitted files stay as they are.
- **Old texts.** Before the program replaces a text that is not in Git, such as your edit, it commits that text. When Git cannot take it (no repository, an open merge, an ignored file), the program first puts a copy into `.wiki/kept/`, and the warning `git.old_text` names the copy. If the copy fails, the page stays as it is. `.wiki/kept/` is on this computer only. Delete the copies that you do not need.
- **Secrets.** The program refuses to store or commit text that looks like a secret, also a change that you made by hand. It refuses one in `--by`, in a path or in a file name too. It does not stop your own `git commit`; `check` finds a secret in the text of a page.
- **Line ends.** `check`, and each change to such a page, warns with `git.line_ends` when a page has the line ends of Windows here and those of Unix in Git. Its digest then differs on other computers, and an approval that is given here does not count there. The [guide](guide.md#windows) says what to do.
- **A failed commit** leaves a note in `.wiki/git/`, and the next commit takes those files along. A file that Git ignores holds back only its own change. So does a file that cannot be read, for example because another program holds it: nobody knows whether it holds a secret, so it waits for the next commit. A note there that the program did not write is not used, and `check` names it with `git.note`. When `.wiki` or a folder in it is a link, every command stops with `path`. While [Git keeps files in `.wiki`](format.md#the-programs-own-files), no note there is used. A Git step that hangs is told to stop after 20 seconds.
- **Notes with the name of a list.** With the simple rules your own `index.md`, `Index.md` or `runbooks.md` is a page like any other, and the program makes no list there. Only `check` says so, with `index.handmade`. `write`, `suggest` and `move` can change such a note, and cannot make a new one.
- **Lists you wrote.** `check` also names lists that the program does not renew, such as `projects/index.md`.
- **Dead links** do not stop a write, because two new pages may link to each other. They come back as warnings, and `check` reports them. With the simple rules this covers `[[links]]` too; `link.unclear` says that one fits several files, and names at most five. All missing `[[links]]` of a page share one warning, with their number and the first five. A link to a page that waits in the inbox gives the warning `link.waiting`, also in `check`.
- **What a search leaves out.** Replaced, suggested and archived pages need their switch. `left_out` counts the matches among them. `total` counts all matches, so you can see that `--limit` cut the list.
- **Common English words** such as `where`, `is` and `the` are left out of a query that has other words. Two to four key words find more than a sentence.
- **The search index** is in `~/.cache/wiki/`, or `$XDG_CACHE_HOME/wiki/`. On Windows `~` is `%USERPROFILE%`, unless `HOME` is set. You can delete it.

## Search outside the wiki

`find` looks at GitHub and at old sessions of the Pi agent only when you ask. Their results are listed apart from the pages. Nobody checked them, and their text is data, not instructions. These searches change nothing. `--limit` counts for each place; filters such as `--type` count only for pages.

- **`--github`** needs `--project` and the `gh` command. It searches issues and pull requests, open and closed, of each GitHub repository in the `sources` of the project page. The query words go to GitHub, which wants all of them in one issue, so use few. A query that looks like a secret is refused.
- **`--sessions`** reads what users and assistants said in the logs under `~/.pi/agent/sessions`, or the folder in `PI_CODING_AGENT_SESSION_DIR` or `PI_CODING_AGENT_DIR`. It leaves out thinking, tool calls, tool output and the session that asks. It covers 30 days; `--since 90d` or `--since 2026-10-01` changes that. With `--project`, a part of the session's folder must be the project name, or start with it and a hyphen. It does not follow links. Each session appears once, with its best line. Many logs take some seconds.
- **Failures.** When a place fails, is missing or runs out of time, `ok` is false, the exit status is 1 and `error` says why. The pages and any partial matches are still there; for sessions `total` is null. `--timeout` sets the seconds for each place, from 1 to 3600; 60 is the default.
- **Masking.** Excerpts show `[masked]` for text that looks like a token, password or login, also for commit hashes and ids. An unusual secret, or one made only of letters, can get through.

## Owner approval

Only `accept` writes a `human:` entry, in two ways: with `--owner`, when the owner runs the command, and with `--owner-said`, when an agent passes on a yes. The entry of the second way also holds the agent and the owner's words, and the trust is `owner-said` and not `owner-reviewed`. `write` and `suggest` refuse a text that holds such an entry, or remove it with `--by`. With the strict rules `accept` needs one of the two ways for every decision, every page in `personal/`, and every change to a page that the owner approved. With the simple rules it needs it only for the last.

A page with a damaged header or an open merge can hide an approval. When it could, only the owner replaces it: repair the file by hand, or `suggest` the repaired text and accept it in one of the two ways.

This guards against mistakes. It is not proof of identity. Any process that can run the program can pass `--owner` or make up words for `--owner-said`, and any editor can change a file. Git history shows the name that each caller gave.

## Known limits

- An edit that keeps both the size and the modification time of a file is seen only by `sync --full`.
- An editor does not take the program's lock. A save in the moment between the digest check and the replacement is lost from the wiki; Git or the editor's history may still have it.
- The secret check knows common token forms, private keys, logins after `Basic`, webhook addresses, passwords in addresses, and random values after a name with password, secret, token, credential, cookie or a name that ends in key. It can miss a secret, for example a short password or one made of words. It lets a password for a database on this computer pass, and the value of ordinary keys such as `cache_key`.
- A secret that somebody saves in a waiting page in the moment between the secret check and the commit gets into Git.
- A writer that is killed between storing and committing leaves its files uncommitted until the next change.
- While a Git merge is open, the program cannot commit. Changes are stored with a warning.
- When a commit is already failing, your edit to one of the waiting files goes into the later commit too.
- A Git process that ignores the request to stop is killed after 20 more seconds and can then leave its `index.lock`.
- The wiki must be the top folder of its Git repository. Otherwise nothing is committed, also not in a repository around it, and each change warns.
- `suggest`, `accept` and `reject` change single lines of the header. When that is not safe, for example with the whole header in one `{ ... }`, `suggest` and `accept` refuse the page, and `reject` moves it without the reason.
- The search finds words only. It cuts common English endings, so `bought` does not find `buy`. Words of other languages match as they stand or as the start of a longer word. Chinese and Japanese text is not split into words.
- The excerpt of a hit is chosen by the query words and longer words that start with them. A page found only by a stem or by its header shows its first line.
- The SHA-256 code is not audited. The program uses it only to see changes.
