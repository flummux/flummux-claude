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

When you run `/agent-pane`, the mod reads the list of that session's saved agents
and the journals of its workflow runs, which say how each agent ended and hold
the agents' results, from Claude Code's own folder. It uses the journals only to
tell where each agent stands. When you pick an agent, it reads that agent's
transcript, and the journal again until the agent has ended. It runs
`/bin/sh` to make a named pipe that only you can open, in a temporary folder of
its own, and sends the agent's work through it to a pane that it asks flummux
for. The text is not written to disk, and control characters are taken out of it
first, so nothing the agent printed can act on your terminal. The pane holds what
the agent read and printed, secrets included. Claude's own bridge makes the pane,
so flummux by default lets Claude read it, type in it and close it.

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
