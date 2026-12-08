import { typedPublicKey } from "../../shared/identity/public-key";

/** Who besides its owner may send an agent instructions by DM or mention.
 * `owner_only` is the default for new, imported and older agents. */
export type AgentAccessMode = "owner_only" | "allowlist";

export type AgentAccess = Readonly<{
  mode: AgentAccessMode;
  /** Canonical lowercase hex pubkeys, sorted and without duplicates. Never
   * includes the owner, who always has access. */
  allowed: readonly string[];
  /** Bumped on every saved change, so a decision can name the policy it used. */
  revision: number;
}>;

/** The most people an allowlist holds. */
export const MAX_ALLOWED = 500;

export const OWNER_ONLY: AgentAccess = Object.freeze({
  mode: "owner_only",
  allowed: Object.freeze([]) as readonly string[],
  revision: 0,
});

/** Canonical hex for a hex key or npub, or undefined for anything else. */
export function normalizePubkey(input: string): string | undefined {
  return typedPublicKey(input);
}

/** A stored policy, read fail-closed: anything missing, unknown or malformed
 * reads as owner only, so a bad record never grants access. */
export function parseAccess(value: unknown): AgentAccess {
  if (!value || typeof value !== "object") return OWNER_ONLY;
  const { mode, allowed, revision } = value as Record<string, unknown>;
  const rev =
    typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
      ? revision
      : 0;
  if (mode !== "allowlist" || !Array.isArray(allowed))
    return rev ? { ...OWNER_ONLY, revision: rev } : OWNER_ONLY;
  const keys: string[] = [];
  for (const entry of allowed) {
    // A stored key must already be canonical; anything else voids the list.
    if (typeof entry !== "string" || !/^[0-9a-f]{64}$/.test(entry))
      return { ...OWNER_ONLY, revision: rev };
    keys.push(entry);
  }
  const unique = [...new Set(keys)].sort();
  if (unique.length > MAX_ALLOWED) return { ...OWNER_ONLY, revision: rev };
  return { mode: "allowlist", allowed: unique, revision: rev };
}

/** The owner's edit, validated against the saved policy: keys are normalized,
 * deduplicated and stripped of the owner; an empty allowlist saves as owner
 * only. Throws a user-facing message for a key that isn't a Nostr pubkey. */
export function revisedAccess(
  saved: AgentAccess,
  edit: Readonly<{ mode: AgentAccessMode; allowed: readonly string[] }>,
  owner: string,
): AgentAccess {
  if (edit.mode !== "owner_only" && edit.mode !== "allowlist")
    throw new Error("Choose who can send instructions");
  const keys = new Set<string>();
  if (edit.mode === "allowlist")
    for (const entry of edit.allowed) {
      const key = normalizePubkey(entry);
      if (!key)
        throw new Error(`Not a Nostr public key: ${entry.slice(0, 24)}`);
      if (key !== owner.toLowerCase()) keys.add(key);
    }
  if (keys.size > MAX_ALLOWED)
    throw new Error(`An agent can allow at most ${MAX_ALLOWED} people`);
  const allowed = [...keys].sort();
  const mode: AgentAccessMode = allowed.length ? "allowlist" : "owner_only";
  const unchanged =
    mode === saved.mode &&
    allowed.length === saved.allowed.length &&
    allowed.every((key, i) => key === saved.allowed[i]);
  // Idempotent: saving the same policy keeps its revision.
  if (unchanged) return saved;
  return { mode, allowed, revision: saved.revision + 1 };
}

/** Whether `author`, a verified event's pubkey, may instruct an agent with
 * this policy as a collaborator. The owner is decided elsewhere and is never
 * a collaborator. */
export function allowsCollaborator(access: AgentAccess, author: string) {
  return access.mode === "allowlist" && access.allowed.includes(author);
}
