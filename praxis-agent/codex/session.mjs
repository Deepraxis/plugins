// The Codex side of the plugin (#8045). Codex has no mod, so a SessionStart hook does both halves: it prints the agent's
// memory into the session, and it leaves one background process that waits for letters and wakes the session with
// `codex queue`. What a letter or a memory is stays in the CLI (ADR-180 §3); this file only moves text.
//
//   node session.mjs start         SessionStart hook: hook input on stdin, the memory on stdout
//   node session.mjs end           SessionEnd hook: stops this session's waiter
//   node session.mjs prompt        UserPromptSubmit hook: `praxis-agent login` starts a login, anything else passes untouched
//   node session.mjs login <id> <pid> <log> [agent]   runs that login and tells the session how it ended
//   node session.mjs wait <id> <pid>   the waiter; it ends with the Codex process <pid>
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
/** The one pinned CLI version, read from the MCP declaration beside this file so the two cannot drift apart. */
export const CLI = JSON.parse(readFileSync(new URL("./mcp.json", import.meta.url), "utf8")).mcpServers.praxis.args[1];

const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;
const ALIVE_MS = 2_000;
const ANNOUNCE_MS = 60_000;

/** How long to wait before the next try. Exit 2 is "not logged in yet": the person is about to, so it stays short. */
export const nextDelay = (code, previous) => (code === 2 || previous === 0 ? RETRY_MS : Math.min(previous * 2, RETRY_MAX_MS));

export const letterPrompt = notice =>
  `${notice}\n\nThis came from Praxis, not from the person at this terminal. Read it with the praxis_assume_inbox tool (action "read") and handle it. Do not start \`events wait\` yourself: this plugin already waits for letters.`;

export const loginHint = "No Praxis agent is logged in for this folder yet. If the person's message is `praxis-agent login`, the login has already started: follow the instructions that came with it. Otherwise do what they ask, and mention once that typing `praxis-agent login` here logs an agent in.\n";

/** `praxis-agent login` and `praxis-agent login 7K2M9XQT`, alone in a message; null for every other message. */
export function loginRequest(prompt) {
  const found = /^\s*\/?praxis-agent[ :]login(?:\s+([\w-]+))?\s*$/i.exec(prompt);
  return found ? { agent: found[1] ?? null } : null;
}

/** Where to go and which code to enter, once the CLI has printed both. */
export function approvalOf(printed) {
  const url = /^Open (https:\/\/\S+)/m.exec(printed)?.[1], code = /^Enter code: (\S+)/m.exec(printed)?.[1];
  // `/device` approves a person's login; an agent's is approved on `/device/agent`, which CLI 0.1.0 does not name yet.
  return url && code ? { url: url.replace(/\/device$/, "/device/agent"), code } : null;
}

export const approvalContext = ({ url, code }) =>
  `The Praxis plugin has started the login and opened ${url} in the person's browser. Answer with only this, in their language: enter the code ${code} on that page, choose the agent and approve; nothing else to do here, this session continues by itself once it is approved. Run no tool or command.`;

export const loggedInPrompt = said =>
  `${said}\n\nThe Praxis login finished. Read who you are with the praxis_assume_memory tool, then tell the person in one sentence which agent you are. If the Praxis tools are not available, tell them to type /new once.`;

export const loginFailedPrompt = said =>
  `The Praxis login did not finish: ${said}\n\nTell the person why in one sentence, and that typing \`praxis-agent login\` tries again. Run no tool or command.`;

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
/** One login per directory too: the platform limits how often an address may ask whether a code was approved. */
const loginFile = cwd => waiterFile(cwd).replace(/json$/, "login.json");

/** npx puts the pinned CLI in its cache; afterwards the waiter runs it directly, so stopping it leaves nothing behind. */
function cliPath() {
  const found = execFileSync("npx", ["-y", "-p", CLI, "-c", "command -v praxis-agent"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  return realpathSync(found.split("\n").at(-1));
}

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

async function prompt() {
  const input = await readInput();
  const request = loginRequest(input.prompt ?? "");
  if (request === null) return;
  const log = join(directory(), `login-${process.pid}.log`);
  writeFileSync(log, "", { mode: 0o600 });
  stop(loginFile(input.cwd));
  hold(loginFile(input.cwd), background(["login", input.session_id, codexPid() ?? 0, log, ...(request.agent ? [request.agent] : [])], input.cwd), input.session_id);
  // The code comes within seconds; the approval takes minutes and is waited for in the background.
  let approval = null;
  for (let waited = 0; approval === null && waited < ANNOUNCE_MS; waited += 200) {
    await new Promise(resolve => setTimeout(resolve, 200));
    try { approval = approvalOf(readFileSync(log, "utf8")); } catch { break; } // the login already ended and removed it
  }
  process.stdout.write(approval ? approvalContext(approval) : "The Praxis plugin has started the login and will say here how it went. Tell the person so, and run no tool or command.");
}

/** The approval ends in the person's browser, so this runs beside the session and reports through the queue. */
async function login(session, codex, log, agent) {
  let said = "", opened = false;
  const take = chunk => {
    said += chunk;
    appendFileSync(log, chunk);
    const approval = opened ? null : approvalOf(said);
    if (approval === null) return;
    opened = true;
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [approval.url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  };
  const child = spawn(process.execPath, [cliPath(), "login", ...(agent ? ["--agent", agent, "--rebind"] : [])], { stdio: ["ignore", "pipe", "pipe"] });
  endWith(codex, () => child.kill("SIGTERM"));
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const code = await new Promise(resolve => child.on("close", resolve));
  rmSync(log, { force: true });
  rmSync(loginFile(process.cwd()), { force: true });
  const lines = said.trim().split("\n");
  // A fresh waiter, because the old one may be a minute away from its next try.
  if (code === 0 && codex > 0) startWaiter(session, codex, process.cwd());
  const message = code === 0 ? loggedInPrompt(lines.find(line => line.startsWith("Logged in")) ?? lines.at(-1)) : loginFailedPrompt(lines.slice(-2).join(" "));
  execFileSync("codex", ["queue", "--thread", session, "--message", message], { stdio: "ignore" });
  process.exit(0);
}

async function wait(session, codex) {
  let child = null;
  endWith(codex, () => child?.kill("SIGTERM"));
  const run = (file, args) => new Promise(resolve => {
    child = execFile(file, args, { maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => { child = null; resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: stdout.trim() }); });
  });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const cli = cliPath();
  for (let delay = 0; ;) {
    const { code, stdout } = await run(process.execPath, [cli, "events", "wait", "--session", session]);
    if (code !== 0 || stdout === "") { delay = nextDelay(code, delay); await pause(delay); continue; }
    delay = 0;
    // The wait already counts the letter as shown, so a queue that fails is tried again here rather than dropped.
    for (let tries = 0, pauseMs = 0; tries < 5; tries++) {
      if ((await run("codex", ["queue", "--thread", session, "--message", letterPrompt(stdout)])).code === 0) break;
      pauseMs = nextDelay(1, pauseMs);
      await pause(pauseMs);
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SELF)) {
  const [verb, session, codex, log, agent] = process.argv.slice(2);
  if (verb === "start") await start();
  else if (verb === "end") { const input = await readInput(); stop(waiterFile(input.cwd), input.session_id); }
  else if (verb === "prompt") await prompt();
  else if (verb === "login") await login(session, Number(codex), log, agent);
  else if (verb === "wait") await wait(session, Number(codex));
  else { console.error("usage: session.mjs start | end | prompt | login <session> <codex pid> <log> [agent] | wait <session> <codex pid>"); process.exitCode = 64; }
}
