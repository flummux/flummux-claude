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
  and new sessions skip it for 15 minutes; Reconnect in `/mcp` tries at once.
- When Claude runs inside a flummux pane, it asks flummux to pulse that
  pane's border when it needs you: for 3 seconds when a turn ends, and for 10
  when a prompt (a permission, a question) waits on your answer. A dialog you
  opened yourself is not highlighted, and neither is a headless (`claude -p`)
  session.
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

flummux, built with its default `mcp` feature, on Claude Code's `PATH`. The
mod's hooks need Claude Code 2.1.353 or later. The floating box needs a
flummux whose bridge has the `await-prompt` tool: without it, questions stay in
Claude's dialog.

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
