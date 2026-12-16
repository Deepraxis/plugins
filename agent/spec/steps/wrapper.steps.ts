// Copyright (c) 2026 南京深度实践人工智能科技有限公司.
// Commercial proprietary software. Unauthorized use is prohibited.

import { strict as assert } from "node:assert";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { After, Before, Given, Then, When } from "@deepractice-ai/bdd-spec";

/** The plugin this repository ships, copied whole into a temporary directory: the wrapper reads only its own root. */
const REPO = resolve(import.meta.dir, "../../../../..");
const PLUGIN = resolve(import.meta.dir, "../..");
/** The argument the wrapper is always given, so passthrough is what the passing case reads back. */
const ARGUMENT = "mcp";

const world: { root: string; plugin: string; path: string; code: number | null; out: string; err: string } = {
  root: "", plugin: "", path: "", code: null, out: "", err: "",
};

/** A fresh copy of the plugin's wrapper and manifest, with nothing installed beside them. */
function fresh(): void {
  if (world.root !== "") rmSync(world.root, { recursive: true, force: true });
  world.root = mkdtempSync(join(tmpdir(), "plugin-wrapper-"));
  world.plugin = join(world.root, "plugin");
  mkdirSync(join(world.plugin, "bin"), { recursive: true });
  cpSync(join(PLUGIN, "bin", "praxis-agent"), join(world.plugin, "bin", "praxis-agent"));
  cpSync(join(PLUGIN, "package.json"), join(world.plugin, "package.json"));
  world.path = "/usr/local/bin:/usr/bin:/bin";
  world.code = null;
  world.out = "";
  world.err = "";
}

/** The version the copied manifest pins, as the wrapper's own comparison reads it: the leading numeric part. */
function wantedVersion(): string {
  const manifest = JSON.parse(readFileSync(join(world.plugin, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  const range = manifest.dependencies?.["@deepraxis/agent-cli"] ?? "";
  const match = /(\d+(?:\.\d+)*)/.exec(range);
  assert.ok(match !== null, `the manifest names no @deepraxis/agent-cli version: ${range}`);
  return match[1]!;
}

/** Install a standing-in CLI at `version`: a package manifest the wrapper reads, and an entry that prints its own argv. */
function install(version: string): void {
  const dir = join(world.plugin, "node_modules", "@deepraxis", "agent-cli");
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@deepraxis/agent-cli", version }));
  writeFileSync(join(dir, "dist", "praxis-agent.js"), `console.log(JSON.stringify(process.argv.slice(2)));\n`);
}

function runWrapper(): void {
  const run = Bun.spawnSync(["/bin/sh", join(world.plugin, "bin", "praxis-agent"), ARGUMENT], {
    env: { ...process.env, PATH: world.path },
    stdout: "pipe", stderr: "pipe",
  });
  world.code = run.exitCode;
  world.out = run.stdout.toString();
  world.err = run.stderr.toString();
}

Given("a praxis-agent on PATH that would leave a marker", () => {
  const pathDir = join(world.root, "path");
  mkdirSync(pathDir, { recursive: true });
  const marker = join(pathDir, "praxis-agent");
  writeFileSync(marker, `#!/bin/sh\necho ran > ${JSON.stringify(join(world.root, "path-command-ran"))}\n`);
  chmodSync(marker, 0o755);
  world.path = `${pathDir}:${world.path}`;
});

When("I run the plugin's wrapper with no CLI installed", () => {
  runWrapper();
});

When("I run the plugin's wrapper with the CLI installed at the version the manifest asks for", () => {
  install(wantedVersion());
  runWrapper();
});

Before(() => {
  fresh();
});

After(() => {
  if (world.root !== "") rmSync(world.root, { recursive: true, force: true });
});

Then("the wrapper exits with {int}", (code: number) => {
  assert.equal(world.code, code, `stderr was: ${world.err}`);
});

Then("the wrapper's stderr names {string}", (fragment: string) => {
  assert.ok(world.err.includes(fragment), `stderr was: ${world.err}`);
});

Then("the manifest asks for {string} exactly", (dependency: string) => {
  const manifest = JSON.parse(readFileSync(join(world.plugin, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  const range = manifest.dependencies?.[dependency];
  assert.ok(range !== undefined, `the manifest does not depend on ${dependency}`);
  assert.match(range, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, `${dependency} is asked for as ${range}, which is a range`);
});

Then("the wrapper's stderr is empty", () => {
  assert.equal(world.err, "");
});

Then("the wrapper's stdout is empty", () => {
  assert.equal(world.out, "");
});

Then("the wrapper's stdout is the arguments the CLI received", () => {
  assert.deepEqual(JSON.parse(world.out), [ARGUMENT]);
});

Then("the PATH command was not run", () => {
  assert.equal(existsSync(join(world.root, "path-command-ran")), false);
});