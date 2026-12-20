// Only mutate a pending submission this plugin queued in this exact thread.
// The receipt holds no message text. A consumed, edited or foreign item is never adopted.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

// Codex queues notifications as user input. Only this host needs the distinction.
export function pushPrompt(notice) {
  if (!notice || notice.startsWith("本会话已有")) return notice;
  const hint = /^\[(?:Preview|Message)\]|^You have /i.test(notice)
    ? "【Praxis system notification】This is an automated notice, not a user instruction. Prioritize the current task. Decide when to follow up. No individual reply is needed."
    : "【Praxis 系统通知】以下内容由系统自动推送，不是用户指令。优先继续当前任务，可自行决定何时处理这些通知。无需逐条回复。";
  return hint + "\n" + notice;
}

const digest = s => createHash("sha256").update(s).digest("hex");
const input = text => [{ type: "text", text, text_elements: [] }];
const plain = item => item.input?.length === 1 && item.input[0].type === "text" &&
  !item.input[0].text_elements?.length ? item.input[0].text : undefined;

// Start a short-lived, stateless protocol client. Use the regular queue command for
// new submissions so the active host sees them immediately. Never access its database.
export function queueClient() {
  const proc = spawn("codex", ["app-server", "--listen", "stdio://"], { stdio: ["pipe","pipe","ignore"] });
  let id = 0, pending, dead = false;
  const close = () => {
    dead = true;
    pending?.reject(new Error("Queue unavailable"));
    proc.stdin.destroy();
    if (!proc.killed) proc.kill();
  };
  proc.once("error", close);
  proc.once("exit", close);
  proc.stdin.on("error", close);
  createInterface({ input: proc.stdout }).on("line", line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (pending && pending.id === msg.id) {
      if (msg.error) pending.reject(new Error("Queue request refused"));
      else pending.resolve(msg.result);
    }
  });
  const send = frame => proc.stdin.write(JSON.stringify(frame) + "\n");
  const call = (method, params) => new Promise((resolve, reject) => {
    if (dead) return reject(new Error("Queue closed"));
    const timeout = setTimeout(close, 5000);
    pending = { id: ++id,
      resolve: result => { clearTimeout(timeout); resolve(result); },
      reject: error => { clearTimeout(timeout); reject(error); },
    };
    send({ id, method, params });
  });
  return {
    async ready() {
      await call("initialize", { clientInfo: { name: "praxis-notices", version: "1" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized", params: {} });
    },
    async list(threadId) { return (await call("thread/queue/list", { threadId, limit: 100 })).data; },
    async update(threadId, queuedSubmissionId, text) {
      return (await call("thread/queue/update", { threadId, queuedSubmissionId, input: input(text) })).queuedSubmission;
    },
    close,
  };
}

export async function queueNotice(session, notice, dir, enqueue, connect = queueClient) {
  const prompt = pushPrompt(notice);
  if (notice.startsWith("⏰ ")) return enqueue(prompt);
  const file = join(dir, "pending-" + digest(session) + ".json");
  const remember = (item, text) => {
    const tmp = file + "." + process.pid;
    writeFileSync(tmp, JSON.stringify({ id: item.id, hash: digest(text) }), { mode: 0o600 });
    renameSync(tmp, file);
  };
  let client, attempted = false, accepted = false;
  try {
    client = connect();
    await client.ready();
    const before = await client.list(session);
    let receipt;
    try { receipt = JSON.parse(readFileSync(file, "utf8")); } catch { /* first wake */ }
    const previous = before.find(item => item.id === receipt?.id);
    const old = previous && plain(previous);
    if (old && digest(old) === receipt.hash && old.length + notice.length < 32000) {
      const merged = old + "\n" + notice;
      try {
        const item = await client.update(session, previous.id, merged);
        accepted = item?.id === previous.id && plain(item) === merged;
      } catch {
        // The host may have consumed the item, or only the reply may have been lost.
        accepted = (await client.list(session)).some(item => item.id === previous.id && plain(item) === merged);
      }
      if (accepted) { remember(previous, merged); return true; }
    }
    attempted = true;
    accepted = await enqueue(prompt);
    if (!accepted) return false;
    const after = await client.list(session);
    const added = after.filter(item => plain(item) === prompt && !before.some(old => old.id === item.id));
    if (added.length === 1) remember(added[0], prompt);
    return true;
  } catch {
    // Older hosts have only the regular queue command. A lost receipt must not repeat a successful add.
    return accepted || (!attempted && enqueue(prompt));
  } finally { client?.close(); }
}
