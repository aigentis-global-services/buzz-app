import { schnorr } from "@noble/curves/secp256k1.js";
import { hexToBytes } from "nostr-tools/utils";
import { getLogger } from "../developer/logging";
import type { ProfileQueries } from "../relay/profile-directory";
import { hasEventProof, type EventData } from "../relay/events";
import {
  workflowMentionOwner,
  workflowOwner,
} from "../relay/workflow-attribution";
import {
  allowsCollaborator,
  parseAccess,
  type AgentAccess,
} from "./access-policy";
import type { AgentReads } from "./reads";

const KEY = /^[0-9a-f]{64}$/;
const SIG = /^[0-9a-f]{128}$/;
const CLAUSE = /^(kind=|created_at<|created_at>)(0|[1-9][0-9]*)$/;

/** NIP-OA owner of a signature-verified event, or undefined. Provenance only:
 * the event stays authored by `event.pubkey`; the owner is never an author. */
export async function attestedOwner(
  event: Pick<EventData, "pubkey" | "kind" | "created_at"> &
    Readonly<{ tags: readonly (readonly string[])[] }>,
): Promise<string | undefined> {
  const [tag, ...extra] = event.tags.filter((tag) => tag[0] === "auth");
  if (!tag || extra.length || !satisfied(tag[2] ?? "", event)) return undefined;
  return authTagOwner(event.pubkey, tag);
}

// The same agents' tags arrive on every profile, message and archive read, and
// the check is pure: keep each settled result, bounded, instead of verifying again.
// A real tag's key is ~300 characters; longer ones are verified but not kept, so
// the cache holds at most ~4 MB.
const verified = new Map<string, string | undefined>();
const MAX_KEY = 512;

/** NIP-IA ownership: exact tag shape, clause syntax, target binding and signature.
 * Clauses are not evaluated here; archive requests check time bounds separately. */
export async function authTagOwner(
  target: string,
  tag: readonly string[],
): Promise<string | undefined> {
  const key = JSON.stringify([target, ...tag]);
  if (verified.has(key)) return verified.get(key);
  let owner: string | undefined;
  try {
    owner = await verifyAuthTag(target, tag);
  } catch {
    // A failed check is not a verdict: keep it out so the next call retries.
    return undefined;
  }
  if (key.length > MAX_KEY) return owner;
  if (verified.size >= 4096) verified.clear();
  verified.set(key, owner);
  return owner;
}

async function verifyAuthTag(
  target: string,
  tag: readonly string[],
): Promise<string | undefined> {
  const [name, owner, conditions, sig] = tag;
  if (
    name !== "auth" ||
    tag.length !== 4 ||
    !owner ||
    conditions === undefined ||
    !sig ||
    !KEY.test(owner) ||
    !SIG.test(sig) ||
    owner === target ||
    !validConditions(conditions)
  )
    return undefined;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`nostr:agent-auth:${target}:${conditions}`),
  );
  return schnorr.verify(
    hexToBytes(sig),
    new Uint8Array(digest),
    hexToBytes(owner),
  )
    ? owner
    : undefined;
}

/** NIP-IA request bounds: only created_at clauses apply to the request time. */
export function withinTimeBounds(conditions: string, createdAt: number) {
  return satisfied(conditions, { kind: -1, created_at: createdAt }, true);
}

function validConditions(conditions: string) {
  return (
    conditions === "" ||
    conditions.split("&").every((clause) => {
      const [, name, digits] = CLAUSE.exec(clause) ?? [];
      if (!name || !digits) return false;
      return Number(digits) <= (name === "kind=" ? 65535 : 4294967295);
    })
  );
}

function satisfied(
  conditions: string,
  event: Pick<EventData, "kind" | "created_at">,
  ignoreKind = false,
) {
  if (!validConditions(conditions)) return false;
  if (conditions === "") return true;
  return conditions.split("&").every((clause) => {
    const [, name, digits] = CLAUSE.exec(clause) ?? [];
    const value = Number(digits);
    if (name === "kind=") return ignoreKind || event.kind === value;
    return name === "created_at<"
      ? event.created_at < value
      : event.created_at > value;
  });
}

/** How a mention from a relay workflow is checked: the community's workflow
 * key, and its creators' profiles. */
export type WorkflowCheck = {
  authority: string | undefined;
  agent: string;
  profiles?: Pick<ProfileQueries, "ensure" | "event"> | undefined;
};

/** The workflow check of an agent's community reads, if they can be read. */
export function workflowOf(
  reads: AgentReads | undefined,
  agent: string,
): WorkflowCheck {
  return {
    agent,
    authority: reads?.workflowAuthority(),
    profiles: reads && {
      ensure: async (ids) => {
        await reads.profiles(ids);
      },
      event: (pubkey) => reads.profile(pubkey),
    },
  };
}

/** Why a mention can't direct an agent, for a note only its owner sees:
 * the owner's own workflow posted it without naming this agent as a step's
 * author-written mention. */
export type MentionRefusal = "workflow";

/** Owner prompts, attested siblings, and verified relay workflow mentions
 * delegated by the owner or a profile-verified sibling to this particular agent. */
export async function fromOwner(
  event: EventData,
  owner: string,
  workflow?: WorkflowCheck,
) {
  return (await mentionAuthority(event, owner, workflow)) === "owner";
}

/** The agent's access policy, read at each decision so an owner's edit
 * applies to the next message and to any delivery not yet started. */
export type AccessRead = () => AgentAccess | undefined;

/** Who a mention may direct the agent as. A collaborator is someone on the
 * owner's allowlist: it may start turns, but never gets the owner's powers
 * (model or effort picks, invocation routing, settings or allowlist edits). */
export type MentionAuthority = "owner" | "collaborator";

/** Whether a verdict lets the mention run. */
export const admitted = (
  authority: MentionAuthority | MentionRefusal | undefined,
): authority is MentionAuthority =>
  authority === "owner" || authority === "collaborator";

type Reason =
  | "owner"
  | "workflow"
  | "collaborator"
  | "not_allowed"
  | "unverified"
  | "policy_error";
type Verdict = Readonly<{
  authority: MentionAuthority | MentionRefusal | undefined;
  reason: Reason;
  revision?: number;
}>;

/** `fromOwner`'s verdict with its reason, plus "collaborator" for a verified
 * author on `access`'s allowlist. `undefined` refuses without one: anyone
 * else's message or workflow, or a creator that can't be read yet. */
export async function mentionAuthority(
  event: EventData,
  owner: string,
  workflow?: WorkflowCheck,
  access?: AccessRead,
): Promise<MentionAuthority | MentionRefusal | undefined> {
  return (await verdict(event, owner, workflow, access)).authority;
}

async function verdict(
  event: EventData,
  owner: string,
  workflow: WorkflowCheck | undefined,
  access: AccessRead | undefined,
): Promise<Verdict> {
  if (event.pubkey === owner || (await attestedOwner(event)) === owner)
    return { authority: "owner", reason: "owner" };
  const creator = workflow && workflowOwner(event, workflow.authority);
  // A workflow's mention is the owner's or nobody's: a collaborator's
  // workflow never borrows the allowlist.
  if (creator) {
    // Only a mention that names this agent reads profiles; the reason for
    // one that doesn't comes from those already read.
    const named = !!workflowMentionOwner(
      event,
      workflow.authority,
      workflow.agent,
    );
    const owned = await ownedCreator(creator, owner, workflow.profiles, named);
    if (!owned) return { authority: undefined, reason: "workflow" };
    return { authority: named ? "owner" : "workflow", reason: "workflow" };
  }
  return collaborator(event, access);
}

/** Fail closed: only a signature-verified event, and only while the live
 * policy names its author. An unreadable policy denies. */
function collaborator(
  event: EventData,
  access: AccessRead | undefined,
): Verdict {
  let policy: AgentAccess;
  try {
    policy = parseAccess(access?.());
  } catch {
    return { authority: undefined, reason: "policy_error" };
  }
  const { revision } = policy;
  if (!allowsCollaborator(policy, event.pubkey))
    return { authority: undefined, reason: "not_allowed", revision };
  if (!hasEventProof(event))
    return { authority: undefined, reason: "unverified", revision };
  return { authority: "collaborator", reason: "collaborator", revision };
}

const audit = getLogger("agent-access");
/** Per event, the agents that admitted it as a collaborator's, so a revoked
 * delivery that has not started yet is dropped (see `stillAdmitted`). */
const collaborators = new WeakMap<object, Set<string>>();

/** The gate every harness runs before a mention starts a turn: the agent's
 * owner, delegated authority, or a collaborator under its live policy. Each
 * decision is audited without the message's content. */
export async function admitMention(
  event: EventData,
  agent: Readonly<{
    key: string;
    pubkey: string;
    owner: string;
    access?: AccessRead | undefined;
  }>,
  workflow?: WorkflowCheck,
): Promise<MentionAuthority | MentionRefusal | undefined> {
  const decided = await verdict(event, agent.owner, workflow, agent.access);
  if (decided.authority === "collaborator") {
    const keys = collaborators.get(event) ?? new Set();
    keys.add(agent.key);
    collaborators.set(event, keys);
  }
  audit.info("mention", {
    agent: agent.key,
    author: event.pubkey,
    // A one-to-one DM reaches the agent without naming it.
    source: event.tags.some((tag) => tag[0] === "p" && tag[1] === agent.pubkey)
      ? "channel_mention"
      : "dm",
    decision: admitted(decided.authority) ? "allowed" : "denied",
    reason: decided.reason,
    event: event.id,
    ...(decided.revision !== undefined && { revision: decided.revision }),
  });
  return decided.authority;
}

/** Whether a mention admitted earlier may still start: false once the policy
 * it was admitted under no longer allows its collaborator author, or can't be
 * read. Owner and delegated mentions are unaffected. */
export function stillAdmitted(
  event: EventData,
  agent: Readonly<{ key: string; access?: AccessRead | undefined }>,
) {
  if (!collaborators.get(event)?.has(agent.key)) return true;
  try {
    return allowsCollaborator(parseAccess(agent.access?.()), event.pubkey);
  } catch {
    return false;
  }
}

/** The workflow's creator is the owner or a profile-verified sibling.
 * Without `read`, only an already-read profile counts. */
async function ownedCreator(
  creator: string,
  owner: string,
  profiles: WorkflowCheck["profiles"],
  read: boolean,
): Promise<boolean> {
  if (creator === owner) return true;
  if (!profiles?.event) return false;
  try {
    if (read) await profiles.ensure([creator]);
    const profile = profiles.event(creator);
    if (!profile) return false;
    return (
      hasEventProof(profile) &&
      profile.kind === 0 &&
      profile.pubkey === creator &&
      (await attestedOwner(profile)) === owner &&
      profiles.event(creator) === profile
    );
  } catch {
    // Missing or failed profile reads are not ownership verdicts; a later
    // mention can retry through the session's existing profile directory.
    return false;
  }
}
