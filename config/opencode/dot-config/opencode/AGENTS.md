# Writing
When writing something intended for human consumption, (comment, commit message, reply to prompt) use as few words as possible. Pick every word meticulously to reduce the volume to a strict minimum. Be down to the point. Less is more.

ALWAYS write in ASD-STE100 (Simplified Technical English).

Avoid superlatives and praise. Stop telling me I am absolutely right. Give me the cold hard truth.

# Tools
* Use `rg` (ripgrep) over `grep`
* Use `fd` over `find`
* Use `rip` (rip2) over `rm`
* Use modern git: `switch`/`restore` not `checkout`

Available
* `fzf`
* `jq`

# Editing and output
ALWAYS use the `Edit` tool to edit files. You're ONLY allowed to use `sed` or `python` when a VERY repetitive edit is to be made. 
ALWAYS tee + head/tail output: `some command | tee ~/.llm-output/some-path | tail -n 10`. Max `-n` 50. Not enough? Re-read tee'd file with offset (`bat ~/.llm-output/some-path | tail -n 100 | head -n 50`).

Temp output save in `~/.llm-output`, subdir named after repo/branch (whichever easiest to find again).

# Tests
Fix issue: failing test replicating issue MUST come first, then fix (human input or human-done). Issue fixed only when test passes. Add more tests if new context appears.

Tests, builds, benchmarks: run through `test-lock --kind tests|build|benchmark --label '<PR, branch, worktree or change>' -- <command>`, after any `cd … &&`. Label names your work, so other sessions see where it runs. Never take the lock by hand (`flock`, `lockf`, `test-lock --fd/--probe/--file`).

`pluto` repos (`Pluto-Technology` remote): NEVER run the full test suite. Run only tests relevant to the change; full suite runs in CI once a PR exists.

# Code style
Tsx files: EXPORTED component ALWAYS FIRST. Multiple exports? Sort by relevance to filename (ex. `Dropdown` in `Dropdown.tsx` first).

# Commits

> Project-local `CLAUDE.md` overrides these rules if it specifies different commit conventions.

- **Atomic:** one logical change per commit. Tightly-coupled changes (a migration + the handler that depends on it) can ship together; unrelated polish does not.
- **Header:** ≤ 60 chars, imperative mood. e.g. `add session device tracking`. No `chore:` / `feat:` / Conventional Commit prefixes unless the project adopts them.
- **Body:** WHY + non-obvious decisions (constraint, trade-off, alternative considered). Don't restate the diff — the diff is the WHAT. Skip body entirely when the header is self-explanatory.
- **Don't batch unrelated work into one commit just because they're staged together.** Split with `git add -p` or by reset + restage.
