import { invoke, isTauri } from "@tauri-apps/api/core";
import { getLogger } from "../features/developer/logging";
import {
  type AccessAuditRecord,
  setAccessAuditSink,
} from "../features/agents/owner-attestation";

/** The most decisions one write sends, as the desktop host accepts. */
const BATCH = 100;

/** On the desktop, appends each agent access decision to `agent-access.log`
 * in the app's log folder, a batch per tick. Elsewhere the console has them.
 * Returns a function that stops. */
export function persistAgentAccessLog(
  write = (records: readonly AccessAuditRecord[]) =>
    invoke<void>("agent_access_log_append", { records }),
  desktop = isTauri(),
) {
  if (!desktop) return () => {};
  let pending: AccessAuditRecord[] = [];
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    while (pending.length) {
      const batch = pending.slice(0, BATCH);
      pending = pending.slice(BATCH);
      void write(batch).catch(() =>
        getLogger("agent-access").warn("Could not write the access log."),
      );
    }
  };
  return setAccessAuditSink((record) => {
    pending.push(record);
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  });
}
