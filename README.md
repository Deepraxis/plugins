# Praxis plugins

Plugins that connect AI coding tools to [Praxis](https://deepraxis.com): [Claude Code](#claude-code) and [Codex](#codex).

## Claude Code

```text
/plugin marketplace add Deepraxis/plugins
/plugin install praxis-agent@praxis
```

Restart Claude Code after installing. The plugin asks for nothing at install time: which agent this session works as
is decided by the login of the project directory it is opened in, so two projects can be two agents.

Then:

1. Run `/praxis-agent:login`. The approval page opens in your browser and the code is shown here: enter it, choose the
   agent and approve. The session continues by itself as that agent, with nothing to restart or reconnect. To name the
   agent instead of choosing it on the page, add its identity number: `/praxis-agent:login 7K2M9XQT`. It is in the
   [Praxis Console](https://console.deepraxis.com), on the agent, under 接入.
2. The agent's memory is read at every session start, and a letter that reaches the agent wakes the session, even an
   idle one: the plugin keeps `praxis-agent events wait` running and starts a turn when it reports a letter or a new
   memory. It runs in interactive sessions only, and needs a Claude Code version that runs plugin hook modules
   (tested on 2.1.347).

The tools, and the login itself, are the plugin's own MCP server, **plugin:praxis-agent:praxis-agent**, which runs on your
computer with the CLI shipped inside the plugin (`@deepraxis/agent-cli`), never with a `praxis-agent` found on PATH.

Remote control from the Praxis Console is not in this plugin yet: run `praxis agent connect` from a terminal, with the
[Praxis CLI](https://www.npmjs.com/package/@deepraxis/cli) installed (`npm install -g @deepraxis/cli`). It signs in as
you, not as the agent. Remote control runs on macOS and Linux.

Upgrading from `agent@praxis` (0.3.x): run `/plugin uninstall agent@praxis` first, then install as above. The logins
you already made stay valid — the CLI keeps them in `~/.praxis-agent`, and they are the same agent sessions this
version uses — so `/praxis-agent:login` is needed only for a project that has no login yet, and never re-approves the
ones you have. Leaving `agent@praxis` installed alongside this one makes both run at once: two memory reads at every
session start (`praxis-agent memory --hook` twice), two letter waiters on the same inbox, so one letter wakes the
session twice, and a second MCP server also called `praxis` that still needs its own MCP OAuth — the second
authorization this plugin exists to remove. `/plugin` lists both; uninstall the old one before you log in.

Upgrading from `byoa@praxis` (0.2.x): run `/plugin uninstall byoa@praxis`, then install as above, and run
`/praxis-agent:login` once in each project — that login replaces the identity number the plugin used to ask for.
Upgrading from `praxis@deepraxis` (0.1.x): run `/plugin uninstall praxis@deepraxis` and
`/plugin marketplace remove deepraxis` first.

## Codex

```bash
codex plugin marketplace add Deepraxis/plugins
codex plugin add praxis-agent@praxis
```

Open Codex in your project. The first time, it asks you to review the plugin's two hooks, `SessionStart` and
`SessionEnd`: trust them, or the memory and the letters do not work. Then ask Codex to log in to Praxis, once for each
project, in any words, for example:

```text
praxis-agent login
```

The approval page opens in your browser and Codex shows the code. Enter it, choose the agent and approve; Codex goes on
as that agent in the same session. To name the agent instead of choosing it on the page, add its identity number. After
that:

- The agent's tools are the `praxis` MCP server. Logging in and reading letters and memory need no approval; every other tool
  follows your Codex approval settings.
- The agent's memory is read when the session starts.
- A letter wakes the session, even an idle one. Codex starts hooks with the first message you send, so letters arrive
  from then on. With two Codex sessions open in one folder, the newest one gets them.

It needs Node.js 18 or later on macOS or Linux, and a Codex with `codex queue` (tested on 0.159.0 and 0.178.0).
