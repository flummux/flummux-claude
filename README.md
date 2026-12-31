# flummux-claude

flummux support for Claude Code: a Claude Code mod and the MCP setup that
lets Claude drive flummux through `flummux mcp`.

## What it does

- It adds flummux's MCP bridge, `flummux mcp`, as a server of the plugin,
  so Claude gets flummux's tools: creating sessions, windows and panes,
  typing into them, reading and waiting on what they print, and closing them.
  The tools and what each may do are in flummux's
  [docs/mcp.md](https://github.com/flummux/flummux/blob/main/docs/mcp.md).
- At session start it checks that the bridge connected, and says why in a
  toast when it did not (for example when `flummux` is not on `PATH`). After a
  failed connection Claude Code does not try the bridge again in that session,
  and new sessions skip it for 15 minutes, unless you
  [name another binary](#if-flummux-is-not-on-claude-codes-path) in the mod's
  options; Reconnect in `/mcp` tries at once.
- When Claude runs inside a flummux pane, it asks flummux to pulse that
  pane's border when it needs you: for 3 seconds when a turn ends, and for 10
  when a prompt (a permission, a question) waits on your answer. A dialog you
  opened yourself is not highlighted, and neither is a headless (`claude -p`)
  session.
- When Claude runs interactively inside a flummux pane, the mod tells flummux
  whether Claude is working, waiting for you or idle, at session start and at
  each change, so flummux can show
  [what an agent is doing](https://github.com/flummux/flummux/blob/main/docs/mcp.md#what-an-agent-is-doing).
  Only that word is sent. A dialog you opened yourself changes nothing. flummux
  allows these reports by default; if your `[agents]` config refuses them, the
  mod says so once a session. If it asks you to confirm them and you decline,
  the mod reports nothing more in that session.
- When Claude, running interactively inside a flummux pane, asks you a
  question, the mod also asks flummux to show it in a floating box, so you can
  answer from the window you are in. The box names the project's folder, so you
  can tell which session asks. The first answer wins, in the box or in Claude's
  own dialog, and closes the other. Escape closes the box and leaves the
  question in Claude's pane; on a later question of a call, it also loses the
  answers already given in the box. Questions the box cannot show, such as those
  with previews, stay in Claude's dialog. If `askUserQuestionTimeout` is set in
  Claude Code, its dialog gives up after that time and takes the box with it,
  also while you are typing in the box. If the computer sleeps while a question
  is open, the box may be gone when it wakes; Claude's dialog still takes the
  answer.

  The box appears only when Claude's pane is not visible at the time Claude
  asks; when it is visible, the question waits in Claude's dialog, in front of
  you. Visible means in the current window of the flummux client you used last,
  with no other pane zoomed over it. Each question of a call is judged when its
  turn comes: if Claude's pane is visible by then, the whole call is left to
  the dialog, and the answers already given in the box are lost. If you leave
  Claude's pane while the dialog is open, no box appears for that question.

- `/agent-pane` lists the agents of the session, a workflow's and ordinary
  subagents, and opens the one you pick in a flummux pane beside Claude's, where
  you can [scroll and search its work](#following-an-agent-in-a-pane). It runs
  while Claude works, too.

### Following an agent in a pane

The pane shows the agent's work in full: its prompt and any later message to it,
what it says, and each tool call with its input and result. Its thinking and
what Claude Code adds by itself, such as a skill's text, are left out, and an
image shows as `[image]`. New output is added as it comes. When the agent has
ended, the pane says so and stays until you close it, for which Ctrl-C in it is
enough. The pane only shows: closing it does not stop the agent, and nothing you
type in it reaches the agent.

It scrolls and searches as every flummux pane does: with the mouse wheel when
flummux has `mouse = true`, and with copy mode's search. Each piece of the work
starts with a line such as `=== Bash [a1b2c3]`, and its result carries the same
mark, so searching for `===` steps from one piece to the next.

flummux keeps `history-limit` lines of each new pane, 2000 by default, and an
agent with more loses its oldest ones there. To keep them, raise the option
before you open the agent.

This works in an interactive session inside a flummux pane, and the command says
why when it cannot. flummux allows `pane.split` by default; if your `[agents]`
config refuses it, the mod says so each time you pick an agent.

The mod reads the transcripts that Claude Code saves, whose format is not
documented. If a later Claude Code changes it, the mod says that it cannot read
the agent.

### Letting Claude highlight its own pane

Claude did not create the pane it runs in, so flummux refuses to highlight it
by default, and the mod says so once a session. To allow it, add
`pane.highlight` to `allow` in flummux's `[agents]` config:

```toml
[agents]
allow = ["pane.highlight"]
```

That lets an agent highlight any pane, not only its own, at most 5 times a
minute, and flummux warns about the grant when it loads the config.

### Letting Claude ask in a floating box

flummux denies this by default too, and the mod says so once a session. To
allow it, add `client.prompt` to `allow`, here beside the highlight:

```toml
[agents]
allow = ["pane.highlight", "client.prompt"]
```

That lets any agent on that flummux server open such a box, not only Claude.

What Claude may do is decided by flummux's `[agents]` policy, never by the
mod. Inside a flummux pane, Claude's Bash tool can also reach the `flummux`
command line, which that policy does not govern: see [SECURITY.md](SECURITY.md).

## Requirements

flummux, built with its default `mcp` feature, on Claude Code's `PATH` or
[named in the mod's options](#if-flummux-is-not-on-claude-codes-path). The
mod's hooks need Claude Code 2.1.353 or later. The floating box needs a
flummux whose bridge has the `await-prompt` tool: without it, questions stay in
Claude's dialog. Reporting what Claude is doing needs one with the `report-state`
tool, so built from 29 December 2026 or later: without it, nothing is reported.

### If flummux is not on Claude Code's PATH

A Claude Code that was not started from your shell can have a shorter `PATH`
than your shell has. One that an agent starts directly in a flummux pane, for
example, may not find a `flummux` that `cargo install` put in `~/.cargo/bin`.
Claude then has no flummux tools, and the mod says so at session start.

Set "flummux binary" (`flummux_path`) in `/config` to the binary's full path,
which `command -v flummux` prints in your shell, and run `/reload-plugins` or
start a new session. A `~` in the path is not expanded. The default, `flummux`,
is looked up on `PATH`.

## Development

```sh
npm ci
scripts/check.sh       # format, lint, types, duplication, unused code, audit, plugin validate/test
claude --plugin-dir .  # try the mod in a Claude Code session
```

The rules the code follows are in [AGENTS.md](AGENTS.md).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT), at your option, as flummux is.
