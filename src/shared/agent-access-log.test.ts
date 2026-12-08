import { expect, it, vi } from "vitest";
import { auditAccess } from "../features/agents/owner-attestation";
import { persistAgentAccessLog } from "./agent-access-log";

it("writes each decision to the desktop's access log, a batch at a time", async () => {
  const write = vi.fn(async (_records: readonly object[]) => {});
  const stop = persistAgentAccessLog(write, true);
  try {
    for (const id of ["1", "2"])
      auditAccess({
        agent: "c".repeat(64),
        author: "b".repeat(64),
        source: "dm",
        decision: "denied",
        reason: "not_allowed",
        event: id.repeat(64),
      });
    await Promise.resolve();
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0]?.[0]).toMatchObject([
      { event: "1".repeat(64), source: "dm", decision: "denied" },
      { event: "2".repeat(64) },
    ]);
  } finally {
    stop();
  }
});

it("writes nothing outside the desktop", () => {
  const write = vi.fn(async () => {});
  persistAgentAccessLog(write, false)();
  auditAccess({
    agent: "c".repeat(64),
    author: "b".repeat(64),
    source: "dm",
    decision: "denied",
    reason: "not_allowed",
    event: "1".repeat(64),
  });
  expect(write).not.toHaveBeenCalled();
});
