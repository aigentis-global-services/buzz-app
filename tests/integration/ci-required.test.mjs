import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluate, MACOS_LANES } from "../../scripts/ci-required.mjs";

const green = {
  JAVASCRIPT: "success",
  AGENT_PROTECTION: "success",
  MEDIA_RECORDER: "success",
};
const job = (overrides) => ({
  name: MACOS_LANES.AGENT_PROTECTION,
  conclusion: "cancelled",
  runner_name: null,
  steps: [],
  ...overrides,
});

test("all lanes green passes", () => {
  assert.deepEqual(evaluate({ results: green, strict: true }), {
    ok: true,
    failures: [],
    warnings: [],
  });
});

test("PR: macOS lane cancelled with no runner and 0 steps passes with a warning", () => {
  const result = evaluate({
    results: { ...green, AGENT_PROTECTION: "cancelled" },
    jobs: [job({})],
    strict: false,
  });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /no runner, 0 steps/);
});

test("PR: an empty-string runner name also counts as no runner", () => {
  const result = evaluate({
    results: { ...green, AGENT_PROTECTION: "cancelled" },
    jobs: [job({ runner_name: "" })],
    strict: false,
  });
  assert.equal(result.ok, true);
});

test("PR: macOS lane cancelled after running steps fails", () => {
  const result = evaluate({
    results: { ...green, AGENT_PROTECTION: "cancelled" },
    jobs: [
      job({
        runner_name: "GitHub Actions 12",
        steps: [{ name: "Set up job" }],
      }),
    ],
    strict: false,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, ["AGENT_PROTECTION: cancelled"]);
});

test("PR: both conditions are required (runner without steps, steps without runner)", () => {
  for (const overrides of [
    { runner_name: "GitHub Actions 12" },
    { steps: [{ name: "Set up job" }] },
  ]) {
    const result = evaluate({
      results: { ...green, AGENT_PROTECTION: "cancelled" },
      jobs: [job(overrides)],
      strict: false,
    });
    assert.equal(result.ok, false, JSON.stringify(overrides));
  }
});

test("PR: failure, skipped or a missing job are never excused", () => {
  for (const [lane, outcome, jobs] of [
    ["AGENT_PROTECTION", "failure", [job({ conclusion: "failure" })]],
    ["AGENT_PROTECTION", "skipped", [job({ conclusion: "skipped" })]],
    ["AGENT_PROTECTION", "cancelled", []],
    ["AGENT_PROTECTION", "cancelled", [job({}), job({})]],
  ]) {
    const result = evaluate({
      results: { ...green, [lane]: outcome },
      jobs,
      strict: false,
    });
    assert.equal(result.ok, false, `${outcome} with ${jobs.length} jobs`);
  }
});

test("PR: a cancelled Linux lane is never excused", () => {
  const result = evaluate({
    results: { ...green, JAVASCRIPT: "cancelled" },
    jobs: [job({ name: "JavaScript (1/8)" })],
    strict: false,
  });
  assert.equal(result.ok, false);
});

test("strict (main, schedule): a never-started macOS lane fails", () => {
  const result = evaluate({
    results: { ...green, MEDIA_RECORDER: "cancelled" },
    jobs: [job({ name: MACOS_LANES.MEDIA_RECORDER })],
    strict: true,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures, ["MEDIA_RECORDER: cancelled"]);
});

test("macOS lane names match the job names in ci.yml", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  for (const name of Object.values(MACOS_LANES))
    assert.ok(workflow.includes(`name: ${name}`), name);
});
