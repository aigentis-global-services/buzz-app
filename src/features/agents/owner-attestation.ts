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
  accessGrant,
  GUEST_TAG,
  parseAccess,
  type AccessGrant,
  type AccessPlace,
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

/** `attestedOwner` from checks already made, without verifying anything: for
 * synchronous callers that treat an unknown result as no attestation. */
export function knownAttestedOwner(
  event: Pick<EventData, "pubkey" | "kind" | "created_at"> &
    Readonly<{ tags: readonly (readonly string[])[] }>,
): string | undefined {
  const [tag, ...extra] = event.tags.filter((tag) => tag[0] === "auth");
  if (!tag || extra.length || !satisfied(tag[2] ?? "", event)) return undefined;
  return verified.get(JSON.stringify([event.pubkey, ...tag]));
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

/** Who a mention may direct the agent as. A collaborator is anyone the
 * owner's access policy lets in: a listed person, a member of a listed
 * channel posting there, or anyone by DM while DMs are open. It may start a
 * turn, but only in a restricted session that never gets the owner's powers
 * (model or effort picks, invocation routing, settings, tools, memory). */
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
  | "policy_error"
  | "runtime_unsupported";
type Verdict = Readonly<{
  authority: MentionAuthority | MentionRefusal | undefined;
  reason: Reason;
  grant?: AccessGrant;
  revision?: number;
}>;

/** What the gate knows of the agent: its owner, live policy, how to tell a
 * one-to-one DM, and whether its harness can run a non-owner's turn in a
 * restricted session. Without `guests`, only the owner's mentions run. */
export type GateAgent = Readonly<{
  key: string;
  pubkey: string;
  owner: string;
  access?: AccessRead | undefined;
  /** Whether the event's channel is a one-to-one DM with the agent;
   * undefined when unknown, which no channel or DM grant accepts. */
  dm?(event: EventData): boolean | undefined;
  guests?: boolean | undefined;
}>;

/** `fromOwner`'s verdict, plus "collaborator" for a verified author the
 * policy names on its people list. Without a delivery channel, channel and
 * DM grants never apply. `undefined` refuses without a reason. */
export async function mentionAuthority(
  event: EventData,
  owner: string,
  workflow?: WorkflowCheck,
  access?: AccessRead,
): Promise<MentionAuthority | MentionRefusal | undefined> {
  return (
    await verdict(event, owner, workflow, (author) =>
      collaborator(event, access, {}, true, author),
    )
  ).authority;
}

/** Whom a post carrying `GUEST_TAG` speaks for: the requester it names when
 * one of the owner's attested agents posted it; its own author when anyone
 * else did, since only the owner's agents may speak for someone; null when
 * the owner's agent tagged it ambiguously. Undefined without the tag. */
async function guestRequester(
  event: EventData,
  owner: string,
): Promise<string | null | undefined> {
  const tags = event.tags.filter((tag) => tag[0] === GUEST_TAG);
  if (!tags.length) return undefined;
  if ((await attestedOwner(event)) !== owner) return event.pubkey;
  const [tag, ...extra] = tags;
  const requester = tag?.[1];
  return !extra.length && tag?.length === 2 && requester && KEY.test(requester)
    ? requester
    : null;
}

/** The owner's verdict, delegated authority, or `other` for whom the event
 * speaks: its author, or the requester of an agent's restricted-session post,
 * which is never the owner's however it is attested. */
async function verdict(
  event: EventData,
  owner: string,
  workflow: WorkflowCheck | undefined,
  other: (author: string) => Verdict,
): Promise<Verdict & { author: string }> {
  const requester = await guestRequester(event, owner);
  if (requester === null)
    return {
      authority: undefined,
      reason: "not_allowed",
      author: event.pubkey,
    };
  if (requester !== undefined)
    return { ...other(requester), author: requester };
  const author = event.pubkey;
  if (author === owner || (await attestedOwner(event)) === owner)
    return { authority: "owner", reason: "owner", author };
  const creator = workflow && workflowOwner(event, workflow.authority);
  // A workflow's mention is the owner's or nobody's: a collaborator's
  // workflow never borrows the access policy.
  if (creator) {
    // Only a mention that names this agent reads profiles; the reason for
    // one that doesn't comes from those already read.
    const named = !!workflowMentionOwner(
      event,
      workflow.authority,
      workflow.agent,
    );
    const owned = await ownedCreator(creator, owner, workflow.profiles, named);
    if (!owned) return { authority: undefined, reason: "workflow", author };
    return {
      authority: named ? "owner" : "workflow",
      reason: "workflow",
      author,
    };
  }
  return { ...other(author), author };
}

/** Where a message reached the agent, as the grant reads it: a channel only
 * when the signed event's `h` tag is the channel it is delivered to and that
 * channel is known not to be a DM; a DM only when known to be one. */
function placeOf(
  event: EventData,
  agent: GateAgent,
  delivered: string | undefined,
): AccessPlace & { known: boolean } {
  const h = event.tags.find((tag) => tag[0] === "h")?.[1];
  let dm: boolean | undefined;
  try {
    dm = agent.dm?.(event);
  } catch {
    dm = undefined;
  }
  return {
    known: dm !== undefined,
    ...(dm === false && h !== undefined && h === delivered
      ? { channel: h }
      : {}),
    ...(dm === true ? { dm: true } : {}),
  };
}

/** Fail closed: only a signature-verified event, only while the live policy
 * grants `author` (whom the event speaks for) at this place, and only for a
 * harness with restricted sessions. An unreadable policy denies. */
function collaborator(
  event: EventData,
  access: AccessRead | undefined,
  place: AccessPlace,
  guests: boolean,
  author: string,
): Verdict {
  let policy: AgentAccess;
  try {
    policy = parseAccess(access?.());
  } catch {
    return { authority: undefined, reason: "policy_error" };
  }
  const { revision } = policy;
  const grant = accessGrant(policy, author, place);
  if (!grant) return { authority: undefined, reason: "not_allowed", revision };
  if (!hasEventProof(event))
    return { authority: undefined, reason: "unverified", grant, revision };
  if (!guests)
    return {
      authority: undefined,
      reason: "runtime_unsupported",
      grant,
      revision,
    };
  return { authority: "collaborator", reason: "collaborator", grant, revision };
}

/** One access decision, without the message's content. */
export type AccessAuditRecord = Readonly<{
  at: number;
  agent: string;
  author: string;
  source: "dm" | "channel_mention" | "unknown" | "queue";
  decision: "allowed" | "denied";
  reason: Reason | "revoked" | "queue_full";
  event: string;
  channel?: string;
  grant?: AccessGrant;
  revision?: number;
}>;

const audit = getLogger("agent-access");
let auditSink: ((record: AccessAuditRecord) => void) | undefined;
/** Where decisions are kept besides the console: the desktop host appends
 * them to its access log. Returns a function that removes it. */
export function setAccessAuditSink(sink: (record: AccessAuditRecord) => void) {
  auditSink = sink;
  return () => {
    if (auditSink === sink) auditSink = undefined;
  };
}

/** Records a decision, never failing the caller. */
export function auditAccess(record: Omit<AccessAuditRecord, "at">) {
  const full = { at: Math.floor(Date.now() / 1000), ...record };
  audit.info("mention", full);
  try {
    auditSink?.(full);
  } catch {
    // The log is evidence, not a gate: a failed write never changes a verdict.
  }
}

/** Per agent, the ids of events the gate admitted as a collaborator's. Keyed
 * by id, not by object, so a copied or read-back job is still recognized and
 * judged again; anything else waits for the gate where it starts. */
const guestAdmitted = new Map<string, string>();
const MAX_GUEST_ADMITTED = 4096;

/** The gate every harness runs before a mention starts a turn: the agent's
 * owner, delegated authority, or a collaborator under its live policy at the
 * channel the turn is delivered to. Each decision is audited without the
 * message's content. */
export async function admitMention(
  event: EventData,
  agent: GateAgent,
  workflow?: WorkflowCheck,
  delivered?: string,
): Promise<MentionAuthority | MentionRefusal | undefined> {
  const place = placeOf(event, agent, delivered);
  const decided = await verdict(event, agent.owner, workflow, (author) =>
    collaborator(event, agent.access, place, agent.guests === true, author),
  );
  if (decided.authority === "collaborator") {
    // Clearing only forgets: a forgotten mention is judged at its start.
    if (guestAdmitted.size >= MAX_GUEST_ADMITTED) guestAdmitted.clear();
    guestAdmitted.set(`${agent.key}:${event.id}`, decided.author);
  }
  const h = event.tags.find((tag) => tag[0] === "h")?.[1];
  auditAccess({
    agent: agent.key,
    author: decided.author,
    source: !place.known ? "unknown" : place.dm ? "dm" : "channel_mention",
    decision: admitted(decided.authority) ? "allowed" : "denied",
    reason: decided.reason,
    event: event.id,
    ...(h !== undefined && { channel: h }),
    ...(decided.grant !== undefined && { grant: decided.grant }),
    ...(decided.revision !== undefined && { revision: decided.revision }),
  });
  return decided.authority;
}

/** Whether a mention admitted earlier may still start. One the gate admitted
 * as a collaborator's, recognized by its id however the job was copied, is
 * judged again under the live policy at the channel it is delivered to: a
 * revoked person or channel drops it, and a copy without its signature proof
 * fails closed. Owner and delegated mentions, and any the gate has not
 * judged yet, are left to the gate where they start. */
export function stillAdmitted(
  event: EventData,
  agent: GateAgent,
  delivered?: string,
) {
  const author = guestAdmitted.get(`${agent.key}:${event.id}`);
  if (author === undefined) return true;
  const decided = collaborator(
    event,
    agent.access,
    placeOf(event, agent, delivered),
    agent.guests === true,
    author,
  );
  if (decided.authority === "collaborator") return true;
  const h = event.tags.find((tag) => tag[0] === "h")?.[1];
  auditAccess({
    agent: agent.key,
    author,
    source: "queue",
    decision: "denied",
    reason: "revoked",
    event: event.id,
    ...(h !== undefined && { channel: h }),
    ...(decided.revision !== undefined && { revision: decided.revision }),
  });
  return false;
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
