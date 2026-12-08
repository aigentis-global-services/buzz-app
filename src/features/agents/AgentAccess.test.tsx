// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { npubEncode } from "nostr-tools/nip19";
import { afterEach, expect, it, vi } from "vitest";
import { AgentAccessSettings } from "./AgentAccess";
import { OWNER_ONLY } from "./access-policy";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";
import type { ChannelList, ChannelSummary } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import type { Agent } from "./service";

afterEach(cleanup);

const agent = {
  key: "a".repeat(64),
  pubkey: "a".repeat(64),
  name: "Ada",
  owner: "f".repeat(64),
  place: "here",
  access: OWNER_ONLY,
} as unknown as Agent;
const friend = "b".repeat(64);
const other = "c".repeat(64);

/** The owner's community connection, listing these channels. */
function sessionWith(channels: readonly ChannelSummary[]) {
  const list: ChannelList = { status: "ready", channels };
  const profiles = new Map();
  return {
    channels: {
      list: () => list,
      subscribeList: () => () => {},
      ensureList: () => {},
    },
    profiles: {
      subscribe: () => () => {},
      snapshot: () => profiles,
      ensure: async () => {},
    },
  } as unknown as RelaySession;
}

it("saves a pasted npub as a normalized key and drops removed people", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  render(<AgentAccessSettings agents={{ save }} agent={agent} guestTurns />);

  await user.click(
    screen.getByRole("radio", { name: "Me and people I choose" }),
  );
  expect(screen.getByText(/only you can send instructions/)).toBeVisible();
  const search = screen.getByRole("searchbox", {
    name: "Add people by name or public key",
  });
  await user.type(search, `${npubEncode(friend)}{Enter}`);
  await user.type(search, `${other.toUpperCase()}{Enter}`);
  await user.click(
    screen.getByRole("button", {
      name: `Remove ${abbreviatedPublicKey(other)}`,
    }),
  );
  expect(
    screen.getByText(/instructions are visible to the people you authorize/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(save).toHaveBeenCalledWith(agent.key, {
    access: { mode: "allowlist", allowed: [friend], dmFromAnyone: false },
  });
  expect(await screen.findByText("Saved")).toBeVisible();
});

it("rejects text that is not a public key without saving", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  render(<AgentAccessSettings agents={{ save }} agent={agent} guestTurns />);

  await user.click(
    screen.getByRole("radio", { name: "Me and people I choose" }),
  );
  await user.type(
    screen.getByRole("searchbox", { name: "Add people by name or public key" }),
    "npub1notakey{Enter}",
  );

  expect(screen.getByRole("alert")).toHaveTextContent("Not a Nostr public key");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("offers only the channels the agent is in and saves the chosen one", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  const session = sessionWith([
    {
      id: "design",
      name: "design",
      channelType: "stream",
      members: [agent.pubkey, friend],
    },
    { id: "ops", name: "ops", channelType: "stream", members: [friend] },
    {
      id: "dm-1",
      name: "Bea",
      channelType: "dm",
      members: [agent.pubkey, friend],
    },
  ]);
  render(
    <AgentAccessSettings
      agents={{ save }}
      agent={agent}
      session={session}
      guestTurns
    />,
  );

  await user.click(
    screen.getByRole("radio", { name: /Members of channels I choose/ }),
  );
  expect(screen.queryByRole("checkbox", { name: "#ops" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "#Bea" })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "#design" }));
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(save).toHaveBeenCalledWith(agent.key, {
    access: { mode: "channels", channels: ["design"], dmFromAnyone: false },
  });
});

it("warns about and saves answering DMs from anyone", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  render(<AgentAccessSettings agents={{ save }} agent={agent} guestTurns />);

  expect(
    screen.queryByText(/instructions are visible to the people you authorize/),
  ).toBeNull();
  await user.click(
    screen.getByRole("switch", { name: "Answer DMs from anyone" }),
  );
  expect(
    screen.getByText(/Anyone who can send this agent a direct message/),
  ).toBeVisible();
  expect(
    screen.getByText(/Don't put secrets, internal paths or customer data/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(save).toHaveBeenCalledWith(agent.key, {
    access: { mode: "owner_only", dmFromAnyone: true },
  });
});

it("keeps an agent whose type can't take guest turns owner only", () => {
  render(
    <AgentAccessSettings
      agents={{ save: vi.fn() }}
      agent={{ ...agent, access: { ...OWNER_ONLY, dmFromAnyone: true } }}
      guestTurns={false}
    />,
  );

  expect(screen.getByRole("radio", { name: "Only me" })).toBeChecked();
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect(screen.queryByRole("switch")).toBeNull();
  expect(
    screen.getByText(/only takes instructions from its owner/),
  ).toBeVisible();
});
