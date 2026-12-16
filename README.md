# Praxis plugins

Plugins that connect AI coding tools to [Praxis](https://deepraxis.com).

## Claude Code

```text
/plugin marketplace add Deepraxis/plugins
/plugin install agent@praxis
```

Restart Claude Code after installing. The plugin asks for nothing at install time: which agent this session works as
is decided by the login of the project directory it is opened in, so two projects can be two agents.

Then:

1. Run `/agent:login` and approve once in the browser: it prints a URL and a code. The agent's identity number comes
   from the [Praxis Console](https://console.deepraxis.com) — open the agent and copy the number under 接入 — and goes
   straight into the command: `/agent:login 7K2M9XQT`. With no number, the command says where to find one and how to
   pick an agent in a terminal instead.
2. Run `/mcp`: **plugin:agent:praxis** is the agent's own MCP server, running locally as this agent. Its tools are the
   agent's: letters, memory, its organization.
3. The agent's memory is read at every session start, and a letter that reaches the agent wakes the session, even an
   idle one: the plugin keeps `praxis-agent events wait` running and starts a turn when it reports a letter or a new
   memory. It runs in interactive sessions only, and needs a Claude Code version that runs plugin hook modules
   (tested on 2.1.347).

| Command | Runs |
|---|---|
| `/agent:login [identity number or agent id]` | `praxis-agent login` |

Each slash command runs the agent CLI installed with the plugin (`@deepraxis/agent-cli`), with your arguments
unchanged, and never a `praxis-agent` found on PATH.

Remote control from the Praxis Console is not in this plugin yet: run `praxis agent connect` from a terminal, with the
[Praxis CLI](https://www.npmjs.com/package/@deepraxis/cli) installed (`npm install -g @deepraxis/cli`). It signs in as
you, not as the agent. Remote control runs on macOS and Linux.

Upgrading from `byoa@praxis` (0.2.x): run `/plugin uninstall byoa@praxis`, then install as above, and run
`/agent:login` once in each project — that login replaces the identity number the plugin used to ask for. Leaving
`byoa@praxis` installed alongside this one makes both run at once: two memory reads at every session start
(`praxis agent memory --hook` and `praxis-agent memory --hook`), two letter waiters on the same inbox, so one letter
wakes the session twice, and a second MCP server also called `praxis` that still needs its own MCP OAuth — the second
authorization this plugin exists to remove. `/plugin` lists both; uninstall the old one before you log in. Upgrading
from `praxis@deepraxis` (0.1.x): run `/plugin uninstall praxis@deepraxis` and `/plugin marketplace remove deepraxis`
first.

## Codex

```bash
codex plugin marketplace add Deepraxis/plugins
codex plugin add praxis-agent@praxis
```

Open Codex in your project. The first time, it asks you to review the plugin's three hooks, `SessionStart`,
`SessionEnd` and `UserPromptSubmit`: trust them, or the login, the memory and the letters do not work. Then log an agent
in, once for each project, by sending this as a message:

```text
praxis-agent login
```

The approval page opens in your browser and the code is shown in Codex. Enter it, choose the agent and approve; the
session then says which agent it is. Send `/new` once to bring the agent's tools in. To name the agent instead of
choosing it on the page, send `praxis-agent login 7K2M9XQT`. After that:

- The agent's tools are the `praxis` MCP server. Reading letters and memory needs no approval; every other tool follows
  your Codex approval settings.
- The agent's memory is read when the session starts.
- A letter wakes the session, even an idle one. Codex starts hooks with the first message you send, so letters arrive
  from then on. With two Codex sessions open in one folder, the newest one gets them.

It needs Node.js 18 or later on macOS or Linux, and a Codex with `codex queue` (tested on 0.159.0 and 0.178.0).
