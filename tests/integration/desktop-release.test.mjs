import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { jobs } = parse(
  readFileSync(join(root, ".github/workflows/desktop-build.yml"), "utf8"),
);
const version = "1.0.2";
const sha = "a".repeat(40);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// What each build job uploads; updater_signatures adds the five .sig files.
const assets = {
  "macos-aarch64": [
    `Colmenis_${version}_aarch64.dmg`,
    `Colmenis_${version}_aarch64.app.tar.gz`,
  ],
  "macos-x64": [
    `Colmenis_${version}_x64.dmg`,
    `Colmenis_${version}_x64.app.tar.gz`,
  ],
  windows: [`Colmenis_${version}_x64_unsigned.exe`],
  linux: [
    `Colmenis_${version}_amd64.deb`,
    `Colmenis_${version}_x86_64.AppImage`,
  ],
};
const signatures = [
  "aarch64.app.tar.gz",
  "x64.app.tar.gz",
  "x64_unsigned.exe",
  "amd64.deb",
  "x86_64.AppImage",
].map((suffix) => `Colmenis_${version}_${suffix}.sig`);
const stepNamed = (job, name) => {
  const step = job.steps.find((candidate) => candidate.name === name);
  assert.ok(step, name);
  return step;
};
const assembly = stepNamed(jobs.updater_signatures, "Assemble verified assets");
const signing = stepNamed(
  jobs.updater_signatures,
  "Sign updater artifacts with the Colmenis key",
);
const verification = stepNamed(jobs.publish, "Verify release assets");
// One macOS job builds, verifies and stages both architectures in one step.
const macosLegs = "Build, verify and stage each architecture";

test("Tauri signs the app with the microphone entitlements plist and the build verifies the ad-hoc signed app", () => {
  const config = JSON.parse(
    readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"),
  );
  // Tauri is the signer: it applies bundle.macOS.entitlements, and the ad-hoc
  // override changes only the identity, never the entitlements.
  const path = `src-tauri/${config.bundle.macOS.entitlements}`;
  assert.equal(path, "src-tauri/entitlements.plist");
  assert.match(
    readFileSync(join(root, path), "utf8"),
    /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\s*\/>/,
  );
  const build = stepNamed(jobs.build, macosLegs).run;
  const override = build.match(
    /echo '(\{.*\})' > "\$RUNNER_TEMP\/adhoc-signing\.json"/,
  );
  assert.ok(override, "ad-hoc signing override");
  assert.deepEqual(JSON.parse(override[1]), {
    bundle: { macOS: { signingIdentity: "-" } },
  });
  assert.match(build, /--config "\$RUNNER_TEMP\/adhoc-signing\.json"/);
  const verified = 'codesign --verify --deep --strict --verbose=2 "$app"';
  for (const check of [
    verified,
    '[[ "$(codesign --display --verbose=2 "$app" 2>&1)" == *Signature=adhoc* ]]',
    "Print :NSMicrophoneUsageDescription",
    'spctl --assess --type execute --verbose=4 "$app"',
  ])
    assert.ok(build.includes(check), check);
  // Each leg re-verifies the staged updater archive after checking the app.
  const restaged = 'codesign --verify --deep --strict "$staged_app/$app_name"';
  assert.ok(build.includes(restaged));
  assert.ok(build.indexOf(verified) < build.indexOf(restaged));
});

test("each leg accepts exactly the reviewed entitlements and detaches the DMG when a check fails", () => {
  const build = stepNamed(jobs.build, macosLegs).run;
  // The contract is exactly the keys in src-tauri/entitlements.plist, all true.
  const plist = readFileSync(
    join(root, "src-tauri/entitlements.plist"),
    "utf8",
  );
  const keys = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/g)].map(
    (match) => `${match[1]}=true`,
  );
  assert.equal([...plist.matchAll(/<key>/g)].length, keys.length);
  const expected = build.match(/^\s*expected_entitlements='([^']+)'$/m);
  assert.ok(expected, "expected_entitlements");
  assert.deepEqual(expected[1].split(" "), keys.sort());
  assert.deepEqual(keys, [
    "com.apple.security.cs.disable-library-validation=true",
    "com.apple.security.device.audio-input=true",
  ]);
  const read = 'codesign --display --entitlements - --xml "$app"';
  const compared = 'test "$entitlements" = "$expected_entitlements" ||';
  for (const check of [read, compared]) assert.ok(build.includes(check), check);
  assert.ok(build.indexOf(read) < build.indexOf("release-assets/macos-$arch"));
  // The trap detaches the mounted image on any failed check, then is cleared.
  const attach = build.indexOf('hdiutil attach "$dmg"');
  const trap = build.indexOf(
    'trap "hdiutil detach $(printf %q "$app_dir") >/dev/null 2>&1 || true" EXIT',
  );
  const detach = build.indexOf('hdiutil detach "$app_dir" >/dev/null');
  const cleared = build.indexOf("trap - EXIT");
  assert.ok(attach >= 0 && attach < trap, "trap set right after attach");
  assert.ok(trap < build.indexOf(read), "trap covers the checks");
  assert.ok(detach >= 0 && detach < cleared, "trap cleared after detach");
});

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "desktop-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("every platform takes its version from one generator: candidates from the run's one derivation, releases from the tag", (t) => {
  // macOS, Windows and Linux all run the same script, so they cannot disagree.
  for (const job of [jobs.build, jobs.windows, jobs.linux])
    assert.ok(
      job.steps.some(
        (step) => step.run === "node scripts/candidate-version.mjs",
      ),
    );
  assert.match(
    stepNamed(jobs.build, macosLegs).run,
    /--config "\$RUNNER_TEMP\/candidate\.json"/,
  );
  const candidate = "1.0.2-preview.42";
  const generate = (release, preview = candidate) => {
    const dir = temp(t);
    const env = {
      ...process.env,
      RUNNER_TEMP: dir,
      GITHUB_ENV: join(dir, "env"),
      GITHUB_OUTPUT: join(dir, "outputs"),
      BUZZ_UPDATER_PUBLIC_KEY: "fixture-key",
      BUZZ_UPDATER_ENDPOINT: "https://example.com/feed",
      RELEASE_VERSION: release,
      PREVIEW_VERSION: preview,
    };
    const result = spawnSync(
      process.execPath,
      ["scripts/candidate-version.mjs"],
      { cwd: root, env, encoding: "utf8" },
    );
    if (result.status !== 0) return undefined;
    const config = JSON.parse(
      readFileSync(join(dir, "candidate.json"), "utf8"),
    );
    assert.equal(config.bundle.createUpdaterArtifacts, false);
    assert.deepEqual(config.plugins.updater, {
      pubkey: "fixture-key",
      endpoints: ["https://example.com/feed"],
    });
    assert.equal(
      readFileSync(env.GITHUB_ENV, "utf8"),
      `VERSION=${config.version}\n`,
    );
    assert.equal(
      readFileSync(env.GITHUB_OUTPUT, "utf8"),
      `version=${config.version}\n`,
    );
    return config.version;
  };
  // desktop-candidates.yml passes X.Y.Z-preview.N as preview_version.
  assert.equal(generate(""), candidate);
  // Candidates never fall back to tauri.conf.json.
  for (const invalid of [
    "",
    "1.0.2",
    "1.0.2-preview.0",
    "1.0.2-preview.4.1",
    "1.0.2-beta.1",
  ])
    assert.equal(generate("", invalid), undefined, invalid);
  // desktop-stable.yml passes the colmenis-v tag's X.Y.Z or X.Y.Z-beta.N.
  assert.equal(generate("1.0.0"), "1.0.0");
  assert.equal(generate("1.2.3-beta.4"), "1.2.3-beta.4");
  for (const invalid of [
    "1.0",
    "01.0.0",
    "1.0.0-beta.0",
    "1.0.0-rc.1",
    "1.0.0-preview.1",
    "v1.0.0",
    "colmenis-v1.0.0",
  ])
    assert.equal(generate(invalid), undefined, invalid);
});

// Lays out the four build artifacts as updater_signatures downloads them, then
// runs the real steps: assemble, sign (fake aws and tauri), and the publish
// job's verification of the signed bundle.
function fixture(t) {
  const dir = temp(t);
  for (const [platform, files] of Object.entries(assets)) {
    const path = join(dir, "build-assets", platform);
    mkdirSync(path, { recursive: true });
    for (const file of files) writeFileSync(join(path, file), file);
    writeFileSync(join(path, "SOURCE_COMMIT"), `${sha}\n`);
    writeFileSync(
      join(path, "SHA256SUMS"),
      files.map((file) => `${hash(file)}  ./${file}\n`).join(""),
    );
  }
  mkdirSync(join(dir, "bin"));
  writeFileSync(
    join(dir, "bin", "aws"),
    `#!/bin/bash
[ "$1 $2 $3" = "secretsmanager get-secret-value --secret-id" ] || exit 64
echo "secret-value-of-$4"
`,
    { mode: 0o755 },
  );
  // Signs only with both key values, and can be told to skip one artifact.
  writeFileSync(
    join(dir, "bin", "tauri"),
    `#!/bin/bash
[ "$1 $2" = "signer sign" ] || exit 64
[ "$TAURI_SIGNING_PRIVATE_KEY" = secret-value-of-key-id ] || exit 65
[ "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" = secret-value-of-password-id ] || exit 66
[[ "$3" == *"$SKIP_SIGNATURE" && -n "$SKIP_SIGNATURE" ]] && exit 0
echo "signature of $(basename "$3")" > "$3.sig"
`,
    { mode: 0o755 },
  );
  const step = (run, env) =>
    spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", run], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        VERSION: version,
        GITHUB_SHA: sha,
        ...env,
      },
      encoding: "utf8",
    });
  return {
    dir,
    run: ({ skipSignature = "" } = {}) => {
      const steps = [
        [assembly.run, {}],
        [
          signing.run,
          {
            KEY_SECRET_ID: "key-id",
            PASSWORD_SECRET_ID: "password-id",
            SKIP_SIGNATURE: skipSignature,
          },
        ],
        [verification.run, { SOURCE_SHA: sha }],
      ];
      let output = "";
      for (const [run, env] of steps) {
        const result = step(run, env);
        output += result.stdout + result.stderr;
        if (result.status !== 0) return { status: result.status, output };
      }
      return { status: 0, output };
    },
  };
}

test("actual assembly and signing collect all twelve assets and emit one complete checksum file the publisher verifies", (t) => {
  const { dir, run } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.output);
  const output = join(dir, "release-assets");
  const files = [...Object.values(assets).flat(), ...signatures];
  assert.equal(files.length, 12);
  assert.deepEqual(
    readdirSync(output).sort(),
    [...files, "SHA256SUMS", "SOURCE_COMMIT"].sort(),
  );
  for (const file of Object.values(assets).flat())
    assert.equal(readFileSync(join(output, file), "utf8"), file);
  for (const file of signatures)
    assert.equal(
      readFileSync(join(output, file), "utf8"),
      `signature of ${file.replace(/\.sig$/, "")}\n`,
    );
  assert.equal(readFileSync(join(output, "SOURCE_COMMIT"), "utf8"), `${sha}\n`);
  const checksums = readFileSync(join(output, "SHA256SUMS"), "utf8")
    .trim()
    .split("\n");
  assert.deepEqual(
    checksums.sort(),
    files
      .map((file) => `${hash(readFileSync(join(output, file)))}  ./${file}`)
      .sort(),
  );
  // The key never reaches the uploaded bundle.
  for (const file of readdirSync(output))
    assert.doesNotMatch(
      readFileSync(join(output, file), "utf8"),
      /secret-value-of/,
    );
  // Publication downloads exactly this signed bundle.
  const downloads = jobs.publish.steps.filter((step) =>
    step.uses?.startsWith("actions/download-artifact@"),
  );
  assert.deepEqual(
    downloads.map((step) => step.with),
    [
      {
        name: jobs.updater_signatures.steps.at(-1).with.name,
        path: "release-assets",
      },
    ],
  );
});

for (const [failure, message] of [
  ["corrupt", /FAILED/],
  [
    "mixed version",
    /::error::Missing release-assets\/Colmenis_1\.0\.2_x64_unsigned\.exe/,
  ],
  ["another commit", /::error::windows was built from another commit/],
  ["missing platform", /build-assets\/windows/],
  ["missing Intel macOS", /build-assets\/macos-x64/],
  ["missing signature", /::error::Updater signing failed for x86_64\.AppImage/],
]) {
  test(`actual assembly refuses ${failure} before publication`, (t) => {
    const { dir, run } = fixture(t);
    const windows = join(dir, "build-assets/windows");
    const file = assets.windows[0];
    if (failure === "corrupt") writeFileSync(join(windows, file), "corrupted");
    if (failure === "mixed version") {
      const older = file.replace("1.0.2", "1.0.1");
      renameSync(join(windows, file), join(windows, older));
      writeFileSync(join(windows, "SHA256SUMS"), `${hash(file)}  ./${older}\n`);
    }
    if (failure === "another commit")
      writeFileSync(join(windows, "SOURCE_COMMIT"), `${"b".repeat(40)}\n`);
    if (failure === "missing platform") rmSync(windows, { recursive: true });
    if (failure === "missing Intel macOS")
      rmSync(join(dir, "build-assets/macos-x64"), { recursive: true });
    const result = run({
      skipSignature: failure === "missing signature" ? "x86_64.AppImage" : "",
    });
    assert.notEqual(result.status, 0, failure);
    assert.match(result.output, message);
    // Nothing reached the bundle the publish job downloads.
    let bundle = [];
    try {
      bundle = readdirSync(join(dir, "release-assets"));
    } catch {}
    assert.ok(!bundle.includes("SHA256SUMS"), failure);
  });
}

test("actual publication retries a failed create, deleting only a draft it left", (t) => {
  if (process.platform === "win32") return t.skip("POSIX shell fixture");
  const publication = stepNamed(jobs.publish, "Publish desktop release").run;
  const tag = `colmenis-v${version}`;
  // Fake gh fails `release create` until its SUCCEED_ON-th call and reports
  // LEFT ("true" for a draft, "false" for a published release, empty for
  // none) as the release's isDraft; the fakes log every call so the test sees
  // what ran between tries.
  const publish = (
    succeedOn,
    left = "",
    deleteStatus = 0,
    release = version,
  ) => {
    const dir = temp(t);
    mkdirSync(join(dir, "bin"));
    symlinkSync("/usr/bin/grep", join(dir, "bin", "grep"));
    mkdirSync(join(dir, "release-assets"));
    writeFileSync(join(dir, "release-assets", "SHA256SUMS"), "");
    writeFileSync(
      join(dir, "bin", "gh"),
      `#!/bin/bash
case "$1 $2" in
  "release create")
    echo "create $3" >> "$DIR/calls"
    printf '%s\n' "\${@:3}" > "$DIR/args"
    n=$(grep -c ^create "$DIR/calls")
    [ "$n" -ge "$SUCCEED_ON" ] ;;
  "release view")
    echo "view \${*:3}" >> "$DIR/calls"
    [ -n "$LEFT" ] || { echo "release not found" >&2; exit 1; }
    echo "$LEFT" ;;
  "release delete")
    echo "delete \${*:3}" >> "$DIR/calls"
    exit "$DELETE_STATUS" ;;
  *) exit 64 ;;
esac
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(dir, "bin", "sleep"),
      '#!/bin/sh\necho "sleep $1" >> "$DIR/calls"\n',
      { mode: 0o755 },
    );
    const result = spawnSync(
      "/bin/bash",
      ["--noprofile", "--norc", "-p", "-eo", "pipefail", "-c", publication],
      {
        cwd: dir,
        env: {
          PATH: join(dir, "bin"),
          DIR: dir,
          SUCCEED_ON: String(succeedOn),
          LEFT: left,
          DELETE_STATUS: String(deleteStatus),
          VERSION: release,
          SOURCE_SHA: sha,
          GITHUB_RUN_ID: "42",
        },
        encoding: "utf8",
        timeout: 10_000,
      },
    );
    assert.equal(
      result.status,
      succeedOn <= 3 && left !== "false" ? 0 : 1,
      result.stderr,
    );
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
    const args = readFileSync(join(dir, "args"), "utf8").trim().split("\n");
    publish.args = args;
    return { status: result.status, calls };
  };
  const create = `create ${tag}`;
  const view = `view ${tag} --json isDraft --jq .isDraft`;

  assert.deepEqual(publish(1), { status: 0, calls: [create] });
  // A failed try may leave nothing to delete; that must not stop the retry.
  assert.deepEqual(publish(3), {
    status: 0,
    calls: [create, view, "sleep 15", create, view, "sleep 30", create],
  });
  // A draft is deleted before the next try, which runs even if that fails.
  assert.deepEqual(publish(2, "true", 1), {
    status: 0,
    calls: [create, view, `delete ${tag} --yes`, "sleep 15", create],
  });
  assert.deepEqual(publish(4), {
    status: 1,
    calls: [create, view, "sleep 15", create, view, "sleep 30", create],
  });
  // A published release, as a publish-only re-run finds, stays in place.
  assert.deepEqual(publish(4, "false"), { status: 1, calls: [create, view] });

  // Candidates are never published, so every publication is a colmenis-v tag.
  assert.equal(jobs.publish.if, `\${{ !inputs.candidates }}`);
  const option = (name) => publish.args[publish.args.indexOf(name) + 1];
  // Stable releases are Latest; betas are prereleases. Both publish on their
  // existing protected colmenis-v tag and never create or move one.
  for (const [release, prerelease, title] of [
    ["1.0.0", false, "Colmenis 1.0.0"],
    ["1.0.0-beta.1", true, "Colmenis 1.0.0-beta.1 (beta)"],
  ]) {
    assert.deepEqual(publish(1, "", 0, release), {
      status: 0,
      calls: [`create colmenis-v${release}`],
    });
    assert.ok(publish.args.includes("--verify-tag"), release);
    assert.ok(!publish.args.includes("--target"), release);
    assert.equal(publish.args.includes("--prerelease"), prerelease, release);
    assert.ok(
      publish.args.includes(prerelease ? "--latest=false" : "--latest"),
      release,
    );
    assert.equal(option("--title"), title);
    assert.ok(publish.args.includes("release-assets/SHA256SUMS"), release);
    assert.match(option("--notes"), /ad-hoc signed, not notarized/);
    assert.match(
      option("--notes"),
      new RegExp(
        `promoted to the ${prerelease ? "preview" : "stable"} feed on updates\\.colmenis\\.ai`,
      ),
    );
  }
});

test("preview version is one patch above the highest stable tag reachable from the commit", (t) => {
  const dir = temp(t);
  const git = (...args) =>
    spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const commit = () =>
    git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.com",
      "commit",
      "--allow-empty",
      "-qm",
      "fixture",
    );
  const derive = (ref = "HEAD") => {
    const output = join(dir, `output-${Math.random()}`);
    const result = spawnSync(
      process.execPath,
      [join(root, "scripts/preview-version.mjs"), ref],
      {
        cwd: dir,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
        },
        encoding: "utf8",
      },
    );
    if (result.status !== 0) return { error: result.stderr };
    const version = result.stdout.trim();
    assert.equal(readFileSync(output, "utf8"), `version=${version}\n`);
    return version;
  };
  git("init", "-q");
  commit();
  assert.match(derive().error, /No stable vX\.Y\.Z tag is reachable/);
  // Betas, previews and malformed tags never count.
  for (const tag of ["v9.0.0-beta.1", "v9.0.0-preview.1", "v09.0.0", "9.0.0"])
    git("tag", tag);
  assert.match(derive().error, /No stable/);
  git("tag", "v1.0.1");
  assert.equal(derive(), "1.0.2-preview.1");
  // The counter follows published preview tags of the same base, on any
  // commit, compared numerically; old-format, beta and malformed tags are ignored.
  git("tag", "v1.0.2-preview.1");
  assert.equal(derive(), "1.0.2-preview.2");
  for (const tag of [
    "v1.0.2-preview.9",
    "v1.0.2-preview.10",
    "v1.0.2-preview.300.1",
    "v1.0.2-preview.099",
    "v1.0.2-beta.50",
    "v1.0.20-preview.70",
    "v1.0.2-preview.80-x",
  ])
    git("tag", tag);
  assert.equal(derive(), "1.0.2-preview.11");
  // Unchanged until its tag is published, so a re-run reuses the number.
  assert.equal(derive(), "1.0.2-preview.11");
  // Numeric, not lexical, order picks the highest release.
  commit();
  git("tag", "v1.0.10");
  git("tag", "v1.0.9");
  // A new base starts over at 1.
  assert.equal(derive(), "1.0.11-preview.1");
  // A tag on a later commit is not in an earlier commit's history.
  commit();
  git("tag", "v1.1.0");
  git("tag", "v1.1.1-preview.4", "HEAD~2");
  assert.equal(derive(), "1.1.1-preview.5");
  assert.equal(derive("HEAD~1"), "1.0.11-preview.1");
});
