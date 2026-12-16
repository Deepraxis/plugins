---
description: Sign this agent in to Praxis in the browser (runs `praxis-agent login`)
argument-hint: "[identity number or agent id]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/praxis-agent" login:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/praxis-agent" login $ARGUMENTS` with the Bash tool: this exact path, which is the agent CLI installed with this plugin, never a `praxis-agent` found elsewhere on PATH, and the arguments exactly as given.

It prints a URL and a code and waits until the person approves in the browser: show both to the person as soon as they appear, then report which agent and organization are signed in. Do not retry and do not change the arguments.

When it reports that no agent was named, give the person the two ways to name one, then run it again with what they pick:

- the agent's identity number, from the Praxis Console (智能体 → the agent → 接入);
- with no argument at all, run once in a terminal — `praxis-agent login` — where it lists the agents on this machine and asks which one to log in, or creates a new agent. A person who has no agent yet picks that last option there.