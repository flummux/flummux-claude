# Security policy

## Reporting a vulnerability

Report a vulnerability privately, through GitHub's private vulnerability
reporting: open the repository's Security tab and choose "Report a
vulnerability". Do not open a public issue or pull request for it.

A report is easiest to act on when it names the commit you tested, your
platform, your Claude Code and flummux versions, and the steps that reproduce
the problem.

flummux-claude has no releases. Fixes land on the main branch, and only the
latest main branch is supported.

## What the mod does

The mod starts `flummux mcp` as an MCP server, and checks at session start that
it connected. It runs the `flummux` found on Claude Code's `PATH`, or the binary
you name in the mod's `flummux_path` option, which Claude Code does not read
from a project's settings. Claude then drives flummux through that bridge's
tools, and through nothing else.

In an interactive session inside a flummux pane, the mod itself sends Claude's
questions, with their options and the name of the project's folder, to flummux
through the same bridge, and returns the answers you give in flummux's box to
Claude. It also tells flummux whether Claude is working, waiting or idle, as that
one word and nothing else about the session.

Every decision about what Claude may do in flummux is flummux's: the server's
`[agents]` policy governs each tool call, and the mod never widens it. What
that policy promises, and what it does not, is in flummux's own
[SECURITY.md](https://github.com/flummux/flummux/blob/main/SECURITY.md) and
`docs/mcp.md`.

## What it does not promise

The policy covers the bridge's tools only. Every flummux pane has the server's
socket in its environment, so Claude's Bash tool, run inside a pane, can use
the `flummux` command line as you, unchecked by `[agents]`. If you rely on the
policy, deny `flummux` in Claude Code's permission settings, and know that
only a sandbox keeps a shell off the socket.
