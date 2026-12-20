# flummux-claude

flummux support for Claude Code: a Claude Code mod (the repository root is the
plugin) and the MCP setup that lets Claude drive flummux through
`flummux mcp`. It is meant for public release alongside flummux, so code is
written to that standard.

- Layout: `.claude-plugin/plugin.json` is the manifest and names
  `mcp/servers.json`, which declares the `flummux mcp` server (not a root
  `.mcp.json`, which Claude Code would also read as this repository's own
  project config), `hooks/hooks.json` names the hooks module
  `hooks/register.ts`, `types/` holds the mod's `$.state` contract and
  `tests/` its `*.test.ts(x)` files.
- Design: what the mod does is a design decision. A new hook, a new
  dependency or a new way of reaching flummux is raised with the owner, not
  made silently.
- Runtime: a hooks module runs in Claude Code's own environment, with no DOM
  and no Node. It is an ES module, imports other files of the plugin with
  `import` declarations only (a module holding `import()` does not load), and
  compiles JSX against the global `h`.
- Types: `.claude-plugin/types/claude-code/` and `claude-code-tools/` are
  written by Claude Code when it loads the mod and are kept in git so CI can
  type-check and lint without Claude Code: without the tools file, type-aware
  linting runs out of memory. Never edit them by hand: load the mod with a
  newer Claude Code and commit what it writes, with `git add -f`, since the
  engine also writes a `.gitignore` there that ignores everything. The API
  file's first line names the version that wrote it.

## Quality rules

These are rules, not suggestions. The automated ones are enforced. The manual
ones are checked in review.

### Enforced automatically

| Rule                                                                                                                                     | Enforced by        |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Code is formatted with Prettier (`.prettierrc.json`)                                                                                     | CI                 |
| ESLint (typescript-eslint `strictTypeChecked` and `stylisticTypeChecked`, plus the rules in `eslint.config.mjs`) passes with no warnings | CI                 |
| The project type-checks under the strict `tsconfig.json`                                                                                 | CI                 |
| No code duplication (jscpd, `.jscpd.json`, the same thresholds as flummux)                                                               | CI                 |
| No unused files, exports or dependencies (knip)                                                                                          | CI                 |
| No known vulnerable dependency, and every package's registry signature verifies (`npm audit`)                                            | CI                 |
| Claude Code accepts the plugin (`claude plugin validate`) and its tests pass (`claude plugin test`)                                      | `scripts/check.sh` |

**Code duplication** is checked by jscpd. It rejects exact copies, copies with
renamed identifiers, and code at least 90% similar. If it reports a clone,
extract the shared logic. Never get around it by tweaking code until the
detector stops matching, by raising thresholds or by adding ignores without
the owner's explicit approval.

**No suppressing failures.** Do not loosen `eslint.config.mjs` or
`tsconfig.json`, or use `--no-verify`, to get a change through. If a lint is
genuinely wrong for a specific line, use
`// eslint-disable-next-line rule -- reason` with a real reason (a bare
directive, a file-wide `eslint-disable` and an unused directive are errors).
`@ts-ignore` and `@ts-nocheck` are banned; `@ts-expect-error` needs a
description.

### Manual rules

**Errors**

- No non-null assertions (`!`, linted) and no `as` casts that hide a possible
  `undefined` or a wrong shape. Narrow instead.
- A failure in a hook must not break the session: handle it, and fall back to
  `next(e)` where the engine's own behaviour is the safe answer.
- Throw only `Error` objects (linted), with messages that say what failed.

**I/O**

- No `console` (linted). Report to the person through `$.ui` (status, toast)
  and never write to stdout: in `flummux mcp`, stdout is the protocol wire.

**flummux**

- The mod talks to flummux only through `flummux mcp` or the `flummux`
  command line, never through its socket or internal formats.
- The mod never widens what the `[agents]` policy allows: it may ask the
  person, but policy decisions stay in flummux.

**Tests**

- Every bug fix comes with a regression test that fails without the fix.
- Tests are deterministic: no sleeps for synchronisation; use the testing
  kit's `mock` clock.

**Style**

- Code is TypeScript (`.ts`, `.tsx`); JavaScript is only for tool config
  that must be (`eslint.config.mjs`).
- Prefer a functional style: pure functions that compute a value from their
  arguments, expressions over statements, no mutation of shared state. Hooks
  are thin: they gather inputs, call those functions and perform the effects
  (`$.ui`, `$.mcp`). Test the pure functions directly.

**Size and clarity**

- Functions stay under 80 lines (linted). Split large modules rather than
  growing them.
- Every exported item has a doc comment (linted), and doc comments stay true
  when the code changes.
- No comments that narrate what the code does: if it is hard to follow,
  refactor it. A comment that records why a choice was made belongs in the
  commit message; comments that explain a constraint the code must keep stay.
- No `enum` (linted): use a union of string literals. Types are `type`
  aliases, not `interface`, except where a contract must extend the engine's
  interfaces.

**Dependencies**

- Don't add a dependency for something a few lines of code can do, and say
  why in the commit message when you add one. Versions are pinned exactly
  (`.npmrc`). The hooks module has no runtime dependencies: it runs inside
  Claude Code.

## Commands

```sh
npm ci                 # install the pinned tools
npm run check          # what CI runs
scripts/check.sh       # the full gate: CI's checks plus claude plugin validate/test
npm run format         # format everything
claude --plugin-dir .  # start a Claude Code session with the mod loaded
```

Required tools: Node.js 22.13 or later, and Claude Code for `scripts/check.sh`.
