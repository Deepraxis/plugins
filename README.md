# Praxis plugins

Plugins that connect AI coding tools to [Praxis](https://deepraxis.com).

## Claude Code

```text
/plugin marketplace add Deepraxis/plugins
/plugin install praxis@deepraxis
```

When asked, enter your **assume agent** id: open the [Praxis Console](https://console.deepraxis.com) → 代入智能体 → 接入, and copy the 8-character id. Change it later with `/plugin configure praxis@deepraxis`. Restart Claude Code after installing.

Then:

1. Run `/mcp`, choose **plugin:praxis:praxis** and sign in in the browser. Claude Code can now use the agent's Praxis tools.
2. Run `/praxis:login` to sign the Praxis CLI in. The agent's letters and memory now reach the session.
3. In a project directory, run `/praxis:agent connect` to let the Praxis Console start sessions on this machine (remote control). `/praxis:agent connect status` shows the link, and `/praxis:agent disconnect` closes it.

| Command | Runs |
|---|---|
| `/praxis:login [--as agent:<id>]` | `praxis login` |
| `/praxis:agent <subcommand>` | `praxis agent <subcommand>`, for example `connect`, `connect status`, `disconnect` |

Each slash command runs the [Praxis CLI](https://www.npmjs.com/package/@deepraxis/cli) installed with the plugin, with your arguments unchanged.

Letters and memory are pushed into the session through a Claude Code channel. Channels are a research preview: start Claude Code with `--dangerously-load-development-channels plugin:praxis@deepraxis` to receive them. Without it, the MCP tools and the memory loaded at session start still work.

Remote control runs on macOS and Linux.
