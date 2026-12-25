# Set up a wiki

Done when `wiki check` shows no error that you can repair, one `wiki find` gives a page back, and the user knows the folder.

## The program

`wiki version` answers when it is installed. Otherwise follow "Install" in the README of the project the skill came from, and ask the user before you install.

When `wiki` asks "Which wiki?", ask the user whether there is one already. `wiki init DIR --default` makes it the default.

## Before `init`

Run `git config --global user.name` and `git config --global user.email`. When one is empty, ask the user for it and set it with the same command. `init` makes the first commit, and without them Git puts the names of the account and the computer into it.

## An empty wiki

1. Ask where it should be, unless the user said so. Choose a folder outside every other Git repository: the wiki needs one of its own. The warning `git.none` says that it has none.
2. Run `wiki init DIR`. `rules` in the answer names the rules, and `default.vault` the default wiki, which is used when `WIKI_VAULT` and `--vault` name none. The first wiki becomes the default, a later one with `--default`.
3. Make the first pages from what the user tells you.

**Strict or simple rules.** An empty folder gets the strict ones: every page has a type, a description, a source and a fixed place, links are Markdown links, and the program itself asks for the yes to decisions and personal pages. The simple ones take any Markdown file and `[[links]]`, and the program asks only for pages that the user approved. The line `rules:` in `wiki.yaml` holds the choice.

## Notes that exist

For an Obsidian vault or another folder of Markdown files.

1. Tell the user that the folder becomes a Git repository, that `init` adds `wiki.yaml`, `.gitattributes`, `runbooks.md`, a few lines in `.gitignore` and an `index.md` when there is none, and that the notes stay as they are.
2. Run `wiki init DIR`. A folder with notes gets the simple rules. On the warning `path.case`, ask the user for another name for that folder: `inbox/` and `archive/` belong to the program, and a search leaves out notes in them.
3. **Look for secrets before the notes go into Git**, because Git keeps them for good. `wiki check` finds keys and tokens in the pages. Search yourself for short passwords, and look through `git -C DIR status -s -uall` for other files that hold keys, such as `.env` or the settings of a plugin. Tell the user the file and line of each, without the value. When the user agrees, take it out in the file itself, and not with `wiki write`: that puts the old text into Git first.
4. When no secret is left and the user agrees, commit the notes: `git -C DIR add -A`, then `git -C DIR commit -m "My notes"`.
5. Show the user the dead `[[links]]` (`link.missing`) and unclear names (`link.unclear`) from `check`. Repair those with one clear answer, and ask about the rest.
6. Try three questions that the notes should answer. When `find` misses a page, offer to add the missing words. This gives the note a header:

```sh
wiki write Ideas/Bread.md --expect sha256:... --asked-as "how long to bake" --asked-as "oven time" --by agent/NAME
```

`--asked-as` replaces the lines that are there, so give the old ones too.

## A copy elsewhere

Every change is in Git on this computer only. Offer a private repository on the user's Git host, and push only when the user agrees. A team clones it. Each member runs `wiki init DIR --default` on the clone, or sets `WIKI_VAULT`, and then `wiki index`. Run `wiki index` after each `git pull --no-rebase --no-edit` too.

## The skill for other agents

`wiki skill --install` writes this skill to `~/.agents/skills/wiki` (Codex, Pi, Cursor, Gemini CLI, OpenCode) and `~/.claude/skills/wiki` (Claude Code). `--to DIR` takes another skills folder. After an update of the program, run it again. When it refuses because somebody changed a file there, show the user what it names; `--replace` keeps the old folder elsewhere.
