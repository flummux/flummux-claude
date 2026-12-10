# flummux-claude

flummux support for Claude Code: a Claude Code mod and the MCP setup that
lets Claude drive flummux through `flummux mcp`.

Work in progress: the mod registers no hooks yet.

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
