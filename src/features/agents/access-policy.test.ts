import { nip19 } from "nostr-tools";
import { expect, it } from "vitest";
import { keypair } from "../relay/testing";
import {
  MAX_ALLOWED,
  OWNER_ONLY,
  parseAccess,
  revisedAccess,
} from "./access-policy";

const owner = keypair(),
  alice = keypair(),
  bob = keypair();

it("reads a malformed stored policy as owner only", () => {
  for (const value of [
    undefined,
    "allowlist",
    { mode: "anyone", allowed: [alice.pubkey] },
    { mode: "allowlist", allowed: [alice.pubkey.toUpperCase()] },
    { mode: "allowlist", allowed: [nip19.npubEncode(alice.pubkey)] },
    { mode: "allowlist", allowed: "nope" },
    {
      mode: "allowlist",
      allowed: Array.from({ length: MAX_ALLOWED + 1 }, (_, i) =>
        i.toString(16).padStart(64, "0"),
      ),
    },
  ])
    expect(parseAccess(value).mode).toBe("owner_only");
  expect(
    parseAccess({
      mode: "allowlist",
      allowed: [bob.pubkey, alice.pubkey],
      revision: 3,
    }),
  ).toEqual({
    mode: "allowlist",
    allowed: [alice.pubkey, bob.pubkey].sort(),
    revision: 3,
  });
});

it("saves the owner's edit normalized, and an empty list as owner only", () => {
  const saved = revisedAccess(
    OWNER_ONLY,
    {
      mode: "allowlist",
      allowed: [nip19.npubEncode(alice.pubkey), alice.pubkey, owner.pubkey],
    },
    owner.pubkey,
  );
  expect(saved).toEqual({
    mode: "allowlist",
    allowed: [alice.pubkey],
    revision: 1,
  });
  // Saving the same list again keeps its revision.
  expect(
    revisedAccess(
      saved,
      { mode: "allowlist", allowed: [alice.pubkey] },
      owner.pubkey,
    ),
  ).toBe(saved);
  expect(
    revisedAccess(saved, { mode: "allowlist", allowed: [] }, owner.pubkey),
  ).toEqual({ mode: "owner_only", allowed: [], revision: 2 });
  expect(() =>
    revisedAccess(
      saved,
      { mode: "allowlist", allowed: ["not-a-key"] },
      owner.pubkey,
    ),
  ).toThrow("Not a Nostr public key");
});
