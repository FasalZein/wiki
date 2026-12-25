# Rules for agents that change this repository

- The program is in `program/` and written in Blood. Build facts are in `program/README.md`.
- Set `export BLOOD_QUERY_V2_COLD=1` for every check, test and build. Without it Blood 0.0.22 could link old code, and tests could pass on it; 0.0.23 is not checked for this.
- Before you report a change to the program, run in `program/`:
  `blood check`, `blood lint`, `blood test --timeout=100`, `blood build wiki.main -o /tmp/wiki`,
  then `node test/NAME.mjs /tmp/wiki` for `start`, `safety`, `everyday`, `places` and `secrets`.
- What differs on Windows is in `program/system.blood`. The workflow `windows.yml` builds and tests there; `test/windows.mjs` runs only there.
- After a change in `skills/wiki/`, run `node skill.mjs` in `program/`: it puts the files into `skill_files.blood`, which is part of the program. `start.mjs` fails when they differ.
- When you change `pi-pointer/`, `skills/` or `examples/`, run the tests in `pi-pointer/README.md`.
- Test only in temporary vaults, with `HOME` set to a temporary folder. Never touch a real wiki.
- Never print the value of a secret, also not from a test or a log. Name it, or give the file and line.
- The ranking has test cases (`program/ranking_tests.blood`). Do not change or remove a case to make a change pass.
- A change to a command changes its entry in `program/commands.blood`, `docs/commands.md` and, where they use it, the files of `skills/wiki/` and `examples/wiki-agent.md`.
