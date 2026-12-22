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
  toast when it did not (for example when `flummux` is not on `PATH`).
- When Claude runs inside a flummux pane, it asks flummux to pulse that
  pane's border when it needs you: for 3 seconds when a turn ends, and for 10
  when a prompt (a permission, a question) waits on your answer. A dialog you
  opened yourself is not highlighted, and neither is a headless (`claude -p`)
  session.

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

What Claude may do is decided by flummux's `[agents]` policy, never by the
mod. Inside a flummux pane, Claude's Bash tool can also reach the `flummux`
command line, which that policy does not govern: see [SECURITY.md](SECURITY.md).

## Requirements

flummux, built with its default `mcp` feature, on Claude Code's `PATH`. The
mod's hooks need Claude Code 2.1.333 or later.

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
