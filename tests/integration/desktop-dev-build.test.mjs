import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// The Colmenis dev desktop build: a manual build whose automatic key backup
// targets the dev BuilderLab (REQ-002 AC3), published as a public pilot
// pre-release for macOS, with Windows ready to switch on (REQ-005 AC1).
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const workflow = (name) => parse(read(join(".github/workflows", name)));
const dev = workflow("desktop-dev-build.yml");
const jobs = Object.values(dev.jobs);
const builds = { macos: dev.jobs.macos, windows: dev.jobs.windows };
const release = dev.jobs.release;
const runs = (job) => job.steps.map((step) => step.run ?? "").join("\n");
const scripts = jobs.map(runs).join("\n");
const inputs = dev.on.workflow_dispatch.inputs;

// The dev profile's sign-in descriptor, as build.rs reads it.
function descriptor() {
  const line = read("config/colmenis/dev.conf")
    .split("\n")
    .find((entry) => entry.startsWith("BUZZ_BUILD_FEDERATED_IDENTITY_CONFIG="));
  return JSON.parse(line.slice(line.indexOf("=") + 1).replace(/^'|'$/g, ""));
}

test("runs only on manual dispatch in the fork", () => {
  assert.deepEqual(Object.keys(dev.on), ["workflow_dispatch"]);
  for (const job of Object.values(builds)) {
    assert.match(
      job.if,
      /github\.repository == 'aigentis-global-services\/buzz-app'/,
    );
  }
});

test("builds macOS Apple Silicon and Intel, and Windows x64 on request", () => {
  // One runner builds both architectures one after the other: a run waits for
  // a single macOS runner instead of two (REQ-005 pilot, runner shortage).
  const macos = builds.macos;
  assert.equal(macos.strategy, undefined);
  assert.match(macos["runs-on"], /^macos-/);
  const script = runs(macos);
  assert.match(
    script,
    /for leg in aarch64-apple-darwin:aarch64:arm64 x86_64-apple-darwin:x64:x86_64/,
  );
  assert.match(script, /--target "\$target"/);
  // Each architecture's executable is checked with lipo before packaging.
  assert.match(script, /lipo -archs[^\n]*\)" = "\$lipo"/);
  // The Intel build needs the Intel standard library on the Apple Silicon runner.
  assert.match(
    script,
    /rustup toolchain install[^\n]*--target x86_64-apple-darwin/,
  );
  // Mac first: Windows is built only when the dispatch asks for it.
  assert.equal(inputs.windows.type, "boolean");
  assert.equal(inputs.windows.default, false);
  assert.match(builds.windows.if, /inputs\.windows/);
  assert.match(builds.windows["runs-on"], /^windows-/);
  assert.match(runs(builds.windows), /--bundles nsis/);
  // Windows checkouts may convert the profile to CRLF; the loaders expect LF.
  assert.match(runs(builds.windows), /sed -i 's\/\\r\$\/\/' \.env\.local/);
});

test("names installers after a validated pilot version", () => {
  assert.equal(inputs.version.required, true);
  for (const job of Object.values(builds)) {
    assert.match(runs(job), /Colmenis-dev_\$\{VERSION\}_/);
  }
  assert.match(scripts, /\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+/);
});

test("publishes a pilot pre-release that is never the latest release", () => {
  assert.deepEqual(dev.permissions, { contents: "read" });
  assert.deepEqual(release.permissions, { contents: "write" });
  for (const [name, job] of Object.entries(dev.jobs)) {
    if (name !== "release") assert.equal(job.permissions, undefined, name);
  }
  assert.deepEqual([...release.needs].sort(), ["macos", "windows"]);
  assert.match(release.if, /github\.ref == 'refs\/heads\/main'/);
  // Publishes whatever finished: a platform without a runner waits for the
  // next version instead of blocking the pilot (REQ-005, 0.1.0).
  assert.doesNotMatch(release.if, /needs\.\w+\.result == 'success'/);
  assert.match(release.if, /!cancelled\(\)/);
  const script = runs(release);
  assert.match(script, /gh release create "\$TAG"/);
  assert.match(script, /--prerelease/);
  assert.match(script, /--latest=false/);
  assert.match(script, /--target "\$GITHUB_SHA"/);
  assert.match(script, /TAG="colmenis-pilot-v\$\{VERSION\}"/);
  // The release body carries the hashes and the tester guide.
  assert.match(script, /docs\/pilot-install-guide\.es\.md/);
  assert.match(script, /SHA256SUMS/);
});

test("ships no updater artifacts", () => {
  const gather = read("scripts/pilot-release-assets.sh");
  assert.match(gather, /latest\.json/);
  assert.match(gather, /\*\.sig/);
  assert.doesNotMatch(scripts, /tauri signer|createUpdaterArtifacts/);
  for (const job of jobs) {
    for (const step of job.steps) {
      assert.doesNotMatch(step.uses ?? "", /codesign-action|aws-actions/);
    }
  }
});

test("collects every installer under one checksum file", () => {
  const script = runs(release);
  // scripts/pilot-release-assets.sh verifies, gathers and lists what is missing.
  assert.match(
    script,
    /scripts\/pilot-release-assets\.sh platforms pilot "\$VERSION" "\$\{expected\[@\]\}"/,
  );
  assert.match(script, /expected=\(macos-aarch64 macos-x64\)/);
  assert.match(script, /expected\+=\(windows-x64\)/);
  for (const job of Object.values(builds)) {
    const upload = job.steps.find((step) =>
      (step.uses ?? "").startsWith("actions/upload-artifact@"),
    );
    assert.ok(upload, "each build keeps its output as a workflow artifact");
    assert.equal(upload.with["if-no-files-found"], "error");
  }
});

test("backs keys up to the dev BuilderLab the build signs in to", () => {
  const env = dev.env;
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
  for (const job of Object.values(builds)) {
    const env = { ...dev.env, ...job.env };
    assert.equal(env.BUZZ_UPDATER_PUBLIC_KEY, undefined);
    assert.equal(env.BUZZ_UPDATER_ENDPOINT, undefined);
    const script = runs(job);
    assert.match(script, /cp config\/colmenis\/dev\.conf \.env\.local/);
    assert.match(script, /pnpm tauri build --ci --no-sign/);
    // build.rs compiles the updater only when both values are set; refuse a
    // repository or runner that injects either one.
    assert.match(
      script,
      /test -z "\$\{BUZZ_UPDATER_PUBLIC_KEY:-\}\$\{BUZZ_UPDATER_ENDPOINT:-\}"/,
    );
  }
  assert.match(
    read("src-tauri/build.rs"),
    /configured\("BUZZ_UPDATER_PUBLIC_KEY"\) && configured\("BUZZ_UPDATER_ENDPOINT"\)/,
  );
});

test("checks that each installer embeds the dev backup service", () => {
  for (const job of Object.values(builds)) {
    assert.match(runs(job), /BUZZ_NSEC_BACKUP_SERVICE_URL/);
  }
});

test("keeps production builds on explicit consent", () => {
  const production = workflow("desktop-build.yml");
  const all = JSON.stringify(production);
  assert.doesNotMatch(all, /BUZZ_NSEC_BACKUP_CONSENT/);
  for (const profile of ["prod.conf", "local.conf", "dev.conf"]) {
    assert.doesNotMatch(
      read(join("config/colmenis", profile)),
      /BUZZ_NSEC_BACKUP_CONSENT=/,
    );
  }
});

test("derives the bundle path from the pilot config, not a product name", () => {
  assert.doesNotMatch(
    scripts,
    /Buzz\.app|Colmenis\.app|Colmenis Pilot|MacOS\/Buzz\b|Buzz\.exe|Colmenis\.exe/,
  );
  assert.match(runs(builds.macos), /pilot\.tauri\.json[^\n]*productName/);
});

// REQ-005: the pilot installs beside the released app as another app, so it
// never shares its data folders, agent hosts or Keychain items.
const pilot = JSON.parse(read("config/colmenis/pilot.tauri.json"));
const production = JSON.parse(read("src-tauri/tauri.conf.json"));

test("builds the pilot under its own identifier and name", () => {
  assert.equal(pilot.identifier, "com.colmenis.buzz.desktop.pilot");
  assert.notEqual(pilot.identifier, production.identifier);
  assert.equal(pilot.productName, "Colmenis Pilot");
  // The version is the dispatch input, never a stale value in the file.
  assert.equal(pilot.version, undefined);
  for (const job of Object.values(builds)) {
    const script = runs(job);
    assert.match(
      script,
      /pnpm tauri build [^\n]*--config config\/colmenis\/pilot\.tauri\.json --config "\{\\"version\\":\\"\$\{VERSION\}\\"\}"/,
    );
  }
});

test("fails a Mac build whose bundle has the production identifier or another version", () => {
  const script = runs(builds.macos);
  assert.match(script, /PlistBuddy -c 'Print :CFBundleIdentifier'/);
  assert.match(script, /PlistBuddy -c 'Print :CFBundleShortVersionString'/);
  assert.match(script, /pilot\.tauri\.json[^\n]*identifier/);
  assert.match(script, /::error::The \$arch app has identifier/);
});

test("names every Keychain item under the pilot prefix and proves it in each binary", () => {
  assert.equal(dev.env.BUZZ_KEYCHAIN_PREFIX, pilot.identifier);
  for (const job of Object.values(builds)) {
    assert.equal(job.env?.BUZZ_KEYCHAIN_PREFIX, undefined);
    assert.match(
      runs(job),
      /scripts\/pilot-keychain-guard\.sh "\$BUZZ_KEYCHAIN_PREFIX" [^\n]*\| tee -a "\$GITHUB_STEP_SUMMARY"/,
    );
  }
  // The guard runs on the whole bundle: the app and every sidecar it ships.
  assert.match(
    runs(builds.macos),
    /pilot-keychain-guard\.sh [^\n]*"\$app"\/Contents\/MacOS\/\*/,
  );
  // The credential store reads the override at build time.
  assert.match(
    read("crates/credential-store/build.rs"),
    /rerun-if-env-changed=BUZZ_KEYCHAIN_PREFIX/,
  );
});

test("checks out the gathering script in the release job", () => {
  const checkout = release.steps.find((step) =>
    (step.uses ?? "").startsWith("actions/checkout@"),
  );
  const paths = checkout.with["sparse-checkout"].split("\n");
  assert.ok(paths.includes("scripts/pilot-release-assets.sh"));
  assert.ok(paths.includes("docs/pilot-install-guide.es.md"));
});

test("publishes the artifact hashes in the run summary", () => {
  assert.match(scripts, /SHA256SUMS[^\n]*>> "\$GITHUB_STEP_SUMMARY"/);
});

test("keeps the Mac architectures that built when the other fails", () => {
  const steps = builds.macos.steps;
  const build = steps.find((step) => /for leg in/.test(step.run ?? ""));
  // One architecture's failure is recorded, not fatal to the other.
  assert.match(build.run, /failed\+=\("\$arch"\)/);
  const upload = steps.find((step) =>
    (step.uses ?? "").startsWith("actions/upload-artifact@"),
  );
  assert.match(upload.if, /always\(\)/);
  // The job still shows red after uploading what it built.
  const last = steps.at(-1);
  assert.match(last.run, /exit 1/);
  assert.ok(steps.indexOf(upload) < steps.indexOf(last));
});

test("tells testers in the release which platforms are missing", () => {
  const script = runs(release);
  assert.match(script, /missing=\$\(scripts\/pilot-release-assets\.sh/);
  assert.match(script, /if \[\[ -n "\$missing" \]\]/);
});

// The native build reads the sign-in descriptor only from the process
// environment: copying the profile to .env.local alone built 0.1.0 against
// the production SSO.
test("exports the dev profile to the build environment and proves it in each binary", () => {
  for (const job of Object.values(builds)) {
    const script = runs(job);
    assert.match(
      script,
      /scripts\/build-profile-env\.sh config\/colmenis\/dev\.conf >> "\$GITHUB_ENV"/,
    );
    assert.match(script, /"id":"colmenis-dev"/);
    assert.match(script, /relay\.dev\.colmenis\.ai/);
  }
  assert.match(
    runs(builds.macos),
    /::error::The \$arch app does not embed the dev sign-in descriptor/,
  );
});

test("tells testers how to capture logs the pilot actually writes", () => {
  // The desktop app writes its log to stderr and keeps no file under
  // ~/Library/Logs, so the guide captures stderr from the bundled binary.
  const guide = read("docs/pilot-install-guide.es.md");
  assert.doesNotMatch(guide, /Library\/Logs/);
  assert.match(guide, /"\/Applications\/Colmenis Pilot\.app\/Contents\/MacOS\/Colmenis" 2>&1/);
});
