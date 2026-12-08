import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const root = new URL("../../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), "buzz-packaging-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("candidate version embeds the updater only when both values are set, never changes product identity", (t) => {
  for (const [updater, plugins] of [
    [{ BUZZ_UPDATER_PUBLIC_KEY: "", BUZZ_UPDATER_ENDPOINT: "" }, undefined],
    [{ BUZZ_UPDATER_PUBLIC_KEY: "key", BUZZ_UPDATER_ENDPOINT: "" }, undefined],
    [
      { BUZZ_UPDATER_PUBLIC_KEY: "key", BUZZ_UPDATER_ENDPOINT: "https://feed" },
      { updater: { pubkey: "key", endpoints: ["https://feed"] } },
    ],
  ]) {
    const directory = temporary(t);
    const output = join(directory, "env");
    const result = spawnSync(
      process.execPath,
      ["scripts/candidate-version.mjs"],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          ...updater,
          RUNNER_TEMP: directory,
          GITHUB_ENV: output,
          GITHUB_OUTPUT: join(directory, "outputs"),
          PREVIEW_VERSION: "1.0.2-preview.42",
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(join(directory, "candidate.json"))),
      {
        version: "1.0.2-preview.42",
        bundle: { createUpdaterArtifacts: false },
        ...(plugins && { plugins }),
      },
    );
    assert.equal(readFileSync(output, "utf8"), "VERSION=1.0.2-preview.42\n");
  }
});

// These job guards use the common Actions/JavaScript boolean-expression subset.
const format = (template, ...values) =>
  template.replace(/\{(\d+)\}/g, (_, index) => values[index]);
function selected(
  job,
  inputs = {},
  ref = "refs/heads/main",
  repository = "block/buzz-app",
  needs = { source: { result: "success" } },
) {
  return new Function(
    "github",
    "inputs",
    "format",
    "needs",
    "cancelled",
    `return (${job.if.replace(/^\s*\$\{\{(.*)\}\}\s*$/s, "$1")})`,
  )({ ref, repository }, inputs, format, needs, () => false);
}

test("previews build main daily and after each stable release, with one version per run", () => {
  const caller = parse(read(".github/workflows/release.yml"));
  // Daily, with Sunday's run on its own cron so only it refreshes caches.
  const [daily, sunday] = caller.on.schedule.map(({ cron }) => cron);
  assert.equal(caller.on.schedule.length, 2);
  assert.match(daily, /^[1-9]\d? \d+ \* \* 1-6$/);
  assert.equal(sunday, daily.replace(/1-6$/, "0"));
  assert.deepEqual(caller.on.workflow_run, {
    workflows: ["Desktop stable release"],
    types: ["completed"],
  });
  assert.equal(
    parse(read(".github/workflows/desktop-stable.yml")).name,
    "Desktop stable release",
  );
  const { source, desktop } = caller.jobs;
  assert.match(source.if, /workflow_run\.conclusion == 'success'/);
  assert.match(
    source.if,
    /!contains\(github\.event\.workflow_run\.head_branch, '-'\)/,
  );
  // Runs the source job skips must stay out of the shared preview queue.
  const eligible = (expr) =>
    expr
      .replace(/\s+/g, " ")
      .match(/\(github\.event_name != 'workflow_run' \|\| .*?'-'\)\)\)/)?.[0];
  assert.ok(eligible(source.if));
  assert.equal(eligible(caller.concurrency.group), eligible(source.if));
  assert.match(
    caller.concurrency.group.replace(/\s+/g, " "),
    /\$\{\{ !\(github\.event_name.*\) && format\('skipped-\{0\}', github\.run_id\) \|\| \(inputs\.candidates && github\.ref \|\| 'macos-prerelease'\) \}\}$/,
  );
  // The release only gates the run: main's head is built, with its own scripts.
  const [checkout, derive] = source.steps;
  assert.equal(checkout.with.ref, undefined);
  assert.equal(checkout.with["fetch-depth"], 0);
  assert.equal(derive.run, "node scripts/preview-version.mjs HEAD");
  // Sunday's purge runs before both rebuilds, which still run if it fails.
  const { purge_caches, refresh_ci } = caller.jobs;
  assert.ok(purge_caches.if.includes(`github.event.schedule == '${sunday}'`));
  assert.deepEqual(desktop.needs, ["source", "purge_caches"]);
  for (const result of ["success", "failure", "skipped"])
    assert.equal(
      selected(desktop, {}, undefined, undefined, {
        source: { result: "success" },
        purge_caches: { result },
      }),
      true,
    );
  assert.equal(refresh_ci.needs, "purge_caches");
  assert.equal(refresh_ci.uses, "./.github/workflows/ci.yml");
  assert.ok("workflow_call" in parse(read(".github/workflows/ci.yml")).on);
  assert.equal(
    desktop.with.preview_version,
    `\${{ needs.source.outputs.version }}`,
  );
  assert.equal(desktop.with.source_sha, undefined);
  const build = parse(read(".github/workflows/desktop-build.yml"));
  assert.equal(build.env.PREVIEW_VERSION, `\${{ inputs.preview_version }}`);
});

const colmenis = "aigentis-global-services/buzz-app";

test("all-platform releases preserve candidate isolation and read-only installer jobs", () => {
  // Upstream's preview caller stays in the fork but never runs here.
  const upstream = parse(read(".github/workflows/release.yml"));
  for (const name of ["source", "desktop", "promote_preview"]) {
    const job = upstream.jobs[name];
    assert.match(job.if, /github\.repository == 'block\/buzz-app'/, name);
    assert.equal(
      selected(job, {}, "refs/heads/main", colmenis, {
        source: { result: "success" },
        desktop: { result: "success" },
      }),
      false,
      name,
    );
  }

  // Candidates: every platform from a labelled pull request or a dispatch,
  // without the updater, never published.
  const caller = parse(read(".github/workflows/desktop-candidates.yml"));
  assert.deepEqual(caller.on, {
    pull_request: { types: ["labeled", "synchronize"] },
    workflow_dispatch: null,
  });
  assert.equal(caller.permissions.contents, "read");
  const { source, desktop } = caller.jobs;
  assert.match(source.if, new RegExp(`github\\.repository == '${colmenis}'`));
  assert.match(
    source.if,
    /github\.event_name == 'workflow_dispatch' \|\| contains\(github\.event\.pull_request\.labels\.\*\.name, 'desktop-candidates'\)/,
  );
  assert.equal(desktop.uses, "./.github/workflows/desktop-build.yml");
  assert.equal(desktop.with.candidates, true);
  assert.equal(desktop.with.release_version, undefined);
  assert.equal(
    desktop.with.preview_version,
    `\${{ needs.source.outputs.version }}`,
  );
  // Releases: the same workflow from the colmenis-v tag, never as candidates.
  const stable = parse(read(".github/workflows/desktop-stable.yml")).jobs
    .desktop;
  assert.equal(stable.uses, "./.github/workflows/desktop-build.yml");
  assert.equal(stable.with.candidates, undefined);

  const workflow = parse(read(".github/workflows/desktop-build.yml"));
  assert.equal(workflow.permissions.contents, "read");
  const { jobs } = workflow;
  const ours = (job, inputs = {}, ref = "refs/heads/main") =>
    selected(job, inputs, ref, colmenis);
  // Every platform builds for candidates (any ref) and releases (their tag),
  // and nothing runs outside the Colmenis repository.
  for (const job of [jobs.build, jobs.windows, jobs.linux]) {
    assert.equal(ours(job, { candidates: true }, "refs/heads/feature"), true);
    assert.equal(
      ours(job, { release_version: "1.0.0" }, "refs/tags/colmenis-v1.0.0"),
      true,
    );
    assert.equal(selected(job, {}, "refs/heads/main", "block/buzz-app"), false);
    assert.equal(selected(job, {}, "refs/heads/main", "fork/buzz-app"), false);
  }
  // The only job holding the updater key signs only the release's own tag.
  const signer = jobs.updater_signatures;
  for (const release_version of ["1.0.0", "1.0.0-beta.1"])
    assert.equal(
      ours(
        signer,
        { release_version },
        `refs/tags/colmenis-v${release_version}`,
      ),
      true,
    );
  for (const [inputs, ref, repository = colmenis] of [
    [{ candidates: true }, "refs/heads/main"],
    [
      { candidates: true, release_version: "1.0.0" },
      "refs/tags/colmenis-v1.0.0",
    ],
    [{}, "refs/heads/feature"],
    [{}, "refs/tags/colmenis-v1.0.0"],
    [{ release_version: "1.0.0" }, "refs/heads/main"],
    [{ release_version: "1.0.0" }, "refs/tags/v1.0.0"],
    [{ release_version: "1.0.0" }, "refs/tags/colmenis-v1.0.1"],
    [
      { release_version: "1.0.0" },
      "refs/tags/colmenis-v1.0.0",
      "block/buzz-app",
    ],
  ])
    assert.equal(selected(signer, inputs, ref, repository), false);
  assert.deepEqual(signer.needs, ["build", "windows", "linux"]);
  assert.equal(signer.environment, "colmenis-desktop-release");
  // No other job can mint an OIDC token or read a secret.
  for (const [name, job] of Object.entries(jobs)) {
    assert.equal(
      job.permissions?.["id-token"] === "write",
      name === "updater_signatures",
      name,
    );
    assert.ok(!JSON.stringify(job).includes("secrets."), name);
  }
  // Candidate-only runs omit the updater; stable releases check the stable
  // feed and betas the preview feed on updates.colmenis.ai, with one key from
  // a repository variable, never a key embedded in the workflow.
  const vars = { COLMENIS_UPDATER_PUBLIC_KEY: "fixture-key" };
  const value = (name, inputs) =>
    new Function(
      "inputs",
      "vars",
      "contains",
      `return (${workflow.env[name].replace(/^\$\{\{(.*)\}\}$/s, "$1")})`,
    )(inputs, vars, (haystack, needle) => haystack.includes(needle));
  for (const name of ["BUZZ_UPDATER_PUBLIC_KEY", "BUZZ_UPDATER_ENDPOINT"])
    assert.equal(value(name, { candidates: true, release_version: "" }), "");
  for (const release_version of ["1.0.0", "1.0.0-beta.1"])
    assert.equal(
      value("BUZZ_UPDATER_PUBLIC_KEY", { candidates: false, release_version }),
      "fixture-key",
    );
  const feed = (name) =>
    `https://updates.colmenis.ai/desktop/${name}/latest.json`;
  assert.equal(
    value("BUZZ_UPDATER_ENDPOINT", {
      candidates: false,
      release_version: "1.0.0",
    }),
    feed("stable"),
  );
  assert.equal(
    value("BUZZ_UPDATER_ENDPOINT", {
      candidates: false,
      release_version: "1.0.0-beta.1",
    }),
    feed("preview"),
  );
  assert.equal(workflow.env.RELEASE_VERSION, `\${{ inputs.release_version }}`);

  // The signer downloads each platform's build artifact by its uploaded name;
  // publication downloads only the signer's verified bundle.
  const downloads = signer.steps.filter((step) =>
    step.uses?.startsWith("actions/download-artifact@"),
  );
  assert.deepEqual(
    downloads.map((step) => step.with.path),
    [
      "build-assets/macos-aarch64",
      "build-assets/macos-x64",
      "build-assets/windows",
      "build-assets/linux",
    ],
  );
  // One macOS runner builds Apple Silicon, then Intel, in order; no matrix, so
  // a run needs a single hosted macOS runner.
  assert.equal(jobs.build.strategy, undefined);
  assert.equal(jobs.build["runs-on"], "macos-latest");
  const build = jobs.build.steps.find(
    (step) => step.name === "Build, verify and stage each architecture",
  ).run;
  const legs = build.split("\n").filter((line) => /^build_leg /.test(line));
  assert.deepEqual(legs, [
    "build_leg aarch64-apple-darwin aarch64 arm64",
    "build_leg x86_64-apple-darwin x64 x86_64",
  ]);
  assert.match(build, /^set -euo pipefail$/m);
  const leg = build.slice(
    build.indexOf("build_leg() {"),
    build.indexOf(legs[0]),
  );
  assert.match(leg, /target-libdir --target "\$target"/);
  assert.match(leg, /pnpm tauri build .*--target "\$target"/);
  // Each leg checks the app and every bundled helper against its own architecture.
  assert.ok(
    leg.includes(
      'exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c \'Print :CFBundleExecutable\' "$app/Contents/Info.plist")"',
    ),
  );
  assert.ok(leg.includes("for tool in goose-acp buzz-agent-command buzz; do"));
  for (const binary of ["$exe", "$bin"])
    assert.ok(
      leg.includes(`test "$(lipo -archs "${binary}")" = "$lipo"`),
      binary,
    );
  assert.doesNotMatch(leg, /arm64|x86_64/);
  // Each leg stages its own directory under the asset names the signer expects.
  assert.ok(leg.includes('local out="release-assets/macos-$arch"'));
  for (const asset of [
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell text from the workflow, not evaluated.
    '"$out/Colmenis_${VERSION}_${arch}.dmg"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell text from the workflow, not evaluated.
    'archive="$PWD/$out/Colmenis_${VERSION}_${arch}.app.tar.gz"',
  ])
    assert.ok(leg.includes(asset), asset);
  const uploads = jobs.build.steps.filter((step) =>
    step.uses?.startsWith("actions/upload-artifact@"),
  );
  assert.deepEqual(
    uploads.map(({ with: w }) => [w.name, w.path, w["if-no-files-found"]]),
    [
      ["macos-aarch64", "release-assets/macos-aarch64/", "error"],
      ["macos-x64", "release-assets/macos-x64/", "error"],
    ],
  );
  assert.deepEqual(
    downloads.map((step) => step.with.name),
    [
      ...uploads.map((step) => step.with.name),
      ...[jobs.windows, jobs.linux].map((job) => job.steps.at(-1).with.name),
    ],
  );
  assert.deepEqual(
    jobs.publish.steps
      .filter((step) => step.uses?.startsWith("actions/download-artifact@"))
      .map((step) => step.with.name),
    [signer.steps.at(-1).with.name],
  );
  const publication = jobs.publish.steps.at(-1).run;
  assert.match(publication, /tag="colmenis-v\$VERSION"/);
  assert.match(publication, /gh release create "\$tag" release-assets\/\*/);
  assert.match(publication, /--verify-tag --prerelease --latest=false/);
  assert.match(publication, /--verify-tag --latest /);
  assert.doesNotMatch(publication, /--target/);

  // Publication needs every platform through the signer and, with no status
  // function in its condition, is skipped whenever one of them is.
  assert.deepEqual(jobs.publish.needs, ["build", "updater_signatures"]);
  assert.equal(jobs.publish.if, `\${{ !inputs.candidates }}`);
  assert.equal(selected(jobs.publish, { candidates: true }), false);
  for (const platform of ["windows", "linux"]) {
    const job = workflow.jobs[platform];
    assert.equal(job.permissions, undefined);
    assert.ok(
      job.steps.some((step) =>
        step.uses?.startsWith("actions/upload-artifact@"),
      ),
    );
  }
  assert.deepEqual(jobs.build.permissions, { contents: "read" });
});

test("Huddle release provisioning passes microphone entitlements to the actual signer and installs Opus", () => {
  const workflow = parse(read(".github/workflows/desktop-build.yml"));
  // Tauri is the macOS signer (ad hoc); it applies bundle.macOS.entitlements.
  const config = JSON.parse(read("src-tauri/tauri.conf.json"));
  const entitlements = `src-tauri/${config.bundle.macOS.entitlements}`;
  assert.equal(entitlements, "src-tauri/entitlements.plist");
  assert.match(
    read(entitlements),
    /<key>com.apple.security.device.audio-input<\/key>\s*<true\/>/,
  );
  const build = workflow.jobs.build.steps.find(
    (step) => step.name === "Build, verify and stage each architecture",
  ).run;
  assert.match(build, /pnpm tauri build /);
  assert.match(build, /"signingIdentity":"-"/);
  // The step only reads the entitlements Tauri signed; it never re-signs.
  assert.doesNotMatch(
    build,
    /codesign[^\n]*\s--(sign|force)\b|codesign -[fs]\b/,
  );
  assert.ok(
    workflow.jobs.build.steps.every(
      (step) => !step.uses?.startsWith("block/apple-codesign-action@"),
    ),
  );
  // The same step mounts each DMG and verifies the app it ships.
  assert.match(build, /hdiutil attach "\$dmg"/);
  assert.match(build, /codesign --verify --deep --strict/);
  assert.match(build, /Print :NSMicrophoneUsageDescription/);
  const dependencies = workflow.jobs.linux.steps.find(
    (step) => step.name === "Install build and packaging dependencies",
  ).run;
  assert.match(dependencies, /\blibopus-dev\b/);
});

test("desktop bundle is named Colmenis on every platform without changing its identity", () => {
  const config = (name) => JSON.parse(read(`src-tauri/${name}`));
  const base = config("tauri.conf.json");
  assert.equal(base.productName, "Colmenis");
  assert.equal(base.mainBinaryName, "Colmenis");
  // Data dir, Keychain and installs are keyed by the identifier: never rename it.
  assert.equal(base.identifier, "com.colmenis.buzz.desktop");
  assert.equal(config("tauri.windows.conf.json").productName, "Colmenis");
  const linux = config("tauri.linux.conf.json");
  assert.equal(linux.productName, "Colmenis");
  // The .desktop Exec= and StartupWMClass= come from the same binary name.
  assert.equal(linux.mainBinaryName, "colmenis");
  assert.equal(config("tauri.macos.conf.json").productName, undefined);
});
