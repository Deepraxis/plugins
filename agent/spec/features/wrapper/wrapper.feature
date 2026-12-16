# Copyright (c) 2026 南京深度实践人工智能科技有限公司.
# Commercial proprietary software. Unauthorized use is prohibited.

@plugin @size:small
Feature: The plugin's praxis-agent wrapper
  The plugin holds no behaviour of its own: its MCP server, hook and mod all run the CLI its manifest installs with it
  (ADR-180 §3). The wrapper answers for that install only — never for a praxis-agent found on PATH, because a person's
  global install must not answer for the plugin — and a missing install is one line on stderr and exit 78 (EX_CONFIG),
  so Claude Code shows the MCP server failing to start instead of a command that quietly answers for something else.

  Scenario: a missing install is refused with the way to fix it
    When I run the plugin's wrapper with no CLI installed
    Then the wrapper exits with 78
    And the wrapper's stderr names "@deepraxis/agent-cli is not installed with this plugin"
    And the wrapper's stderr names "/plugin update agent@praxis"
    And the wrapper's stderr names "npm install"
    And the wrapper's stdout is empty

  Scenario: the pinned install runs the CLI with the arguments it was given
    When I run the plugin's wrapper with the CLI installed at the version the manifest asks for
    Then the wrapper exits with 0
    And the wrapper's stdout is the arguments the CLI received
    And the wrapper's stderr is empty

  Scenario: a praxis-agent on PATH never answers for the plugin
    Given a praxis-agent on PATH that would leave a marker
    When I run the plugin's wrapper with no CLI installed
    Then the wrapper exits with 78
    And the PATH command was not run

  Scenario: the manifest asks for one CLI version, not a range
    Then the manifest asks for "@deepraxis/agent-cli" exactly