import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";

const release = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const compare = (a,b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
};

// The public plugin embeds its CLI. An old waiter can survive removal of the
// entire version directory. Keep its process, cwd and ack across replacements.
export function bundledCli(current) {
  if (existsSync(current)) return current;
  const versionDir = dirname(dirname(current));
  const old = basename(versionDir);
  const root = dirname(versionDir);
  const suffix = join("plugins", "cache", "praxis", "praxis-agent");
  if (!release.test(old) || !root.endsWith(sep + suffix)) return;
  try {
    if (realpathSync(root) !== root) return;
    const versions = readdirSync(root).filter(v => release.test(v) && compare(v, old) > 0);
    for (const v of versions.sort((a,b) => compare(b,a))) {
      try {
        const dir = join(root, v);
        const manifest = join(dir, ".codex-plugin", "plugin.json");
        const cli = join(dir, "cli", "praxis-agent.js");
        if (realpathSync(manifest) !== manifest || realpathSync(cli) !== cli) continue;
        if (!lstatSync(manifest).isFile() || !lstatSync(cli).isFile() || !lstatSync(cli).size) continue;
        const meta = JSON.parse(readFileSync(manifest, "utf8"));
        if (meta.name === "praxis-agent" && meta.version === v) return cli;
      } catch { /* installation in progress */ }
    }
  } catch { /* cache temporarily absent */ }
}
