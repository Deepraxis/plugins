// The Codex side of the plugin (#8045). Codex has no mod, so a SessionStart hook does both halves: it prints the agent's
// memory into the session, and it leaves one background process that waits for letters and wakes the session with
// `codex queue`. What a letter or a memory is stays in the CLI (ADR-180 §3); this file only moves text.
// Logging in is not here either: it is the `praxis-agent.login` tool of the MCP server, which is already running.
//
//   node session.mjs start         SessionStart hook: hook input on stdin, the memory on stdout
//   node session.mjs end           SessionEnd hook: stops this session's waiter
//   node session.mjs wait <id> <pid>   the waiter; it ends with the Codex process <pid>
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
/** The CLI ships inside the plugin, so starting it downloads nothing and reads nothing of the folder the session is in. */
import { bundledCli } from "./bundled-cli.mjs";
const cliPath = () => fileURLToPath(new URL("../cli/praxis-agent.js", import.meta.url));

const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;
const ALIVE_MS = 2_000;

/** How long to wait before the next try. Exit 2 is "not logged in yet": the person is about to, so it stays short. */
export const nextDelay = (code, previous) => (code === 2 || previous === 0 ? RETRY_MS : Math.min(previous * 2, RETRY_MAX_MS));

import { queueNotice } from "./queue.mjs";
import { letterPrompt } from "../notice.mjs";
export { letterPrompt };

export const loginHint = "No Praxis agent is logged in for this folder yet. When the person asks to log in to Praxis (or types `praxis-agent login`), call the praxis-agent.login tool, not a command. Otherwise do what they ask, and mention once that they can ask you to log in to Praxis.\n";

/** The Codex process a hook runs under: the nearest ancestor whose program is codex. `rows` is `ps -o pid=,ppid=,comm=`. */
export function codexAncestor(rows, from) {
  const byPid = new Map(rows.split("\n").map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean)
    .map(m => [Number(m[1]), { ppid: Number(m[2]), comm: m[3] }]));
  for (let pid = from, hops = 0; pid > 1 && hops < 20; hops++) {
    const row = byPid.get(pid);
    if (!row) return null;
    if (/(^|\/)codex([-.][\w.-]+)?$/i.test(row.comm)) return pid;
    pid = row.ppid;
  }
  return null;
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const directory = () => { const dir = join(tmpdir(), `praxis-agent-codex-${process.getuid?.() ?? 0}`); mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; };
/** One waiter per directory, held by the newest session there: two sessions woken by one letter would both answer it. */
const waiterFile = cwd => join(directory(), `${createHash("sha256").update(cwd).digest("hex").slice(0, 24)}.json`);
/** Stops the process a file names; with `session`, only when that session is the one holding it. */
function stop(file, session = null) {
  let held;
  try { held = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
  if (session !== null && held.session !== session) return;
  if (Number.isInteger(held.pid) && held.pid > 1 && alive(held.pid)) process.kill(held.pid, "SIGTERM");
  rmSync(file, { force: true });
}

/** Ends this process, and what it runs, when it is told to or when Codex is gone. */
function endWith(codex, killChild) {
  const finish = () => { killChild(); process.exit(0); };
  process.on("SIGTERM", finish);
  if (codex > 0) setInterval(() => { if (!alive(codex)) finish(); }, ALIVE_MS);
}

const readInput = async () => { let text = ""; for await (const chunk of process.stdin) text += chunk; return JSON.parse(text); };

function codexPid() {
  try { return codexAncestor(execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8" }), process.ppid); } catch { return null; }
}

/** A process that outlives the hook that started it. */
function background(args, cwd) {
  const child = spawn(process.execPath, [SELF, ...args.map(String)], { detached: true, stdio: "ignore", cwd });
  child.unref();
  return child.pid;
}

const hold = (file, pid, session) => writeFileSync(file, JSON.stringify({ pid, session }), { mode: 0o600 });

/** SessionStart also fires on resume, clear and compaction: the old waiter is replaced, never joined. */
function startWaiter(session, codex, cwd) {
  stop(waiterFile(cwd));
  hold(waiterFile(cwd), background(["wait", session, codex], cwd), session);
}

async function start() {
  const input = await readInput();
  const codex = codexPid();
  if (codex !== null) startWaiter(input.session_id, codex, input.cwd);
  const memory = spawn(process.execPath, [cliPath(), "memory", "--hook", "SessionStart"], { stdio: ["pipe", "pipe", "pipe"], cwd: input.cwd });
  let out = "", err = "";
  memory.stdout.on("data", chunk => { out += chunk; });
  memory.stderr.on("data", chunk => { err += chunk; });
  memory.stdin.end(JSON.stringify(input));
  memory.on("close", code => {
    // The CLI's own hint names a Claude Code command.
    if (/not logged in/i.test(out + err)) { process.stdout.write(loginHint); return; }
    process.stdout.write(out);
    process.stderr.write(err);
    process.exitCode = code ?? 1;
  });
}

export function groupProgress(cwd, env = process.env) {
  if (env.PRAXIS_AGENT_COALESCE !== undefined) return env.PRAXIS_AGENT_COALESCE === "1";
  if (!env.HOME) return false;
  try {
    const config = JSON.parse(readFileSync(join(env.HOME, ".praxis-agent", "codex.json"), "utf8"));
    return Array.isArray(config.coalesceDirectories) && config.coalesceDirectories.includes(cwd);
  } catch { return false; }
}

async function wait(session, codex) {
  let child = null;
  endWith(codex, () => child?.kill("SIGTERM"));
  const run = (file, args, env = process.env) => new Promise(resolve => {
    child = execFile(file, args, { env, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => { child = null; resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: stdout.trim() }); });
  });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let installed = cliPath();
  let ack = "";
  for (let delay = 0; ;) {
    const cli = bundledCli(installed);
    if (!cli) { delay = nextDelay(1, delay); await pause(delay); continue; }
    installed = cli;
    const mode = groupProgress(process.cwd()) ? "group" : "drain";
    const { code, stdout } = await run(process.execPath, [cli, "events", "wait", "--session", session], {
      ...process.env, PRAXIS_AGENT_CODEX_WAIT: mode, PRAXIS_AGENT_CODEX_ACK: ack,
    });
    if (code !== 0 || stdout === "" || stdout.startsWith("本会话已有")) { delay = nextDelay(code, delay); await pause(delay); continue; }
    delay = 0;
    // The bundled CLI frames every wake, so a sender cannot inject protocol fields.
    let wake;
    try { wake = JSON.parse(stdout); } catch { /* older CLI prints plain text */ }
    if (wake?.praxisWake === 1 && wake.staged) continue;
    const message = wake?.praxisWake === 1 ? wake.message : stdout;
    // The wait already counts the letter as shown, so a queue that fails is tried again here rather than dropped.
    for (let tries = 0, pauseMs = 0; tries < 5; tries++) {
      if (await queueNotice(session, letterPrompt(message), directory(), async text => (await run("codex", ["queue", "--thread", session, "--message", text])).code === 0)) {
        ack = wake?.praxisWake === 1 ? wake.token ?? "" : "";
        break;
      }
      pauseMs = nextDelay(1, pauseMs);
      await pause(pauseMs);
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SELF)) {
  const [verb, session, codex] = process.argv.slice(2);
  if (verb === "start") await start();
  else if (verb === "end") { const input = await readInput(); stop(waiterFile(input.cwd), input.session_id); }
  else if (verb === "wait") await wait(session, Number(codex));
  else { console.error("usage: session.mjs start | end | wait <session> <codex pid>"); process.exitCode = 64; }
}
