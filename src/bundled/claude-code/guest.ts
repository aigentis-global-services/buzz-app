// A non-owner's turn: someone the owner's access policy let in asks the agent
// for something. It never joins the owner's sessions. Each turn starts its own
// Claude with no built-in tools, no settings, hooks, plugins, skills or other
// MCP servers, no memory and no workspace context: only the agent's
// instructions and the Buzz tools held to the turn's channel.
import { respondAsGuest, type GuestScope } from "../../buzz-mcp/guest";
import type { ClientSource } from "../../buzz-mcp/session-tools";
import trustGuest from "../../features/agent-harness/sections/trust.guest.md?raw";
import type { EventData } from "../../features/relay/events";
import { threadReference } from "../../features/relay/thread-reference";
import { type ClaudeLaunch, ClaudeProcess, type Spawn } from "./claude";

export type GuestTurn = Readonly<{
  spawn: Spawn;
  /** Where the process starts. It reads nothing there: no CLAUDE.md, no
   * settings and no file tools. */
  cwd: string;
  /** The agent's configured model, never a pick from the message. */
  model?: string;
  agent: Readonly<{ name: string; pubkey: string }>;
  /** The owner's `<agent-instructions>`, which the requester can read. */
  instructions: string;
  event: EventData;
  /** The channel the turn was admitted in and is delivered to. */
  channel: string;
  /** The Buzz client its tools act through; the allowlist decides which. */
  client: ClientSource;
  signal: AbortSignal;
}>;

/** Where a non-owner's Claude starts: no folder of the owner's, whose path
 * Claude would tell the model. */
export const GUEST_CWD = "/";

/** The conversation a non-owner's turn answers in: its channel, and the
 * thread of the message that asked. */
export const guestScope = (event: EventData, channel: string): GuestScope => ({
  channel,
  root: threadReference(event)?.rootId ?? event.id,
});

/** The system prompt: who the agent is, its instructions, and the guest
 * trust rules. No memory, canvas, team, notes or other conversations. */
export function guestSystemPrompt(
  agent: GuestTurn["agent"],
  instructions: string,
) {
  return [
    `You are ${agent.name} (pubkey ${agent.pubkey}), an agent in Buzz, a messaging app where people and agents work together.`,
    instructions.trim()
      ? `<agent-instructions>\n${instructions.trim()}\n</agent-instructions>`
      : "",
    `## Trust\n\n${trustGuest.trim()}`,
    "## Replying\n\nAnswer with the `send` tool, which posts in this thread; set `final: true` on your last message. Use `read` to see the rest of this thread or channel. Reply in the language the requester writes in.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The turn's one message: where it is and what was asked, as data. */
export function guestMessage(event: EventData, scope: GuestScope) {
  const { id, pubkey, created_at, kind, tags, content } = event;
  return [
    `<context>\nChannel: ${scope.channel}\nThread root: ${scope.root}\nRequester pubkey: ${pubkey}\nThe requester is not your owner.\n</context>`,
    `<buzz-event>\n${JSON.stringify({ id, pubkey, created_at, kind, tags, content })}\n</buzz-event>`,
  ].join("\n\n");
}

/** How a non-owner's Claude starts. */
export function guestLaunch(turn: GuestTurn): ClaudeLaunch {
  const scope = guestScope(turn.event, turn.channel);
  return {
    guest: true,
    cwd: turn.cwd,
    ...(turn.model ? { model: turn.model } : {}),
    systemPrompt: guestSystemPrompt(turn.agent, turn.instructions),
    tools: async (_conversation, message) =>
      respondAsGuest(turn.client, scope, message),
  };
}

/** Runs one non-owner turn in a Claude of its own, stopped when it ends or
 * `signal` aborts. */
export async function runGuestTurn(
  turn: GuestTurn,
): Promise<Readonly<{ ok: boolean; error?: string }>> {
  turn.signal.throwIfAborted();
  const claude = await ClaudeProcess.start(turn.spawn, guestLaunch(turn));
  const stop = () => void claude.kill();
  turn.signal.addEventListener("abort", stop, { once: true });
  try {
    const settled = await claude.send(
      guestMessage(turn.event, guestScope(turn.event, turn.channel)),
    );
    if (settled.ok) return { ok: true };
    return { ok: false, error: settled.error ?? "Claude stopped" };
  } finally {
    turn.signal.removeEventListener("abort", stop);
    await claude.kill();
  }
}
