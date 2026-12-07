import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// scripts/pilot-keychain-guard.sh refuses a pilot binary that names any
// Keychain item or shared store of the installed app (REQ-005).
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/pilot-keychain-guard.sh");
const PREFIX = "com.colmenis.buzz.desktop.pilot";
// Every service the app names, release and debug, as rodata would hold them:
// string literals packed with no separator.
const SERVICES = [
  "identity",
  "identity.debug",
  "agents",
  "federated-session",
  "federated-session.debug",
  "agent-env",
  "agent-env.debug",
  "agent-env.agent",
  "agent-env.agent.debug",
  "claude-api-key",
  "claude-api-key.debug",
  "jev-key",
  "jev-key.debug",
  "external-app-pairing.v1",
];
const LEGACY = [
  "identity",
  "identity.debug",
  "agents",
  "jev-key",
  "jev-key.debug",
];
const pilot = [
  ...SERVICES.map((name) => `${PREFIX}.${name}`),
  ...LEGACY.map((name) => `${PREFIX}.legacy.${name}`),
  `.${PREFIX}.legacy.instance.lock`,
];

function guard(...contents) {
  const dir = mkdtempSync(join(tmpdir(), "pilot-guard-"));
  const files = contents.map((body, index) => {
    const file = join(dir, `bin${index}`);
    writeFileSync(file, Buffer.from(`\x00\x01${body}\x7f\x00`, "latin1"));
    return file;
  });
  return spawnSync("bash", [script, PREFIX, ...files], { encoding: "utf8" });
}

test("passes a binary that names only pilot items", () => {
  const { status, stdout, stderr } = guard(pilot.join(""));
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /OK/);
});

test("allows the development identifier, which is not a Keychain item", () => {
  const { status, stdout, stderr } = guard(
    `${pilot.join("")}\x00com.colmenis.buzz.desktop.dev\x00`,
  );
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /allowed: com\.colmenis\.buzz\.desktop\.dev/);
});

test("refuses every installed-app service, release and debug", () => {
  for (const name of SERVICES) {
    const leaked = `com.colmenis.buzz.desktop.${name}`;
    const { status, stderr } = guard(`${pilot.join("")}${leaked}`);
    assert.notEqual(status, 0, leaked);
    assert.match(stderr, /installed app/, leaked);
  }
});

test("refuses any pre-1.0 store name", () => {
  for (const name of [...LEGACY, "instance.lock", "nexus-test-"]) {
    const leaked = `dev.local.buzz.foundation.${name}`;
    const { status } = guard(`${pilot.join("")}\x00${leaked}\x00`);
    assert.notEqual(status, 0, leaked);
  }
});

test("refuses an unknown name under the release prefix", () => {
  const { status } = guard(
    `${pilot.join("")}com.colmenis.buzz.desktop.new-item`,
  );
  assert.notEqual(status, 0);
});

test("checks every file it is given", () => {
  const { status, stderr } = guard(
    pilot.join(""),
    `${PREFIX}.identity com.colmenis.buzz.desktop.agents`,
  );
  assert.notEqual(status, 0);
  assert.match(stderr, /bin1/);
});

test("fails when the override never reached the build", () => {
  const { status, stderr } = guard("no keychain names here");
  assert.notEqual(status, 0);
  assert.match(stderr, /does not name .*pilot\.identity/);
});
