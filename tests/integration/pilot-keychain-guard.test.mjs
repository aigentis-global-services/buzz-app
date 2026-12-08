import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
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

// Release binaries pack literals with no separator: the dev identifier and the
// pilot prefix run into the next string (seen in the 0.1.1 aarch64 app).
test("reads a name run into the next string as that name", () => {
  const { status, stdout, stderr } = guard(
    `${pilot.join("")}com.colmenis.buzz.desktop.devcom.colmenis.buzz.desktop.pilotindex`,
  );
  assert.equal(status, 0, stdout + stderr);
});

test("still finds an installed-app name packed after an allowed one", () => {
  for (const packed of [
    "com.colmenis.buzz.desktop.devcom.colmenis.buzz.desktop.agents",
    `${PREFIX}com.colmenis.buzz.desktop.identity`,
    "com.colmenis.buzz.desktop.devdev.local.buzz.foundation.identity",
  ]) {
    const { status } = guard(`${pilot.join("")}${packed}`);
    assert.notEqual(status, 0, packed);
  }
});

test("refuses the packed names the reviewers named", () => {
  for (const packed of [
    "com.colmenis.buzz.desktop.devcom.colmenis.buzz.desktop.identity",
    "com.colmenis.buzz.desktop.pilotcom.colmenis.buzz.desktop.agents",
    "\x00dev.local.buzz.foundation.x\x00",
  ]) {
    const { status, stderr } = guard(`${pilot.join("")}${packed}`);
    assert.notEqual(status, 0, packed);
    assert.match(stderr, /::error::/, packed);
  }
});

test("names the blocked service whatever follows it", () => {
  for (const name of SERVICES.filter(
    (service) => !service.endsWith(".debug"),
  )) {
    const { status, stderr } = guard(
      `${pilot.join("")}xcom.colmenis.buzz.desktop.${name}zz`,
    );
    assert.notEqual(status, 0, name);
    assert.match(
      stderr,
      new RegExp(
        `blocked: com\\.colmenis\\.buzz\\.desktop\\.${name.replace(/\./g, "\\.")}`,
      ),
      name,
    );
  }
});

test("refuses a service under the development identifier", () => {
  const { status } = guard(
    `${pilot.join("")}\x00com.colmenis.buzz.desktop.dev.identity\x00`,
  );
  assert.notEqual(status, 0);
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

// The prefix check reads names through perl in a process substitution, where
// a missing perl would find nothing and pass: the guard must refuse to run.
test("fails when perl is not installed", () => {
  const bin = mkdtempSync(join(tmpdir(), "no-perl-"));
  for (const tool of ["bash", "grep", "sort"]) {
    const found = spawnSync("bash", ["-c", `command -v ${tool}`], {
      encoding: "utf8",
    }).stdout.trim();
    symlinkSync(found, join(bin, tool));
  }
  const dir = mkdtempSync(join(tmpdir(), "pilot-guard-"));
  const file = join(dir, "bin0");
  writeFileSync(file, pilot.join(""));
  const { status, stderr } = spawnSync(
    join(bin, "bash"),
    [script, PREFIX, file],
    {
      encoding: "utf8",
      env: { PATH: bin },
    },
  );
  assert.notEqual(status, 0);
  assert.match(stderr, /perl/);
});
