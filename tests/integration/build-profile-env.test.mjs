import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// scripts/build-profile-env.sh turns a Colmenis build profile into
// KEY=value lines for $GITHUB_ENV: the native build reads the sign-in
// descriptor only from the process environment, never from .env.local.
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/build-profile-env.sh");

function run(profile) {
  const file = join(mkdtempSync(join(tmpdir(), "profile-")), "p.conf");
  writeFileSync(file, profile);
  return spawnSync("bash", [script, file], { encoding: "utf8" });
}

test("exports every value of the dev profile, unquoted", () => {
  const { status, stdout, stderr } = spawnSync(
    "bash",
    [script, join(root, "config/colmenis/dev.conf")],
    { encoding: "utf8" },
  );
  assert.equal(status, 0, stderr);
  const lines = stdout.trim().split("\n");
  const values = Object.fromEntries(
    lines.map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
  );
  assert.deepEqual(Object.keys(values).sort(), [
    "BUZZ_BUILDERLAB_APPS_DOMAIN",
    "BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG",
    "BUZZ_COMMUNITY_HOST_SUFFIX",
  ]);
  const descriptor = JSON.parse(values.BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG);
  assert.equal(descriptor.id, "colmenis-dev");
  assert.ok(descriptor.communityHosts.includes("relay.dev.colmenis.ai"));
  assert.equal(values.BUZZ_COMMUNITY_HOST_SUFFIX, "relay.dev.colmenis.ai");
});

test("reads CRLF profiles and double quotes", () => {
  const { status, stdout, stderr } = run(
    '# comment\r\n\r\nBUZZ_A="x y"\r\nexport BUZZ_B=\'{"a":1}\'\r\n',
  );
  assert.equal(status, 0, stderr);
  assert.equal(stdout, 'BUZZ_A=x y\nBUZZ_B={"a":1}\n');
});

test("refuses keys a profile must not set", () => {
  for (const line of [
    "PATH=/tmp",
    "GITHUB_TOKEN=x",
    "BUZZ_UPDATER_ENDPOINT=https://x",
    "BUZZ_UPDATER_PUBLIC_KEY=x",
    "BUZZ_KEYCHAIN_PREFIX=com.colmenis.buzz.desktop.x",
    "BUZZ_NSEC_BACKUP_CONSENT=managed",
    "not a line",
  ]) {
    const { status } = run(`${line}\n`);
    assert.notEqual(status, 0, line);
  }
});
