import { nip19 } from "nostr-tools";
import { expect, it } from "vitest";
import { keypair } from "../relay/testing";
import {
  accessGrant,
  MAX_ALLOWED,
  OWNER_ONLY,
  parseAccess,
  revisedAccess,
} from "./access-policy";

const owner = keypair(),
  alice = keypair(),
  bob = keypair();
const team = "3a5e82ef-e1e8-4ea8-9193-b4efc1b6d23a";
const other = "8bf9b870-e4f2-41b4-b586-6890cb15ed5a";

it("reads a malformed stored policy as owner only", () => {
  for (const value of [
    undefined,
    "allowlist",
    { mode: "anyone", allowed: [alice.pubkey] },
    { mode: "allowlist", allowed: [alice.pubkey.toUpperCase()] },
    { mode: "allowlist", allowed: [nip19.npubEncode(alice.pubkey)] },
    { mode: "allowlist", allowed: "nope" },
    { mode: "channels", channels: "nope" },
    { mode: "channels", channels: ["has space"] },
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
    channels: [],
    dmFromAnyone: false,
    revision: 3,
  });
  expect(
    parseAccess({ mode: "channels", channels: [team, team], revision: 1 }),
  ).toEqual({
    mode: "channels",
    allowed: [],
    channels: [team],
    dmFromAnyone: false,
    revision: 1,
  });
});

it("turns DMs from anyone on only for a stored true", () => {
  for (const flag of ["true", 1, {}, null, undefined])
    expect(parseAccess({ mode: "owner_only", dmFromAnyone: flag })).toEqual(
      OWNER_ONLY,
    );
  expect(
    parseAccess({ mode: "owner_only", dmFromAnyone: true, revision: 4 })
      .dmFromAnyone,
  ).toBe(true);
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
    channels: [],
    dmFromAnyone: false,
    revision: 1,
  });
  // Saving the same policy again keeps its revision.
  expect(
    revisedAccess(
      saved,
      { mode: "allowlist", allowed: [alice.pubkey] },
      owner.pubkey,
    ),
  ).toBe(saved);
  expect(
    revisedAccess(saved, { mode: "allowlist", allowed: [] }, owner.pubkey),
  ).toEqual({ ...OWNER_ONLY, revision: 2 });
  expect(
    revisedAccess(
      saved,
      { mode: "channels", channels: [team], dmFromAnyone: true },
      owner.pubkey,
    ),
  ).toEqual({
    mode: "channels",
    allowed: [],
    channels: [team],
    dmFromAnyone: true,
    revision: 2,
  });
  expect(() =>
    revisedAccess(
      saved,
      { mode: "allowlist", allowed: ["not-a-key"] },
      owner.pubkey,
    ),
  ).toThrow("Not a Nostr public key");
});

it("grants a listed person anywhere, a channel member only in that channel, and a DM only by the switch", () => {
  const people = parseAccess({ mode: "allowlist", allowed: [alice.pubkey] });
  expect(accessGrant(people, alice.pubkey, { channel: other })).toBe("person");
  expect(accessGrant(people, alice.pubkey, { channel: other, dm: true })).toBe(
    "person",
  );
  expect(accessGrant(people, bob.pubkey, { channel: other })).toBeUndefined();
  expect(
    accessGrant(people, bob.pubkey, { channel: other, dm: true }),
  ).toBeUndefined();

  const channels = parseAccess({ mode: "channels", channels: [team] });
  expect(accessGrant(channels, bob.pubkey, { channel: team })).toBe("channel");
  expect(accessGrant(channels, bob.pubkey, { channel: other })).toBeUndefined();
  // A DM never qualifies through channel mode, nor does a message without one.
  expect(
    accessGrant(channels, bob.pubkey, { channel: team, dm: true }),
  ).toBeUndefined();
  expect(accessGrant(channels, bob.pubkey, {})).toBeUndefined();

  const dms = parseAccess({ mode: "owner_only", dmFromAnyone: true });
  expect(accessGrant(dms, bob.pubkey, { channel: other, dm: true })).toBe("dm");
  expect(accessGrant(dms, bob.pubkey, { channel: other })).toBeUndefined();
});
