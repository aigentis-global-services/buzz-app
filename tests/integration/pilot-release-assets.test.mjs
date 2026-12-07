import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// scripts/pilot-release-assets.sh gathers the pilot installers that finished
// building, so one platform without a runner does not block the others (REQ-005).
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/pilot-release-assets.sh");
const VERSION = "0.1.1";
const EXPECTED = ["macos-aarch64", "macos-x64"];
const installer = {
  "macos-aarch64": `Colmenis-dev_${VERSION}_macos-aarch64.app.zip`,
  "macos-x64": `Colmenis-dev_${VERSION}_macos-x64.app.zip`,
  "windows-x64": `Colmenis-dev_${VERSION}_windows-x64-setup.exe`,
};

// One downloaded artifact directory, with the SHA256SUMS its build job wrote.
function artifact(platforms, name, files) {
  const dir = join(platforms, name);
  mkdirSync(dir, { recursive: true });
  const sums = Object.entries(files).map(([file, body]) => {
    writeFileSync(join(dir, file), body);
    return `${createHash("sha256").update(body).digest("hex")}  ./${file}\n`;
  });
  writeFileSync(join(dir, "SHA256SUMS"), sums.join(""));
  return dir;
}

function run(setup, expected = EXPECTED) {
  const work = mkdtempSync(join(tmpdir(), "pilot-release-"));
  const platforms = join(work, "platforms");
  mkdirSync(platforms);
  setup(platforms);
  const out = join(work, "pilot");
  const result = spawnSync(
    "bash",
    [script, platforms, out, VERSION, ...expected],
    { encoding: "utf8" },
  );
  return { ...result, out };
}

test("publishes both Mac installers under one checksum file", () => {
  const { status, stdout, stderr, out } = run((platforms) =>
    artifact(platforms, "colmenis-dev-macos", {
      [installer["macos-aarch64"]]: "arm",
      [installer["macos-x64"]]: "intel",
    }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(stdout, "");
  assert.deepEqual(readdirSync(out).sort(), [
    "Colmenis-dev_0.1.1_macos-aarch64.app.zip",
    "Colmenis-dev_0.1.1_macos-x64.app.zip",
    "SHA256SUMS",
  ]);
  const sums = readFileSync(join(out, "SHA256SUMS"), "utf8").trim().split("\n");
  assert.equal(sums.length, 2);
  const check = spawnSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], {
    cwd: out,
    encoding: "utf8",
  });
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("publishes the platforms that finished and names the missing ones", () => {
  const { status, stdout, stderr, out } = run((platforms) =>
    artifact(platforms, "colmenis-dev-macos", {
      [installer["macos-aarch64"]]: "arm",
    }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(stdout, "macos-x64\n");
  assert.ok(existsSync(join(out, installer["macos-aarch64"])));
  assert.equal(
    readFileSync(join(out, "SHA256SUMS"), "utf8").trim().split("\n").length,
    1,
  );
});

test("lists Windows as missing when it was requested and did not build", () => {
  const { status, stdout, stderr } = run(
    (platforms) =>
      artifact(platforms, "colmenis-dev-macos", {
        [installer["macos-aarch64"]]: "arm",
        [installer["macos-x64"]]: "intel",
      }),
    [...EXPECTED, "windows-x64"],
  );
  assert.equal(status, 0, stderr);
  assert.equal(stdout, "windows-x64\n");
});

test("fails when no platform built", () => {
  const { status, stderr } = run(() => {});
  assert.notEqual(status, 0);
  assert.match(stderr, /No platform built/);
});

test("fails when a downloaded installer does not match its checksum", () => {
  const { status } = run((platforms) => {
    const dir = artifact(platforms, "colmenis-dev-macos", {
      [installer["macos-aarch64"]]: "arm",
    });
    writeFileSync(join(dir, installer["macos-aarch64"]), "tampered");
  });
  assert.notEqual(status, 0);
});

test("refuses updater feeds and signatures", () => {
  for (const extra of ["latest.json", `${installer["macos-aarch64"]}.sig`]) {
    const { status, stderr } = run((platforms) =>
      artifact(platforms, "colmenis-dev-macos", {
        [installer["macos-aarch64"]]: "arm",
        [extra]: "updater",
      }),
    );
    assert.notEqual(status, 0, extra);
    assert.match(stderr, /latest\.json or \.sig/);
  }
});
