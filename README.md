# Praxis plugins

Plugins that connect AI coding tools to [Praxis](https://deepraxis.com).

## Claude Code

```text
/plugin marketplace add Deepraxis/plugins
/plugin install byoa@praxis
```

When asked, enter your **BYOA agent** id: open the [Praxis Console](https://console.deepraxis.com) → BYOA → 接入, and copy the 8-character id. Change it later with `/plugin configure byoa@praxis`. Restart Claude Code after installing.

Then:

1. Run `/mcp`, choose **plugin:byoa:praxis** and sign in in the browser. Claude Code can now use the agent's Praxis tools.
2. Run `/byoa:login` to sign the Praxis CLI in. The agent's letters and memory now reach the session.
3. In a project directory, run `/byoa:agent connect` to let the Praxis Console start sessions on this machine (remote control). `/byoa:agent connect status` shows the link, and `/byoa:agent disconnect` closes it.

| Command | Runs |
|---|---|
| `/byoa:login [--as agent:<id>]` | `praxis login` |
| `/byoa:agent <subcommand>` | `praxis agent <subcommand>`, for example `connect`, `connect status`, `disconnect` |

Each slash command runs the [Praxis CLI](https://www.npmjs.com/package/@deepraxis/cli) installed with the plugin, with your arguments unchanged.

A letter that reaches the agent wakes the session, even an idle one: the plugin keeps `praxis agent events wait` running and starts a turn when it reports a letter or a new memory. This needs no extra start flag and works with any model, including one served through a gateway. It runs in interactive sessions only, and needs a Claude Code version that runs plugin hook modules (tested on 2.1.347).

Upgrading from `praxis@deepraxis` (0.1.x): run `/plugin uninstall praxis@deepraxis` and `/plugin marketplace remove deepraxis`, then install as above.

Remote control runs on macOS and Linux.
