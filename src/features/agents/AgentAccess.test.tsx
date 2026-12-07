// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { npubEncode } from "nostr-tools/nip19";
import { afterEach, expect, it, vi } from "vitest";
import { AgentAccessSettings } from "./AgentAccess";
import { OWNER_ONLY } from "./access-policy";
import { abbreviatedPublicKey } from "../../shared/identity/public-key";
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

it("saves a pasted npub as a normalized key and drops removed people", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  render(<AgentAccessSettings agents={{ save }} agent={agent} />);

  await user.click(screen.getByRole("radio", { name: "People I choose" }));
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
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(save).toHaveBeenCalledWith(agent.key, {
    access: { mode: "allowlist", allowed: [friend] },
  });
  expect(await screen.findByText("Saved")).toBeVisible();
});

it("rejects text that is not a public key without saving", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => {});
  render(<AgentAccessSettings agents={{ save }} agent={agent} />);

  await user.click(screen.getByRole("radio", { name: "People I choose" }));
  await user.type(
    screen.getByRole("searchbox", { name: "Add people by name or public key" }),
    "npub1notakey{Enter}",
  );

  expect(screen.getByRole("alert")).toHaveTextContent("Not a Nostr public key");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
