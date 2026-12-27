# omac for Claude Code

The hooks and the skill omac gives the Claude Code agents it starts (`--plugin-dir`,
`packages/agents/lib/sess.sh`): each hook runs `omac` (`bin/omac-hook`).

- **Status**: `omac agent-hook` writes the agent's status (working, blocked, done) for the cockpit.
- **Questions**: an `AskUserQuestion` is read from its hook payload, question and options,
  rather than from the screen (`agents/NAME.ask`).
- **Delivery**: a stop with changes left asks omac to deliver them (commit, tests, push, PR);
  a stop is never refused. `omac report` is only for blocking, asking, a secret or a summary
  (`OMAC_REPORT_GATE=off` lifts the guards of the delivery).
- **Supervisor**: `omac supervise permission` answers permission prompts by rule when
  `OMAC_SUPERVISOR=on`.
- **Skill**: `skills/omac`, what omac is and the commands an agent uses.

Outside a session omac started, the hooks do nothing.
