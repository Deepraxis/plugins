---
description: Run a `praxis agent` command, such as connect, connect status or disconnect
argument-hint: "connect | connect status | disconnect"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/praxis" agent:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/praxis" agent $ARGUMENTS` with the Bash tool: this exact path, which is the Praxis CLI installed with this plugin, never a `praxis` found elsewhere on PATH, and the arguments exactly as given. Then report the result in a sentence or two. With `connect`, say which directory is now reachable from the Praxis Console and give the Console link the command prints. If it fails, quote the error and its hint; do not try another command instead.
