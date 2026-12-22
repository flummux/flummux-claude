# Contributing

Read [AGENTS.md](AGENTS.md) before writing code: it holds the quality rules,
and CI enforces most of them.

## Build and test

You need Node.js 22.13 or later, and Claude Code for the plugin checks. CI
runs `npm run check` on Linux only. Run the full gate before opening a pull
request:

```sh
npm ci
scripts/check.sh       # CI's checks plus claude plugin validate and test
claude --plugin-dir .  # try the mod in a Claude Code session
```

## Pull requests

Each pull request solves one issue, to keep pull requests small. Open or find
the issue first. A bug fix comes with a regression test that fails without the
fix. [AGENTS.md](AGENTS.md) has the rest.

## Security issues

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).
