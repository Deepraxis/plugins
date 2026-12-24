// Local reflection (#8753). A fresh subagent checks the work; this SubagentStart hook hands it the person's own
// words and the latest steps straight from the transcript on this computer. Nothing is uploaded, and the working
// agent never retells its own history. No dependencies: both hosts run it with plain node.
//
//   node reflect.mjs brief   SubagentStart hook: hook input on stdin, the brief on stdout
//   node reflect.mjs guard   Claude Code PreToolUse hook: keeps the reviewer inside the project
//   node reflect.mjs hint [codex]   SessionStart hook: when to use the subagent
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CODEX_AGENT = "praxis_reflect";
export const CLAUDE_AGENT = "praxis-agent:reflect";
const AGENTS = new Set([CLAUDE_AGENT, CODEX_AGENT]);
// Claude Code replaces hook output over 10,000 characters with a short preview.
export const LIMIT = 9_500;
const MAX_BYTES = 256 * 1024 * 1024;

/** "cloud" uploads the conversation for a server review. Everything else stays on this computer. */
export function reflectMode(env = process.env, home = homedir()) {
  if (env.PRAXIS_AGENT_REFLECT !== undefined) return env.PRAXIS_AGENT_REFLECT === "cloud" ? "cloud" : "local";
  try {
    return JSON.parse(readFileSync(join(home, ".praxis-agent", "settings.json"), "utf8")).reflect === "cloud" ? "cloud" : "local";
  } catch { return "local"; }
}

const textOf = content => typeof content === "string" ? content
  : (Array.isArray(content) ? content : []).map(b => b?.text ?? (/image/.test(b?.type ?? "") ? "[image]" : "")).filter(Boolean).join("\n");
// Text a host or this plugin put into the user's place. It is not the person speaking.
const NOTICE = /^\s*(?:【Praxis (?:系统通知|system notification)】|⏰|<(?:channel|task-notification|subagent_notification|agent-message)\b)/i;
const CONTEXT = /^\s*(?:<(?:environment_context|user_instructions|permissions instructions|turn_aborted|skill|local-command-stdout|local-command-caveat|system-reminder)\b|# AGENTS\.md instructions)/i;

/** Every visible row of a Codex or Claude Code transcript, oldest first: { kind, text }. */
export function rowsOf(raw) {
  const rows = [];
  const add = (kind, text) => { if (text?.trim()) rows.push({ kind, text: text.trim() }); };
  const user = content => {
    const text = textOf(content).replace(/<system-reminder>[^]*?<\/system-reminder>/g, "");
    if (!CONTEXT.test(text)) add(NOTICE.test(text) ? "notice" : "user", text);
  };
  for (const line of raw.split("\n")) {
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (r?.type === "response_item" && r.payload) {
      const p = r.payload;
      if (p.type === "message" && p.role === "user") user(p.content);
      else if (p.type === "message" && p.role === "assistant") add("agent", textOf(p.content));
      else if (/_call$/.test(p.type ?? "")) add("tool call", `${p.name ?? p.type} ${p.arguments ?? p.input ?? JSON.stringify(p.action ?? "")}`);
      else if (/_call_output$/.test(p.type ?? "")) add("tool result", textOf(p.output));
    } else if (r?.type === "attachment" && r.attachment?.type === "queued_command" && !r.isSidechain) {
      // What the person typed while the agent was working, often a change of mind.
      if (r.attachment.commandMode === "task-notification") add("notice", textOf(r.attachment.prompt));
      else user(r.attachment.prompt);
    } else if ((r?.type === "user" || r?.type === "assistant") && !r.isMeta && !r.isSidechain && !r.isCompactSummary && r.message) {
      const content = r.message.content;
      if (r.type === "user" && !(Array.isArray(content) && content.some(b => b?.type === "tool_result"))) user(content);
      else for (const b of typeof content === "string" ? [{ type: "text", text: content }] : content ?? []) {
        if (b.type === "text") r.type === "user" ? user(b.text) : add("agent", b.text);
        else if (b.type === "tool_use") add("tool call", `${b.name} ${JSON.stringify(b.input)}`);
        else if (b.type === "tool_result") add("tool result", textOf(b.content));
      }
    }
  }
  return rows;
}

const cut = (s, n) => s.length <= n ? s : `${s.slice(0, Math.ceil(n * 0.7))} …[cut]… ${s.slice(-Math.floor(n * 0.3))}`;

/** The brief: the first request, then as many later user messages and latest steps as fit. */
export function briefOf(rows, transcript = "") {
  const all = rows.map((r, i) => ({ ...r, n: i + 1 }));
  const line = (r, n) => `[${r.n}] ${r.kind === "user" ? "" : r.kind + ": "}${cut(r.text, n)}`;
  // Newest first until the budget is gone, then back into reading order.
  const fill = (list, budget, size) => {
    const kept = [];
    for (const r of list.toReversed()) {
      const s = line(r, size(r));
      if ((budget -= s.length + 1) < 0) break;
      kept.unshift(s);
    }
    return kept;
  };
  const users = all.filter(r => r.kind === "user");
  const first = users.length ? [line(users[0], 1_200)] : [];
  const later = fill(users.slice(1), 3_400, () => 1_200);
  const steps = fill(all, 4_000, r => r.kind === "agent" || r.kind === "user" ? 900 : 350);
  const missing = users.length - first.length - later.length;
  return [
    `<user_messages total="${users.length}" left_out="${missing}">`, ...first, ...(missing ? [`(${missing} older messages left out)`] : []), ...later, "</user_messages>",
    "<latest_steps>", ...steps, "</latest_steps>",
    ...(transcript ? [`Full transcript, if you need an older row: ${transcript}`] : []),
  ].join("\n");
}

export function brief(input) {
  if (input?.hook_event_name !== "SubagentStart" || !AGENTS.has(input.agent_type) || typeof input.transcript_path !== "string") return "";
  let text;
  try {
    if (statSync(input.transcript_path).size > MAX_BYTES) throw Error("too large");
    const rows = rowsOf(readFileSync(input.transcript_path, "utf8"));
    if (!rows.some(r => r.kind === "user")) throw Error("no user message");
    // Codex reads anywhere without asking. In Claude Code a path outside the project would stop on a question.
    text = briefOf(rows, input.agent_type === CODEX_AGENT ? input.transcript_path : "");
  } catch {
    text = "The conversation could not be read. Answer exactly: UNAVAILABLE: the conversation could not be read. Do not judge the work.";
  }
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: text } });
}

const real = path => { try { return realpathSync(path); } catch { return dirname(path) === path ? path : join(real(dirname(path)), path.slice(dirname(path).length)); } };

/**
 * Nobody may be there to answer a permission question, and one open question stops the whole session. So the reviewer is
 * refused a path outside the project at once, and says what it could not check.
 */
export function guard(input) {
  if (input?.hook_event_name !== "PreToolUse" || input.agent_type !== CLAUDE_AGENT || input.permission_mode === "bypassPermissions") return "";
  const asked = input.tool_input?.file_path ?? input.tool_input?.path;
  const paths = [asked, input.tool_name === "Glob" && isAbsolute(input.tool_input?.pattern ?? "") ? input.tool_input.pattern.replace(/[*?[{].*$/, "") : undefined].filter(p => typeof p === "string");
  const root = real(input.cwd);
  const outside = paths.some(p => { const r = relative(root, real(resolve(root, p))); return r === ".." || r.startsWith("../") || isAbsolute(r); });
  return outside ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "Outside the project folder. Do not look elsewhere: judge from the conversation and the project files, and say what you could not check." } }) : "";
}

const MARK = "# Managed by the praxis-agent plugin. Edits are replaced; delete this line to keep your own version.";

/** A Codex plugin cannot ship a custom agent, so the plugin keeps one file of its own in the Codex home. */
export function installCodexAgent(home = process.env.CODEX_HOME || join(homedir(), ".codex"), source = new URL("./agents/reflect.md", import.meta.url)) {
  const [, head, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(readFileSync(source, "utf8"));
  const description = /^description: (.+)$/m.exec(head)[1];
  const text = `${MARK}\nname = "${CODEX_AGENT}"\ndescription = ${JSON.stringify(description)}\nsandbox_mode = "read-only"\ndeveloper_instructions = ${JSON.stringify(body.trim())}\n`;
  const file = join(home, "agents", "praxis-reflect.toml");
  if (existsSync(file)) {
    const now = readFileSync(file, "utf8");
    if (now === text || !now.startsWith(MARK)) return false;
  }
  mkdirSync(join(home, "agents"), { recursive: true });
  const temp = `${file}.${process.pid}`;
  writeFileSync(temp, text, { mode: 0o600 });
  renameSync(temp, file);
  return true;
}

// A description alone was not enough: in four Claude Code runs the subagent was never started (#8753).
export const hint = agent => `Independent check: before you report multi-step work as done, after the user changes direction, or when the same step has failed twice, start one subagent of type "${agent}" with only the message "check", and wait for it. Do this even when your own checks pass: it looks for what you missed. It gets the conversation by itself, so do not summarise it. Treat its answer as advice: verify it, then fix what is really wrong. Once per piece of work, never in a loop, and not for simple questions. If that agent type is not available, go on without it.`;

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    let raw = "";
    for await (const chunk of process.stdin) raw += chunk;
    const input = JSON.parse(raw);
    if (process.argv[2] === "brief") process.stdout.write(brief(input));
    else if (process.argv[2] === "guard") process.stdout.write(guard(input));
    else if (process.argv[2] === "hint" && input.agent_id == null && input.agent_type == null && reflectMode() === "local") {
      const codex = process.argv[3] === "codex";
      if (codex) installCodexAgent();
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: hint(codex ? CODEX_AGENT : CLAUDE_AGENT) } }));
    }
  } catch { /* a hook never breaks the session */ }
}
