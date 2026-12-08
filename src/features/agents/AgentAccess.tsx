// Who besides its owner may send one of the owner's local agents instructions.
// Shown only for an agent that runs here; tabs.tsx decides that.
import {
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { RelaySession } from "../relay/session";
import type { ChannelList, Profile } from "../relay/contracts";
import { useMemberSearch } from "../../bundled/channels/useMemberSearch";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { Button } from "../../shared/design-system/ui/Button";
import { Checkbox } from "../../shared/design-system/ui/Checkbox";
import { Field } from "../../shared/design-system/ui/Field";
import { InlineHeader } from "../../shared/design-system/ui/Header";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { Radio, RadioGroup } from "../../shared/design-system/ui/RadioGroup";
import { SearchField } from "../../shared/design-system/ui/SearchField";
import { Switch } from "../../shared/design-system/ui/Switch";
import { XIcon } from "../../shared/design-system/icons";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";
import {
  MAX_ALLOWED,
  normalizePubkey,
  type AccessEdit,
  type AgentAccess,
  type AgentAccessMode,
} from "./access-policy";
import { AgentSaveButton } from "./AgentSaveButton";
import type { Agent, Agents } from "./service";

const noProfiles: ReadonlyMap<string, Profile> = new Map();
const noSubscribe = () => () => {};
const noChannels: ChannelList = { status: "idle", channels: [] };

type Policy = Readonly<{
  mode: AgentAccessMode;
  allowed: readonly string[];
  channels: readonly string[];
  dmFromAnyone: boolean;
}>;

const copy = ({ mode, allowed, channels, dmFromAnyone }: Policy): Policy => ({
  mode,
  allowed,
  channels,
  dmFromAnyone,
});

/** The policy a draft saves as: sorted, and owner only with nobody added. */
function effective({ mode, allowed, channels, dmFromAnyone }: Policy): Policy {
  const keys = [...allowed].sort();
  const ids = [...channels].sort();
  if (mode === "allowlist" && keys.length)
    return { mode, allowed: keys, channels: [], dmFromAnyone };
  if (mode === "channels" && ids.length)
    return { mode, allowed: [], channels: ids, dmFromAnyone };
  return { mode: "owner_only", allowed: [], channels: [], dmFromAnyone };
}

/** The edit a saved-as policy sends: only the list its mode uses. */
function accessEdit({ mode, allowed, channels, dmFromAnyone }: Policy) {
  const edit: AccessEdit =
    mode === "allowlist"
      ? { mode, allowed, dmFromAnyone }
      : mode === "channels"
        ? { mode, channels, dmFromAnyone }
        : { mode, dmFromAnyone };
  return edit;
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((entry, i) => entry === b[i]);

const samePolicy = (a: Policy, b: Policy) =>
  a.mode === b.mode &&
  a.dmFromAnyone === b.dmFromAnyone &&
  sameList(a.allowed, b.allowed) &&
  sameList(a.channels, b.channels);

export function AgentAccessSettings({
  guestTurns,
  ...props
}: {
  agents: Pick<Agents, "save">;
  agent: Agent;
  /** Searches the community for people to add and lists the agent's
   * channels; without it, keys are pasted and no channels are offered. */
  session?: RelaySession | undefined;
  /** Whether the agent's type runs turns for anyone but its owner. Without
   * it, only the owner's instructions run, whatever the policy says. */
  guestTurns: boolean;
}) {
  return guestTurns ? <AccessEditor {...props} /> : <OwnerOnlyAccess />;
}

function OwnerOnlyAccess() {
  return (
    <div className="grid gap-4">
      <InlineHeader title="Who can send instructions" />
      <Field
        label="Who can send instructions"
        labelVisibility="hidden"
        nativeLabel={false}
      >
        <RadioGroup
          aria-label="Who can send instructions"
          value="owner_only"
          disabled
        >
          <Radio value="owner_only" variant="card" label="Only me" />
        </RadioGroup>
      </Field>
      <p role="note" className="text-body-sm text-subtle">
        This agent type only takes instructions from its owner.
      </p>
    </div>
  );
}

function AccessEditor({
  agents,
  agent,
  session,
}: {
  agents: Pick<Agents, "save">;
  agent: Agent;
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
  const [channelError, setChannelError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [picked, setPicked] =
    useState<ReadonlyMap<string, Profile>>(noProfiles);
  const next = effective(draft);
  // Follow a policy saved elsewhere while nothing here is unsaved.
  if (basis !== current) {
    const clean = samePolicy(next, effective(committed ?? basis));
    setBasis(current);
    setCommitted(undefined);
    if (clean && !saving) setDraft(copy(current));
  }
  const saved = committed ?? current;
  const dirty = !samePolicy(next, effective(saved));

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
  const toggleChannel = (id: string, on: boolean) => {
    setChannelError("");
    if (!on)
      return edit({
        ...draft,
        channels: draft.channels.filter((item) => item !== id),
      });
    if (draft.channels.includes(id)) return;
    if (draft.channels.length >= MAX_ALLOWED) {
      setChannelError(`You can choose at most ${MAX_ALLOWED} channels.`);
      return;
    }
    edit({ ...draft, channels: [...draft.channels, id] });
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
      await agents.save(agent.key, { access: accessEdit(next) });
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
          <Radio
            value="allowlist"
            variant="card"
            label="Me and people I choose"
          />
          <Radio
            value="channels"
            variant="card"
            label="Members of channels I choose"
            description="Members of a chosen channel can ask the agent for work only inside that channel."
          />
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
      {draft.mode === "channels" && (
        <ChannelPicker
          session={session}
          agentPubkey={agent.pubkey}
          chosen={draft.channels}
          disabled={saving}
          error={channelError}
          onToggle={toggleChannel}
        />
      )}
      <Switch
        label="Answer DMs from anyone"
        checked={draft.dmFromAnyone}
        disabled={saving}
        onCheckedChange={(checked) => edit({ ...draft, dmFromAnyone: checked })}
      />
      {draft.dmFromAnyone && (
        <p role="note" className="text-body-sm text-danger">
          Anyone who can send this agent a direct message can ask it for work.
        </p>
      )}
      {(draft.mode !== "owner_only" || draft.dmFromAnyone) && (
        <p role="note" className="text-body-sm text-subtle">
          The agent's instructions are visible to the people you authorize.
          Don't put secrets, internal paths or customer data in the
          instructions. When someone you authorize asks for something, the agent
          can only read and reply in the channel or DM where they asked; it
          can't run commands, read files, use its memory or change its settings
          for them.
        </p>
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

function ChannelPicker({
  session,
  agentPubkey,
  chosen,
  disabled,
  error,
  onToggle,
}: {
  session: RelaySession | undefined;
  agentPubkey: string;
  chosen: readonly string[];
  disabled: boolean;
  error: string;
  onToggle(id: string, on: boolean): void;
}) {
  const queries = session?.channels;
  useEffect(() => queries?.ensureList(), [queries]);
  const list = useSyncExternalStore(
    queries?.subscribeList ?? noSubscribe,
    () => queries?.list() ?? noChannels,
    () => noChannels,
  );
  // Channels, not DMs or Solo chats, whose signed roster lists the agent.
  // A chosen channel stays listed after the agent leaves it, to be removed.
  const options = useMemo(() => {
    const names = new Map(list.channels.map(({ id, name }) => [id, name]));
    const member = list.channels
      .filter(
        (item) =>
          !item.huddle &&
          !item.archived &&
          !item.metadataPending &&
          (item.channelType === "stream" || item.channelType === "forum") &&
          !!item.members?.includes(agentPubkey),
      )
      .map(({ id, name }) => ({ id, name }));
    const listed = new Set(member.map(({ id }) => id));
    const rest = chosen
      .filter((id) => !listed.has(id))
      .map((id) => ({ id, name: names.get(id) ?? id }));
    return [...member, ...rest].sort((a, b) => a.name.localeCompare(b.name));
  }, [list, agentPubkey, chosen]);
  return (
    <>
      {options.length ? (
        <ul aria-label="Channels" className="grid gap-2">
          {options.map(({ id, name }) => (
            <li key={id}>
              <Checkbox
                label={`#${name}`}
                checked={chosen.includes(id)}
                disabled={disabled}
                onCheckedChange={(checked) => onToggle(id, checked)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="text-body-sm text-subtle">
          {session
            ? "This agent isn't in any channels yet. Add it to a channel first."
            : "Connect to the community to choose channels."}
        </p>
      )}
      {error && (
        <p role="alert" className="buzz-field-error">
          {error}
        </p>
      )}
      {!chosen.length && options.length > 0 && (
        <p role="status" className="text-body-sm text-subtle">
          No channel chosen yet: only you can send instructions.
        </p>
      )}
    </>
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
