// Who besides its owner may send one of the owner's local agents instructions.
// Shown only for an agent that runs here; tabs.tsx decides that.
import {
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { RelaySession } from "../relay/session";
import type { Profile } from "../relay/contracts";
import { useMemberSearch } from "../../bundled/channels/useMemberSearch";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { Button } from "../../shared/design-system/ui/Button";
import { Field } from "../../shared/design-system/ui/Field";
import { InlineHeader } from "../../shared/design-system/ui/Header";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { Radio, RadioGroup } from "../../shared/design-system/ui/RadioGroup";
import { SearchField } from "../../shared/design-system/ui/SearchField";
import { XIcon } from "../../shared/design-system/icons";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";
import {
  MAX_ALLOWED,
  normalizePubkey,
  type AgentAccess,
  type AgentAccessMode,
} from "./access-policy";
import { AgentSaveButton } from "./AgentSaveButton";
import type { Agent, Agents } from "./service";

const noProfiles: ReadonlyMap<string, Profile> = new Map();
const noSubscribe = () => () => {};

type Policy = Readonly<{ mode: AgentAccessMode; allowed: readonly string[] }>;

const copy = ({ mode, allowed }: Policy): Policy => ({ mode, allowed });

/** The policy a draft saves as: sorted, and owner only with nobody added. */
function effective({ mode, allowed }: Policy): Policy {
  const keys = [...allowed].sort();
  return mode === "allowlist" && keys.length
    ? { mode, allowed: keys }
    : { mode: "owner_only", allowed: [] };
}

const samePolicy = (a: Policy, b: Policy) =>
  a.mode === b.mode &&
  a.allowed.length === b.allowed.length &&
  a.allowed.every((key, i) => key === b.allowed[i]);

export function AgentAccessSettings({
  agents,
  agent,
  session,
}: {
  agents: Pick<Agents, "save">;
  agent: Agent;
  /** Searches the community for people to add; without it, keys are pasted. */
  session?: RelaySession | undefined;
}) {
  const current: AgentAccess = agent.access;
  const form = useId();
  const [draft, setDraft] = useState<Policy>(() => copy(current));
  const [basis, setBasis] = useState(current);
  // What this editor last saved, until the agent's own policy catches up.
  const [committed, setCommitted] = useState<Policy>();
  const [query, setQuery] = useState("");
  const [inputError, setInputError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [picked, setPicked] =
    useState<ReadonlyMap<string, Profile>>(noProfiles);
  const next = effective(draft);
  // Follow a policy saved elsewhere while nothing here is unsaved.
  if (basis !== current) {
    const clean = samePolicy(next, committed ?? basis);
    setBasis(current);
    setCommitted(undefined);
    if (clean && !saving) setDraft(copy(current));
  }
  const saved = committed ?? current;
  const dirty = !samePolicy(next, saved);

  const profiles = useSyncExternalStore(
    session?.profiles.subscribe ?? noSubscribe,
    () => session?.profiles.snapshot() ?? noProfiles,
    () => noProfiles,
  );
  const listed = draft.allowed.join(":");
  useEffect(() => {
    if (session && listed) void session.profiles.ensure(listed.split(":"));
  }, [session, listed]);
  const nameOf = (key: string) => {
    const profile = profiles.get(key) ?? picked.get(key);
    return profile && !profile.nameIsFallback
      ? profile.name
      : (abbreviatedPublicKey(key) ?? key);
  };

  const edit = (next: typeof draft) => {
    setDraft(next);
    setDone(false);
    setSaveError("");
  };
  const add = (key: string, profile?: Profile) => {
    setInputError("");
    if (key === agent.owner.toLowerCase()) {
      setInputError(
        "You can always send instructions; no need to add yourself.",
      );
      return;
    }
    if (key === agent.pubkey) {
      setInputError("An agent can't be added to its own list.");
      return;
    }
    if (!draft.allowed.includes(key)) {
      if (draft.allowed.length >= MAX_ALLOWED) {
        setInputError(`You can add at most ${MAX_ALLOWED} people.`);
        return;
      }
      edit({ ...draft, allowed: [...draft.allowed, key] });
    }
    if (profile) setPicked((old) => new Map(old).set(key, profile));
    setQuery("");
  };
  const addTyped = () => {
    const key = normalizePubkey(query);
    if (key) return add(key);
    setInputError(
      "Not a Nostr public key. Paste a full npub or hex key, or choose someone from the results.",
    );
  };
  const save = async () => {
    setSaving(true);
    setSaveError("");
    try {
      await agents.save(agent.key, { access: next });
      setCommitted(next);
      setDraft(next);
      setDone(true);
    } catch (reason) {
      setSaveError(String(reason instanceof Error ? reason.message : reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      id={form}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !saving) void save();
      }}
    >
      <InlineHeader title="Who can send instructions" />
      <Field
        label="Who can send instructions"
        labelVisibility="hidden"
        nativeLabel={false}
      >
        <RadioGroup
          aria-label="Who can send instructions"
          value={draft.mode}
          disabled={saving}
          onValueChange={(value) =>
            edit({ ...draft, mode: value as AgentAccessMode })
          }
        >
          <Radio value="owner_only" variant="card" label="Only me" />
          <Radio value="allowlist" variant="card" label="People I choose" />
        </RadioGroup>
      </Field>
      {draft.mode === "allowlist" && (
        <>
          <p className="text-body-sm text-subtle">
            People you add can make this agent act with its tools and access,
            such as files, terminal and connected accounts. Its tool permissions
            and approvals still apply. Only add people you trust.
          </p>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <SearchField
                label="Add people by name or public key"
                placeholder={
                  session ? "Search people or paste an npub" : "Paste an npub"
                }
                value={query}
                disabled={saving}
                error={inputError || undefined}
                onValueChange={(value) => {
                  setQuery(value);
                  setInputError("");
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addTyped();
                }}
              />
            </div>
            <Button
              type="button"
              disabled={saving || !query.trim()}
              onClick={addTyped}
            >
              Add
            </Button>
          </div>
          {session && (
            <SearchResults
              session={session}
              query={query}
              exclude={[...draft.allowed, agent.owner, agent.pubkey]}
              onAdd={add}
            />
          )}
          {draft.allowed.length ? (
            <ul
              aria-label="People who can send instructions"
              className="grid gap-2"
            >
              {draft.allowed.map((key) => (
                <PersonRow
                  key={key}
                  pubkey={key}
                  name={nameOf(key)}
                  picture={(profiles.get(key) ?? picked.get(key))?.picture}
                  action={
                    <IconButton
                      aria-label={`Remove ${nameOf(key)}`}
                      title="Remove"
                      icon={<XIcon size={16} aria-hidden="true" />}
                      disabled={saving}
                      onClick={() =>
                        edit({
                          ...draft,
                          allowed: draft.allowed.filter((k) => k !== key),
                        })
                      }
                    />
                  }
                />
              ))}
            </ul>
          ) : (
            <p role="status" className="text-body-sm text-subtle">
              No one added yet: only you can send instructions.
            </p>
          )}
        </>
      )}
      {saveError && (
        <p role="alert" className="buzz-field-error">
          {saveError}
        </p>
      )}
      {done && !dirty && (
        <p role="status" className="text-body-sm text-subtle">
          Saved
        </p>
      )}
      <div className="flex items-center gap-2">
        {dirty && (
          <Button
            type="button"
            variant="subtle"
            disabled={saving}
            onClick={() => {
              setDraft(copy(saved));
              setQuery("");
              setInputError("");
              setSaveError("");
            }}
          >
            Cancel
          </Button>
        )}
        <AgentSaveButton
          form={form}
          saving={saving}
          disabled={!dirty || saving}
          dirty={dirty}
        />
      </div>
    </form>
  );
}

function SearchResults({
  session,
  query,
  exclude,
  onAdd,
}: {
  session: RelaySession;
  query: string;
  exclude: readonly string[];
  onAdd(pubkey: string, profile: Profile): void;
}) {
  const search = useMemberSearch(session, query, true);
  const people = search.people.filter(
    (person) => !exclude.includes(person.pubkey),
  );
  if (search.error)
    return (
      <p role="alert" className="buzz-field-error">
        {search.error}
      </p>
    );
  if (search.loading)
    return (
      <p role="status" className="text-body-sm text-subtle">
        Searching…
      </p>
    );
  if (!people.length) return null;
  return (
    <ul aria-label="Search results" className="grid gap-2">
      {people.map(({ pubkey, ...profile }) => (
        <PersonRow
          key={pubkey}
          pubkey={pubkey}
          name={profile.name}
          picture={profile.picture}
          action={
            <Button
              type="button"
              size="xs"
              aria-label={`Add ${profile.name}`}
              onClick={() => onAdd(pubkey, profile)}
            >
              Add
            </Button>
          }
        />
      ))}
    </ul>
  );
}

function PersonRow({
  pubkey,
  name,
  picture,
  action,
}: {
  pubkey: string;
  name: string;
  picture: string | undefined;
  action: ReactNode;
}) {
  const key = abbreviatedPublicKey(pubkey);
  return (
    <li className="flex min-w-0 items-center gap-3">
      <Avatar
        src={picture}
        alt=""
        fallback={name}
        size="small"
        shape="circle"
      />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-body-sm">{name}</span>
        {key && key !== name && (
          <span className="truncate text-caption text-subtle">{key}</span>
        )}
      </span>
      {action}
    </li>
  );
}
