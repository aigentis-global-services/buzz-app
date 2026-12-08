import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = (name) =>
  parse(readFileSync(join(root, ".github/workflows", name), "utf8"));
const sha = "a".repeat(40);
const repository = "aigentis-global-services/buzz-app";

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "desktop-stable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// gh's --jq on a fixture response: the last argument is the filter.
const jq = (json) =>
  `jq -r "\${@: -1}" <<< ${JSON.stringify(JSON.stringify(json)).replace(/\$/g, "\\$")}`;

function fake(dir, name, script) {
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "bin", name), `#!/bin/bash\n${script}`, {
    mode: 0o755,
  });
}

// A fake gh answers from environment variables and logs every call.
const fakeGh = (dir, script) => fake(dir, "gh", script);

const lines = (path) => {
  try {
    return readFileSync(path, "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};

function run(dir, command, env) {
  const result = spawnSync("bash", ["-c", command], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      DIR: dir,
      GH_REPO: repository,
      ...env,
    },
    encoding: "utf8",
    timeout: 20_000,
  });
  return { ...result, calls: lines(join(dir, "calls")) };
}

test("stable and beta colmenis-v tags build from main history with the tag's version, never preview or upstream tags", (t) => {
  const { on, jobs } = workflow("desktop-stable.yml");
  // Upstream v* tags never start a Colmenis release.
  assert.deepEqual(on, { push: { tags: ["colmenis-v[0-9]*"] } });
  assert.equal(jobs.source.if, `github.repository == '${repository}'`);
  assert.equal(jobs.desktop.uses, "./.github/workflows/desktop-build.yml");
  assert.deepEqual(jobs.desktop.needs, "source");
  assert.equal(
    jobs.desktop.with.release_version,
    `\${{ needs.source.outputs.version }}`,
  );
  assert.equal(jobs.desktop.with.candidates, undefined);
  // The caller grants what the signing job declares (id-token for OIDC,
  // actions: read for its environment check) and what publish needs.
  assert.deepEqual(jobs.desktop.permissions, {
    actions: "read",
    contents: "write",
    "id-token": "write",
  });
  const check = jobs.source.steps[0].run;
  // An unrelated upstream v* ruleset, and the colmenis-v* one the setup script creates.
  const upstreamRuleset = {
    id: 6,
    target: "tag",
    enforcement: "active",
    current_user_can_bypass: "never",
    bypass_actors: [],
    conditions: {
      ref_name: { include: ["refs/tags/v*"], exclude: [] },
    },
    rules: ["deletion", "non_fast_forward", "creation", "update"].map(
      (type) => ({ type }),
    ),
  };
  const stableRuleset = {
    ...upstreamRuleset,
    id: 7,
    conditions: {
      ref_name: { include: ["refs/tags/colmenis-v*"], exclude: [] },
    },
  };
  const source = (
    tag,
    { tagged = sha, base = sha, ruleset = stableRuleset } = {},
  ) => {
    const dir = temp(t);
    fakeGh(
      dir,
      `args="$*"; echo "\${args//$'\\n'/ }" >> "$DIR/calls"
case "$2" in
  */rulesets) ${jq([upstreamRuleset, ruleset])} ;;
  */rulesets/6) ${jq(upstreamRuleset)} ;;
  */rulesets/7) ${jq(ruleset)} ;;
  */commits/refs/tags/*) echo "$TAGGED" ;;
  */git/ref/heads/main) echo "${"b".repeat(40)}" ;;
  */compare/*) echo "$BASE" ;;
  *) exit 64 ;;
esac
`,
    );
    const output = join(dir, "output");
    writeFileSync(output, "");
    const result = run(dir, `set -e\n${check}`, {
      TAG: tag,
      SOURCE_SHA: sha,
      TAGGED: tagged,
      BASE: base,
      GITHUB_OUTPUT: output,
    });
    return { ...result, output: readFileSync(output, "utf8") };
  };
  for (const [tag, version] of [
    ["colmenis-v1.0.0", "1.0.0"],
    ["colmenis-v1.2.3-beta.4", "1.2.3-beta.4"],
  ]) {
    const result = source(tag);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(result.output, `version=${version}\n`);
    assert.equal(result.calls.length, 6);
    assert.match(result.calls[0], /^api repos\/[^ ]+\/rulesets --jq /);
    assert.match(result.calls[1], /^api repos\/[^ ]+\/rulesets\/6 --jq /);
    assert.match(result.calls[2], /^api repos\/[^ ]+\/rulesets\/7 --jq /);
    assert.deepEqual(result.calls.slice(3), [
      `api repos/${repository}/commits/refs/tags/${tag} --jq .sha`,
      `api repos/${repository}/git/ref/heads/main --jq .object.sha`,
      `api repos/${repository}/compare/${sha}...${"b".repeat(40)} --jq .merge_base_commit.sha`,
    ]);
  }
  for (const tag of [
    "v1.0.0",
    "v1.2.3-beta.4",
    "colmenis-v1.0",
    "colmenis-v01.0.0",
    "colmenis-v1.0.0-beta.0",
    "colmenis-v1.0.0-rc.1",
    "colmenis-v1.0.0-preview.2",
    "colmenis-v1.0.0-beta.1-preview.1",
  ]) {
    const result = source(tag);
    assert.notEqual(result.status, 0, tag);
    assert.deepEqual(result.calls, [], tag);
    assert.equal(result.output, "", tag);
  }
  // Unprotected colmenis-v* tags never publish: anyone with write access can push one.
  const condition = (ref_name) => ({ ...stableRuleset.conditions, ref_name });
  const admin = {
    actor_id: 5,
    actor_type: "RepositoryRole",
    bypass_mode: "always",
  };
  for (const ruleset of [
    { ...stableRuleset, enforcement: "evaluate" },
    { ...stableRuleset, rules: stableRuleset.rules.slice(1) },
    {
      ...stableRuleset,
      conditions: condition({
        include: ["refs/tags/colmenis-v*"],
        exclude: ["refs/tags/colmenis-v1*"],
      }),
    },
    {
      ...stableRuleset,
      conditions: condition({
        include: ["refs/tags/colmenis-v1*"],
        exclude: [],
      }),
    },
    // Only the upstream v* tags are protected.
    { ...stableRuleset, conditions: upstreamRuleset.conditions },
    // The workflow token, or anyone but the admin role, could bypass it.
    { ...stableRuleset, current_user_can_bypass: "always" },
    {
      ...stableRuleset,
      bypass_actors: [
        admin,
        { actor_id: 1, actor_type: "Team", bypass_mode: "always" },
      ],
    },
  ])
    assert.match(
      source("colmenis-v1.0.0", { ruleset }).stdout,
      /No active tag ruleset restricts/,
    );
  // The repository admin role may bypass it: the lane is still protected.
  assert.equal(
    source("colmenis-v1.0.0", {
      ruleset: { ...stableRuleset, bypass_actors: [admin] },
    }).status,
    0,
  );
  // The tag must be this run's commit, and that commit must be on main.
  assert.match(
    source("colmenis-v1.0.0", { tagged: "c".repeat(40) }).stdout,
    /is at c+, not a+/,
  );
  assert.match(
    source("colmenis-v1.0.0", { base: "d".repeat(40) }).stdout,
    /is not in main history/,
  );
});

test("updater feed promotion is a manual, approved dispatch from main", (t) => {
  const { on, jobs, concurrency } = workflow("desktop-stable-feed.yml");
  assert.deepEqual(Object.keys(on), ["workflow_dispatch"]);
  assert.equal(on.workflow_dispatch.inputs.version.required, true);
  // One promotion at a time across both feeds; a queued one is never cancelled.
  assert.equal(concurrency.group, "desktop-updater-feed");
  assert.equal(concurrency["cancel-in-progress"], false);
  const { promote } = jobs;
  assert.equal(promote.if, `github.repository == '${repository}'`);
  assert.equal(promote.environment, "colmenis-desktop-feed");
  // The feed lives in S3: no release write, only the feed role through OIDC.
  assert.deepEqual(promote.permissions, {
    actions: "read",
    contents: "read",
    "id-token": "write",
  });
  const [requireMain, requireEnvironment, checkout, credentials, promotion] =
    promote.steps;
  assert.equal(promote.steps.length, 5);
  assert.match(checkout.uses, /^actions\/checkout@/);
  assert.match(credentials.uses, /^aws-actions\/configure-aws-credentials@/);
  assert.equal(
    credentials.with["role-to-assume"],
    `\${{ vars.COLMENIS_FEED_ROLE_ARN }}`,
  );
  for (const [ref, status] of [
    ["refs/heads/main", 0],
    ["refs/heads/feature", 1],
    ["refs/tags/colmenis-v1.0.0", 1],
  ]) {
    const dir = temp(t);
    assert.equal(
      run(dir, requireMain.run, { DISPATCH_REF: ref }).status,
      status,
      ref,
    );
  }
  // GitHub creates a missing environment unprotected; promotion fails closed.
  const reviewers = {
    type: "required_reviewers",
    prevent_self_review: true,
    reviewers: [{ type: "User", reviewer: { login: "example" } }],
  };
  const custom = { custom_branch_policies: true, protected_branches: false };
  const main = [{ name: "main", type: "branch" }];
  const environment = (rules, policy, branches, bypass = false) => {
    const dir = temp(t);
    fakeGh(
      dir,
      `echo "$2" >> "$DIR/calls"
case "$2" in
  */environments/colmenis-desktop-feed) ${jq({ protection_rules: rules, deployment_branch_policy: policy, can_admins_bypass: bypass })} ;;
  */deployment-branch-policies) ${jq({ branch_policies: branches })} ;;
  *) exit 64 ;;
esac
`,
    );
    return run(dir, requireEnvironment.run, {}).status;
  };
  assert.equal(
    environment([reviewers, { type: "branch_policy" }], custom, main),
    0,
  );
  for (const [rules, policy, branches, bypass] of [
    [[], null, []],
    [[{ type: "branch_policy" }], custom, main],
    [[{ ...reviewers, reviewers: [] }], custom, main],
    [[{ ...reviewers, prevent_self_review: false }], custom, main],
    [[reviewers], custom, main, true],
    [[reviewers], null, []],
    [
      [reviewers],
      { custom_branch_policies: false, protected_branches: true },
      [],
    ],
    [[reviewers], custom, [...main, { name: "release/*", type: "branch" }]],
    [[reviewers], custom, [{ name: "main", type: "tag" }]],
  ])
    assert.notEqual(environment(rules, policy, branches, bypass), 0);
  assert.equal(promotion.run, 'scripts/promote-updater-feed.sh "$VERSION"');
  assert.equal(promotion.env.VERSION, `\${{ inputs.version }}`);
  for (const [name, variable] of [
    ["BUZZ_UPDATER_PUBLIC_KEY", "COLMENIS_UPDATER_PUBLIC_KEY"],
    ["FEED_BUCKET", "COLMENIS_FEED_BUCKET"],
    ["FEED_DISTRIBUTION_ID", "COLMENIS_FEED_DISTRIBUTION_ID"],
  ])
    assert.equal(promotion.env[name], `\${{ vars.${variable} }}`, name);
});

// Runs the real promote-updater-feed.sh against fakes: gh serves the release,
// aws is an in-memory S3 bucket (one file per key under $DIR/s3) plus
// CloudFront, and scripts/preview-feed.mjs is stubbed (preview-feed.test.mjs
// covers it) while scripts/feed-version-guard.mjs runs for real.
function promoter(t) {
  return (
    args,
    { prerelease = false, draft = false, objects = {}, env = {} } = {},
  ) => {
    const dir = temp(t);
    const [version] = args.slice(-1);
    const assets = join(dir, "assets");
    mkdirSync(assets);
    mkdirSync(join(dir, "runner"));
    const app = join(dir, "app", "Colmenis.app", "Contents", "MacOS");
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, "Colmenis"), "app binary");
    for (const suffix of [
      "aarch64.app.tar.gz",
      "x64.app.tar.gz",
      "x64_unsigned.exe",
      "amd64.deb",
      "x86_64.AppImage",
    ]) {
      const file = join(assets, `Colmenis_${version}_${suffix}`);
      if (suffix === "aarch64.app.tar.gz") {
        const tar = spawnSync("tar", [
          "-czf",
          file,
          "-C",
          join(dir, "app"),
          "Colmenis.app",
        ]);
        assert.equal(tar.status, 0, String(tar.stderr));
      } else writeFileSync(file, suffix);
      writeFileSync(`${file}.sig`, `signature of ${suffix}`);
    }
    for (const [key, body] of Object.entries(objects)) {
      mkdirSync(dirname(join(dir, "s3", key)), { recursive: true });
      writeFileSync(join(dir, "s3", key), body);
    }
    fakeGh(
      dir,
      `echo "$1 $2 $3" >> "$DIR/calls"
case "$1 $2" in
  "release view") ${jq({ isDraft: draft, isPrerelease: prerelease })} ;;
  "release download") cp "$DIR/assets/$5" "$DIR/assets/$7" "$9" ;;
  *) exit 64 ;;
esac
`,
    );
    fake(
      dir,
      "aws",
      `echo "$*" >> "$DIR/aws"
arg() { local name="$1"; shift; while [ "$#" -gt 0 ]; do [ "$1" = "$name" ] && { echo "$2"; return; }; shift; done; }
key=$(arg --key "$@")
case "$1 $2" in
  "s3api get-object")
    [ -f "$DIR/s3/$key" ] || { echo "An error occurred (NoSuchKey) when calling the GetObject operation" >&2; exit 254; }
    cp "$DIR/s3/$key" "\${@: -1}" ;;
  "s3api put-object")
    if [ "$(arg --if-none-match "$@")" = "*" ] && [ -f "$DIR/s3/$key" ]; then
      echo "An error occurred (PreconditionFailed) when calling the PutObject operation" >&2; exit 254
    fi
    mkdir -p "$(dirname "$DIR/s3/$key")" && cp "$(arg --body "$@")" "$DIR/s3/$key" ;;
  "cloudfront create-invalidation") echo I123 ;;
  "cloudfront wait") ;;
  *) exit 64 ;;
esac
`,
    );
    fake(
      dir,
      "node",
      `if [ "$1" = scripts/preview-feed.mjs ]; then
  echo "$2 $3 $BUZZ_UPDATER_ENDPOINT $BUZZ_UPDATER_ASSET_BASE_URL \${7:-none}" >> "$DIR/node"
  [ "$2" = generate ] && printf '{"version":"%s"}\\n' "$3" > "$5"
  exit 0
fi
exec "$REAL_NODE" "$@"
`,
    );
    const quoted = args.map((arg) => `'${arg}'`).join(" ");
    const result = run(dir, `scripts/promote-updater-feed.sh ${quoted}`, {
      RUNNER_TEMP: join(dir, "runner"),
      REAL_NODE: process.execPath,
      BUZZ_UPDATER_PUBLIC_KEY: "fixture-key",
      FEED_BUCKET: "colmenis-feed",
      FEED_DISTRIBUTION_ID: "E123",
      ...env,
    });
    const object = (key) =>
      existsSync(join(dir, "s3", key))
        ? readFileSync(join(dir, "s3", key), "utf8")
        : undefined;
    return {
      ...result,
      aws: lines(join(dir, "aws")),
      feedScript: lines(join(dir, "node")),
      object,
    };
  };
}

test("feed promotion serves each version only on its own feed and release type", (t) => {
  const promote = promoter(t);
  const view = (version) => `release view colmenis-v${version}`;
  const puts = (result) =>
    result.aws.filter((call) => call.startsWith("s3api put-object"));
  // Previews, upstream tags, malformed versions and the old two-argument
  // (feed, version) form are refused before any release or bucket is read.
  for (const args of [
    ["1.0.0-preview.2"],
    ["1.0"],
    ["1.0.0-rc.1"],
    ["v1.0.0"],
    ["1.0.0-beta.0"],
    ["1.0.0-beta.1-preview.1"],
    ["stable-feed", "1.0.0"],
    ["preview-feed", "1.0.0-beta.1"],
  ]) {
    const result = promote(args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.deepEqual(result.calls, [], args.join(" "));
    assert.deepEqual(result.aws, [], args.join(" "));
  }
  // The feed bucket and distribution must be configured.
  for (const name of ["FEED_BUCKET", "FEED_DISTRIBUTION_ID"]) {
    const result = promote(["1.0.0"], { env: { [name]: "" } });
    assert.notEqual(result.status, 0, name);
    assert.deepEqual(result.calls, [], name);
  }
  // The stable feed serves full releases; the preview feed serves betas
  // (prereleases). Neither serves a draft a failed publication left.
  for (const [version, prerelease, draft] of [
    ["1.0.0", true, false],
    ["1.0.0-beta.1", false, false],
    ["1.0.0", false, true],
    ["1.0.0-beta.1", true, true],
  ]) {
    const result = promote([version], { prerelease, draft });
    assert.notEqual(result.status, 0, version);
    assert.match(result.stdout, /is not a published (stable|preview) release/);
    assert.deepEqual(result.calls, [view(version)]);
    assert.deepEqual(result.aws, []);
  }
  for (const [version, prerelease, channel] of [
    ["1.0.0", false, "stable"],
    ["1.0.0-beta.1", true, "preview"],
  ]) {
    const result = promote([version], { prerelease });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const feed = `desktop/${channel}/latest.json`;
    const other = `desktop/${channel === "stable" ? "preview" : "stable"}/latest.json`;
    assert.equal(result.calls[0], view(version));
    assert.equal(
      result.calls.filter(
        (call) => call === `release download colmenis-v${version}`,
      ).length,
      5,
    );
    // The feed script verifies against the version's own feed and the
    // write-once release prefix on updates.colmenis.ai.
    const host = "https://updates.colmenis.ai";
    assert.deepEqual(
      result.feedScript.map((call) => call.split(" ").slice(0, 4).join(" ")),
      ["generate", "verify"].map(
        (command) =>
          `${command} ${version} ${host}/${feed} ${host}/desktop/releases/${version}`,
      ),
    );
    // Release objects are write-once and immutable; the manifest goes last,
    // then CloudFront is invalidated and the served object read back.
    const writes = puts(result);
    assert.equal(writes.length, 11);
    for (const write of writes.slice(0, -1)) {
      assert.match(
        write,
        new RegExp(`--key desktop/releases/${version.replace(/\./g, "\\.")}/`),
      );
      assert.match(write, / --if-none-match \* /);
      assert.match(write, /immutable/);
    }
    assert.match(writes.at(-1), new RegExp(`--key ${feed} `));
    assert.doesNotMatch(writes.at(-1), /--if-none-match/);
    assert.ok(!result.aws.some((call) => call.includes(other)), other);
    const tail = result.aws.slice(result.aws.indexOf(writes.at(-1)) + 1);
    assert.match(
      tail[0],
      new RegExp(`^cloudfront create-invalidation .*--paths /${feed} `),
    );
    assert.match(
      tail[1],
      /^cloudfront wait invalidation-completed .*--id I123$/,
    );
    assert.match(tail[2], new RegExp(`^s3api get-object .*--key ${feed} `));
    assert.deepEqual(JSON.parse(result.object(feed)), { version });
    assert.equal(result.object(other), undefined);
  }
  // Downgrade guard: a feed never moves to a version that is not newer.
  for (const [version, prerelease, feed, current] of [
    ["1.0.0", false, "desktop/stable/latest.json", "1.1.0"],
    ["1.0.0", false, "desktop/stable/latest.json", "1.0.0"],
    ["1.0.0-beta.1", true, "desktop/preview/latest.json", "1.0.0-beta.2"],
    ["1.0.0-beta.1", true, "desktop/preview/latest.json", "1.0.0"],
  ]) {
    const served = JSON.stringify({ version: current });
    const result = promote([version], {
      prerelease,
      objects: { [feed]: served },
    });
    assert.notEqual(result.status, 0, `${version} over ${current}`);
    assert.match(
      result.stderr,
      new RegExp(`Refusing to publish ${version.replace(/\./g, "\\.")}`),
    );
    assert.deepEqual(puts(result), []);
    assert.deepEqual(result.feedScript, []);
    assert.equal(result.object(feed), served);
  }
  // A newer version promotes over the served one, which the feed script sees.
  const upgrade = promote(["1.1.0"], {
    objects: { "desktop/stable/latest.json": '{"version":"1.0.0"}' },
  });
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.match(upgrade.feedScript[0], /\/current\/latest\.json$/);
  // A retry may find release objects already written: identical bytes pass,
  // different bytes stop before the manifest moves.
  const object = "desktop/releases/1.0.0/Colmenis_1.0.0_amd64.deb";
  assert.equal(
    promote(["1.0.0"], { objects: { [object]: "amd64.deb" } }).status,
    0,
  );
  const conflict = promote(["1.0.0"], { objects: { [object]: "tampered" } });
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stdout, /already exists with different content/);
  assert.equal(conflict.object("desktop/stable/latest.json"), undefined);
});

test("macOS builds run from the version's own colmenis-v tag for releases; candidates build any ref", (t) => {
  const { jobs } = workflow("desktop-build.yml");
  const step = jobs.build.steps.find(
    ({ name }) =>
      name === "Require the release source and updater configuration",
  );
  const guard = (ref, version, { candidates = false, key = "key" } = {}) =>
    spawnSync("bash", ["-e", "-c", step.run], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        SOURCE_REF: ref,
        CANDIDATES: String(candidates),
        RELEASE_VERSION: version,
        BUZZ_UPDATER_PUBLIC_KEY: key,
      },
      encoding: "utf8",
      timeout: 10_000,
    });
  assert.equal(step.env.SOURCE_REF, `\${{ github.ref }}`);
  assert.equal(step.env.CANDIDATES, `\${{ inputs.candidates }}`);
  for (const [ref, version, candidates] of [
    ["refs/tags/colmenis-v1.0.0", "1.0.0", false],
    ["refs/tags/colmenis-v1.2.3-beta.4", "1.2.3-beta.4", false],
    // Candidates are never published or given the updater, so any ref builds.
    ["refs/heads/main", "", true],
    ["refs/heads/feature", "", true],
    ["refs/pull/7/merge", "", true],
  ]) {
    const result = guard(ref, version, {
      candidates,
      key: candidates ? "" : "key",
    });
    assert.equal(result.status, 0, `${ref} ${version}: ${result.stdout}`);
  }
  for (const [ref, version, expected] of [
    // A release version never builds from a branch or an upstream v* tag.
    ["refs/heads/main", "1.0.0", "refs/tags/colmenis-v1.0.0"],
    ["refs/tags/v1.0.0", "1.0.0", "refs/tags/colmenis-v1.0.0"],
    // The tag must be the version's own.
    ["refs/tags/colmenis-v1.0.1", "1.0.0", "refs/tags/colmenis-v1.0.0"],
    ["refs/tags/colmenis-v1.0.0-beta.1", "1.0.0", "refs/tags/colmenis-v1.0.0"],
    [
      "refs/tags/colmenis-v1.0.0",
      "1.0.0-beta.1",
      "refs/tags/colmenis-v1.0.0-beta.1",
    ],
    // Without a version a non-candidate run has no tag to build.
    ["refs/heads/main", "", "refs/tags/colmenis-v"],
    ["refs/tags/colmenis-v1.0.0", "", "refs/tags/colmenis-v"],
  ]) {
    const result = guard(ref, version);
    assert.notEqual(result.status, 0, `${ref} ${version}`);
    assert.match(
      result.stdout,
      new RegExp(
        `This release must run from ${expected.replace(/\./g, "\\.")}\\n`,
      ),
    );
  }
  // A valid release source still needs the updater public key it embeds.
  const keyless = guard("refs/tags/colmenis-v1.0.0", "1.0.0", { key: "" });
  assert.notEqual(keyless.status, 0);
  assert.match(keyless.stdout, /::error::Set the COLMENIS_UPDATER_PUBLIC_KEY/);
  // The signing job needs both Secrets Manager ids before it reads anything.
  const signing = jobs.updater_signatures.steps.find(
    ({ name }) => name === "Sign updater artifacts with the Colmenis key",
  );
  for (const missing of ["KEY_SECRET_ID", "PASSWORD_SECRET_ID"]) {
    const dir = temp(t);
    fake(dir, "aws", 'echo "$*" >> "$DIR/calls"; exit 64');
    const result = run(dir, signing.run, {
      KEY_SECRET_ID: "key-id",
      PASSWORD_SECRET_ID: "password-id",
      VERSION: "1.0.0",
      [missing]: "",
    });
    assert.notEqual(result.status, 0, missing);
    assert.match(
      result.stdout,
      /::error::Set COLMENIS_UPDATER_KEY_SECRET_ID and COLMENIS_UPDATER_PASSWORD_SECRET_ID/,
      missing,
    );
    assert.deepEqual(result.calls, [], missing);
  }
});
