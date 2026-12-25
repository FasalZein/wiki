# Keep the wiki

Change pages only through `wiki`. Repositories that you check against are read-only here.

## Go through what waits

`wiki inbox` lists the suggestions with target, digest and `change`: `new`, `replace` or `outdated`. `show` each one and take the first line that fits:

1. **It needs the user's yes** (`needs_owner`, a decision, or a choice or taste written as a fact): show it to the user, as "The user's yes" in [SKILL.md](SKILL.md) says. When the user is away, leave it and report it.
2. **It is your own idea:** leave the check to another agent or the user. A correction that you compared with the source, and a runbook that you ran, you may accept yourself.
3. **Outdated:** the page changed after the suggestion was made. Put what still holds into the page as it is now, then reject the suggestion with "merged into PATH".
4. **A twin:** `find` its subject, in all projects. When a live page says the same, reject it and name that page. When it adds something, add the checked part to that page, then reject it. Two pages for different readers are no twins.
5. **Of no lasting use:** status, a single run, what the code or its docs say already. Reject it.
6. **A fact:** open the source and check each statement; for code, in the checkout that really runs. All hold: accept it. One is wrong: reject it and say what the source shows. You cannot check it here: leave it, and report what is missing.

```sh
wiki accept inbox/2026-12-25-clang.md --expect sha256:... --by agent/NAME
wiki reject inbox/2026-12-25-old-news.md --expect sha256:... --reason "Same as projects/shop/build.md" --by agent/NAME
```

`--by` on `accept` says that you checked the text. The digest is the one of the text you read. An accepted runbook stays a draft without `--ran`, see [capture.md](capture.md).

Done when every suggestion is accepted, rejected or named as waiting with the reason.

## Check and repair

```sh
wiki check --repo shop=/path/to/checkout
```

Give a `--repo` for each repository in `applies_to` that is on this computer; `skipped` says what it could not look at. Under the simple rules a dead link is a warning, so read those too. Repair the cause:

- **A dead link or source:** find where the page went. Remove the link only when its subject is gone.
- **`code.changed`:** read the changed code. `suggest` the page as it should be, also when it is still right, and accept it when every statement holds.
- **A runbook:** compare each command, option and path with the script or its help. Run only steps that are safe and change nothing. What nobody ran stays a draft.
- **A damaged header or an open merge:** `suggest` the whole repaired page, with its header but without `verified`. When `inbox` says `needs_owner`, the old text can hide an approval: get the user's yes. After an open merge, finish it with `git add PATH` and `git commit`, then run `wiki index`.
- **A secret:** tell the user the file and line. When it is in the Git history as well, the user has to change the secret itself.

Done when a last `wiki check` shows no error, or each one left is named with what it needs.

**Warnings after a change:** on `index.behind` run `wiki index` once. `git.commit` means stored but not in Git, and `git.old_text` names a copy in `.wiki/kept/`: leave it there. Report both, and leave Git's lock files alone.

## Move, merge, retire

- **Move or rename:** this repairs the links to and in the page. When it refuses because of a link, correct that link and repeat; on `move.header` correct the named header. A page that moves into a project needs a link to the project's page; add it afterwards. The title, the heading and the words that links show stay as they were: `[[old]]` becomes `[[new|old]]`. When the user wants the new name there too, change the title with `--title`, and the heading and the pages in `pages` with `wiki write`.

```sh
wiki move topics/ovens.md topics/bakery-ovens.md --expect sha256:... --by agent/NAME
```

- **Merge twins:** keep the page with the better place and more `backlinks`. Bring the checked facts there, point the backlinks of the other page to it, then retire the other one.
- **Retire a page:** name the page that replaces it; the status becomes `deprecated`. A page that needs the user's yes goes through `suggest` with the same options. Without a new page, `wiki write PATH --status deprecated` is enough.

```sh
wiki write topics/ovens.md --superseded-by topics/bread.md --expect sha256:... --by agent/NAME
```

- **Tidy:** `wiki clean` lists what could go to the archive. Show the user the list, and run `wiki clean --apply` when the user agrees. A page that others link to stays.

## Report

Tell the user in a few lines what you accepted, rejected and changed, with the page paths, what waits for a yes, and what you could not check.
