---
description: Sign in to Praxis in the browser (runs `praxis login`)
argument-hint: "[--as agent:<id>]"
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/praxis" login:*)
---
Run `"${CLAUDE_PLUGIN_ROOT}/bin/praxis" login $ARGUMENTS` with the Bash tool: this exact path, which is the Praxis CLI installed with this plugin, never a `praxis` found elsewhere on PATH. It prints a URL and a code and waits until the person approves in the browser: show both to the person as soon as they appear, then report who is signed in. Do not retry or change the arguments.
