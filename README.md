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

What Claude may do is decided by flummux's `[agents]` policy, never by the
mod. Inside a flummux pane, Claude's Bash tool can also reach the `flummux`
command line, which that policy does not govern: see [SECURITY.md](SECURITY.md).

## Requirements

flummux, built with its default `mcp` feature, on Claude Code's `PATH`.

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
