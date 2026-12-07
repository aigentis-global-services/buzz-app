import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// The Colmenis dev desktop build: a manual, unpublished build whose automatic
// key backup targets the dev BuilderLab (REQ-002 AC3).
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const workflow = (name) => parse(read(join(".github/workflows", name)));
const dev = workflow("desktop-dev-build.yml");
const job = dev.jobs.build;
const env = { ...dev.env, ...job.env };
const scripts = job.steps.map((step) => step.run ?? "").join("\n");

// The dev profile's sign-in descriptor, as build.rs reads it.
function descriptor() {
  const line = read("config/colmenis/dev.conf")
    .split("\n")
    .find((entry) => entry.startsWith("BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG="));
  return JSON.parse(line.slice(line.indexOf("=") + 1).replace(/^'|'$/g, ""));
}

test("runs only on manual dispatch in the fork", () => {
  assert.deepEqual(Object.keys(dev.on), ["workflow_dispatch"]);
  assert.match(
    job.if,
    /github\.repository == 'aigentis-global-services\/buzz-app'/,
  );
});

test("never writes to the repository or publishes a release", () => {
  assert.deepEqual(dev.permissions, { contents: "read" });
  assert.equal(job.permissions, undefined);
  assert.doesNotMatch(scripts, /gh release|tauri signer/);
  for (const step of job.steps) {
    assert.doesNotMatch(step.uses ?? "", /release|codesign-action/);
  }
  const upload = job.steps.find((step) =>
    (step.uses ?? "").startsWith("actions/upload-artifact@"),
  );
  assert.ok(upload, "the build is kept as a workflow artifact");
  assert.equal(upload.with["if-no-files-found"], "error");
});

test("backs keys up to the dev BuilderLab the build signs in to", () => {
  assert.equal(env.BUZZ_NSEC_BACKUP_NAMESPACE, "buzz");
  assert.equal(env.BUZZ_NSEC_BACKUP_CONSENT, "managed");
  // Runtime `service_allowed_for`: same origin and API base path as sign-in.
  const { identityOrigin, apiBasePath } = descriptor();
  const service = new URL(env.BUZZ_NSEC_BACKUP_SERVICE_URL);
  assert.equal(service.origin, identityOrigin);
  assert.equal(`${service.pathname.replace(/\/$/, "")}/`, apiBasePath);
  assert.equal(service.origin, "https://builderlab.dev.colmenis.ai");
});

test("builds from the dev profile without the updater", () => {
  assert.match(scripts, /cp config\/colmenis\/dev\.conf \.env\.local/);
  assert.equal(env.BUZZ_UPDATER_PUBLIC_KEY, undefined);
  assert.equal(env.BUZZ_UPDATER_ENDPOINT, undefined);
  assert.match(scripts, /pnpm tauri build --ci --no-sign/);
});

test("keeps production builds on explicit consent", () => {
  const release = workflow("desktop-build.yml");
  const all = JSON.stringify(release);
  assert.doesNotMatch(all, /BUZZ_NSEC_BACKUP_CONSENT/);
  for (const profile of ["prod.conf", "local.conf", "dev.conf"]) {
    assert.doesNotMatch(
      read(join("config/colmenis", profile)),
      /BUZZ_NSEC_BACKUP_CONSENT=/,
    );
  }
});

test("derives the bundle path from tauri.conf.json, not a product name", () => {
  assert.doesNotMatch(scripts, /Buzz\.app|Colmenis\.app|MacOS\/Buzz\b/);
  assert.match(scripts, /productName/);
});

test("publishes the artifact hash in the run summary", () => {
  assert.match(scripts, /SHA256SUMS[^\n]*>> "\$GITHUB_STEP_SUMMARY"/);
});
