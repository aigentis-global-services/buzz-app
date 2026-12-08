// Aggregates the lanes behind "CI required".
//
// Every lane must succeed. The one exception is for hosted macOS capacity:
// on pull requests, a macOS lane that GitHub cancelled before any runner
// picked it up (no runner name and zero steps) passes with a warning, because
// nothing was tested and nothing failed. Pushes to main, the nightly schedule
// and workflow_call stay strict, and a strict failure opens or updates an
// issue (see the notify job in ci.yml), so macOS coverage is never silently
// lost.
import { pathToFileURL } from "node:url";

// Lane result env var -> GitHub job name, for lanes that run on hosted macOS.
export const MACOS_LANES = {
  AGENT_PROTECTION: "Protected agents (macOS)",
  MEDIA_RECORDER: "WebKit recording (macOS)",
};

export function neverStarted(job) {
  return (
    job.conclusion === "cancelled" &&
    !job.runner_name &&
    Array.isArray(job.steps) &&
    job.steps.length === 0
  );
}

// results: { LANE: "success" | "failure" | "cancelled" | "skipped" }
// jobs: GitHub API jobs of this run attempt (only read for cancelled macOS lanes)
// strict: true outside pull requests
export function evaluate({ results, jobs = [], strict }) {
  const failures = [];
  const warnings = [];
  for (const [lane, result] of Object.entries(results)) {
    if (result === "success") continue;
    const jobName = MACOS_LANES[lane];
    if (!strict && jobName && result === "cancelled") {
      const matches = jobs.filter((job) => job.name === jobName);
      if (matches.length === 1 && neverStarted(matches[0])) {
        warnings.push(
          `${jobName} was cancelled before a runner picked it up (no runner, 0 steps); not tested on this PR, still required on main`,
        );
        continue;
      }
    }
    failures.push(`${lane}: ${result || "missing"}`);
  }
  return { ok: failures.length === 0, failures, warnings };
}

async function fetchJobs({ repo, runId, attempt, token }) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`;
    const response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!response.ok) throw new Error(`GET jobs: HTTP ${response.status}`);
    const body = await response.json();
    jobs.push(...body.jobs);
    if (jobs.length >= body.total_count || body.jobs.length === 0) return jobs;
  }
}

async function main() {
  const lanes = process.argv.slice(2);
  if (lanes.length === 0) throw new Error("usage: ci-required.mjs LANE...");
  const results = Object.fromEntries(
    lanes.map((lane) => [lane, process.env[lane]]),
  );
  const strict = process.env.GITHUB_EVENT_NAME !== "pull_request";
  const needsJobs =
    !strict &&
    Object.entries(results).some(
      ([lane, result]) => MACOS_LANES[lane] && result === "cancelled",
    );
  const jobs = needsJobs
    ? await fetchJobs({
        repo: process.env.GITHUB_REPOSITORY,
        runId: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
        token: process.env.GITHUB_TOKEN,
      })
    : [];
  const { ok, failures, warnings } = evaluate({ results, jobs, strict });
  for (const warning of warnings) console.log(`::warning::${warning}`);
  for (const failure of failures) console.log(`::error::${failure}`);
  if (!ok) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
