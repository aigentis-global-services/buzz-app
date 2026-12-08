import { typedPublicKey } from "../../shared/identity/public-key";

/** Who besides its owner may send an agent instructions by DM or mention.
 * `owner_only` is the default for new, imported and older agents. */
export type AgentAccessMode = "owner_only" | "allowlist" | "channels";

export type AgentAccess = Readonly<{
  mode: AgentAccessMode;
  /** `allowlist` mode: canonical lowercase hex pubkeys, sorted and without
   * duplicates. Never includes the owner, who always has access. */
  allowed: readonly string[];
  /** `channels` mode: channel ids whose members may instruct the agent, each
   * only inside that channel. Sorted, without duplicates. */
  channels: readonly string[];
  /** Whether a one-to-one DM from anyone starts a turn. Off unless saved on. */
  dmFromAnyone: boolean;
  /** Bumped on every saved change, so a decision can name the policy it used. */
  revision: number;
}>;

/** The owner's edit, as the Access tab sends it. */
export type AccessEdit = Readonly<{
  mode: AgentAccessMode;
  allowed?: readonly string[];
  channels?: readonly string[];
  dmFromAnyone?: boolean;
}>;

/** Why a non-owner's message may instruct the agent: they are on the people
 * list, they posted in a listed channel, or it is a DM and DMs are open. */
export type AccessGrant = "person" | "channel" | "dm";

/** Where a message reached the agent: the channel its signed event names, and
 * whether that channel is a one-to-one DM. */
export type AccessPlace = Readonly<{ channel?: string; dm?: boolean }>;

/** The tag an agent's restricted-session post carries, added by its Buzz
 * tool server and never by the model: the pubkey of the person it answers.
 * Another agent of the same owner judges that post as that person's, never
 * as the owner's, though it carries the owner's attestation. */
export const GUEST_TAG = "buzz:guest";

/** The most people or channels a policy holds. */
export const MAX_ALLOWED = 500;

const EMPTY = Object.freeze([]) as readonly string[];
export const OWNER_ONLY: AgentAccess = Object.freeze({
  mode: "owner_only",
  allowed: EMPTY,
  channels: EMPTY,
  dmFromAnyone: false,
  revision: 0,
});

const CHANNEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Canonical hex for a hex key or npub, or undefined for anything else. */
export function normalizePubkey(input: string): string | undefined {
  return typedPublicKey(input);
}

/** Whether a policy lets anyone besides the owner in; owner only otherwise. */
export const sharesAccess = (access: AgentAccess) =>
  access.mode !== "owner_only" || access.dmFromAnyone || access.revision > 0;

/** A stored policy, read fail-closed: anything missing, unknown or malformed
 * reads as owner only, so a bad record never grants access. */
export function parseAccess(value: unknown): AgentAccess {
  if (!value || typeof value !== "object") return OWNER_ONLY;
  const { mode, allowed, channels, dmFromAnyone, revision } = value as Record<
    string,
    unknown
  >;
  const rev =
    typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
      ? revision
      : 0;
  const closed = rev ? { ...OWNER_ONLY, revision: rev } : OWNER_ONLY;
  const dm = dmFromAnyone === true;
  const base = dm ? { ...closed, dmFromAnyone: true } : closed;
  if (mode === "allowlist") {
    // A stored key must already be canonical; anything else voids the list.
    const keys = storedList(allowed, (entry) => /^[0-9a-f]{64}$/.test(entry));
    return keys ? { ...base, mode, allowed: keys } : closed;
  }
  if (mode === "channels") {
    const ids = storedList(channels, (entry) => CHANNEL.test(entry));
    return ids ? { ...base, mode, channels: ids } : closed;
  }
  return mode === "owner_only" ? base : closed;
}

function storedList(
  value: unknown,
  valid: (entry: string) => boolean,
): readonly string[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  for (const entry of value)
    if (typeof entry !== "string" || !valid(entry)) return undefined;
  const unique = [...new Set(value as string[])].sort();
  return unique.length > MAX_ALLOWED ? undefined : unique;
}

/** The owner's edit, validated against the saved policy: keys are normalized,
 * deduplicated and stripped of the owner; an empty list saves as owner only.
 * Throws a user-facing message for a key or channel that isn't valid. */
export function revisedAccess(
  saved: AgentAccess,
  edit: AccessEdit,
  owner: string,
): AgentAccess {
  if (
    edit.mode !== "owner_only" &&
    edit.mode !== "allowlist" &&
    edit.mode !== "channels"
  )
    throw new Error("Choose who can send instructions");
  const keys = new Set<string>();
  if (edit.mode === "allowlist")
    for (const entry of edit.allowed ?? []) {
      const key = normalizePubkey(entry);
      if (!key)
        throw new Error(`Not a Nostr public key: ${entry.slice(0, 24)}`);
      if (key !== owner.toLowerCase()) keys.add(key);
    }
  const ids = new Set<string>();
  if (edit.mode === "channels")
    for (const entry of edit.channels ?? []) {
      if (!CHANNEL.test(entry))
        throw new Error(`Not a channel: ${entry.slice(0, 24)}`);
      ids.add(entry);
    }
  if (keys.size > MAX_ALLOWED)
    throw new Error(`An agent can allow at most ${MAX_ALLOWED} people`);
  if (ids.size > MAX_ALLOWED)
    throw new Error(`An agent can allow at most ${MAX_ALLOWED} channels`);
  const allowed = [...keys].sort();
  const channels = [...ids].sort();
  const mode: AgentAccessMode = allowed.length
    ? "allowlist"
    : channels.length
      ? "channels"
      : "owner_only";
  const dmFromAnyone = edit.dmFromAnyone === true;
  const unchanged =
    mode === saved.mode &&
    dmFromAnyone === saved.dmFromAnyone &&
    same(allowed, saved.allowed) &&
    same(channels, saved.channels);
  // Idempotent: saving the same policy keeps its revision.
  if (unchanged) return saved;
  return {
    mode,
    allowed,
    channels,
    dmFromAnyone,
    revision: saved.revision + 1,
  };
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((entry, i) => entry === b[i]);

/** Why `author`, a verified event's pubkey that is not the owner's, may
 * instruct the agent at `place` under this policy, or undefined. A listed
 * person may anywhere; a channel member only in a listed channel, never by
 * DM; anyone by DM only while the switch is on. */
export function accessGrant(
  access: AgentAccess,
  author: string,
  place: AccessPlace,
): AccessGrant | undefined {
  if (access.mode === "allowlist" && access.allowed.includes(author))
    return "person";
  if (place.dm) return access.dmFromAnyone ? "dm" : undefined;
  if (
    access.mode === "channels" &&
    place.channel !== undefined &&
    access.channels.includes(place.channel)
  )
    return "channel";
  return undefined;
}
