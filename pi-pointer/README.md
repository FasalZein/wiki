# pi-wiki-pointer

A Pi extension. When an agent opens or edits a file that a wiki page covers, the tool result ends with one more line, once per page and session:

```
Wiki page: Release the shop (projects/shop/release.md)
```

- It looks at `read`, `edit` and `write`, also inside codemode scripts. A script gets its results unchanged; the line goes on the result of the codemode call. It does not see files that a shell command opens.
- The rules are those of `wiki match` (`program/match.blood`): `applies_to`, the repository name from `origin`, no deprecated, inbox or archive pages.
- It starts no process. It reads the pages of the wiki in `WIKI_VAULT`, or else of the default wiki (`~/.config/wiki/vault`), in the background at the start of a session, and changed pages again after 10 minutes, at the next opened file. A file opened before the pages are loaded gets its line with a later result.
- A shown page is remembered as a `wiki-pointer` entry in the session, which the model does not see, so a resumed session does not repeat it.
- No vault, or a broken one: no line and no message. `wiki check` reports broken pages.

`index.ts` handles the Pi events, `pages.ts` reads the vault, `match.ts` holds the rules. It needs no installed packages: Pi supplies its own.

## Test

```sh
cd pi-pointer
WIKI_PROGRAM=/tmp/wiki npm test      # needs pi, jq and the built program (program/README.md)
```

`match.test.ts` compares the rules with the program. `pi.test.ts` runs real Pi with a scripted model. `skill.test.ts` runs every command in the files of `skills/wiki/` and in `examples/wiki-agent.md`. `npm run check` needs `npm install` first.

Time per call and for loading, with a vault and a file that a page of it covers:

```sh
WIKI_VAULT=... BENCH_FILE=... pi -p --no-session -ne -e test/bench.ts -e test/scripted-model.ts --model scripted/script go
```
