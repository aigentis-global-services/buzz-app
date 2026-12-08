import { expect, it, vi } from "vitest";
import type { BuzzClient } from "../../buzz-mcp/client";
import { guestScope } from "./guest";

const channel = "3a5e82ef-e1e8-4ea8-9193-b4efc1b6d23a";
const elsewhere = "8bf9b870-e4f2-41b4-b586-6890cb15ed5a";
const root = "a".repeat(64);
const reply = {
  id: "b".repeat(64),
  pubkey: "c".repeat(64),
  created_at: 1,
  kind: 9,
  tags: [
    ["h", channel],
    ["e", root, "", "root"],
    ["e", root, "", "reply"],
  ],
  content: "what does this say?",
};
const holding = (home: string) =>
  ({
    query: vi.fn(async (filters: readonly Record<string, unknown>[]) =>
      (filters[0]?.["#h"] as string[] | undefined)?.includes(home)
        ? [{ id: root, tags: [["h", home]] }]
        : [],
    ),
  }) as unknown as BuzzClient;

it("answers in the requester's thread only when its root is in the turn's channel", async () => {
  expect(await guestScope(reply, channel, holding(channel))).toEqual({
    channel,
    root,
  });
  // A root id from another channel is never read: the message is the root.
  expect(await guestScope(reply, channel, holding(elsewhere))).toEqual({
    channel,
    root: reply.id,
  });
  expect(await guestScope(reply, channel, undefined)).toEqual({
    channel,
    root: reply.id,
  });
});
