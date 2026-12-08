// The Buzz tools a non-owner's restricted session may call: talk and read in
// the one channel its turn was admitted in, and nothing else. Every other
// tool, a plugin's included, is refused by default, so a tool added later
// stays out until it is listed here.
import { GUEST_TAG } from "../features/agents/access-policy";
import type { BuzzClient, Context } from "./client";
import type { ClientSource } from "./session-tools";
import { errorText, respond } from "./rpc";

/** The conversation a non-owner's turn was admitted in. */
export type GuestScope = Readonly<{ channel: string; root?: string }>;

type Rule = Readonly<{
  /** The arguments it may pass; any other refuses the call. */
  keys: readonly string[];
  /** Why these arguments leave the turn's channel, if they do. */
  outside?: (
    args: Readonly<Record<string, unknown>>,
    scope: GuestScope,
  ) => string | undefined;
}>;

const sameChannel =
  (key: string, required = false) =>
  (args: Readonly<Record<string, unknown>>, scope: GuestScope) => {
    const value = args[key];
    if (value === undefined)
      return required ? `${key} must be this channel` : undefined;
    return value === scope.channel ? undefined : `${key} must be this channel`;
  };

/** The allowlist: each tool, the arguments it may take, and how they are
 * held to the turn's channel. No file paths or attachments, no replies to
 * other messages, no other channels, DMs, memory, media or canvases. */
export const GUEST_TOOLS: Readonly<Record<string, Rule>> = Object.freeze({
  send: {
    keys: ["text", "channel", "audience", "request", "final"],
    outside: sameChannel("channel"),
  },
  read: {
    keys: ["channel", "author", "since", "before", "before_id", "limit"],
    outside: sameChannel("channel"),
  },
  search: {
    keys: ["q", "in", "from", "after", "before", "sort", "limit", "page"],
    outside: sameChannel("in", true),
  },
  users: { keys: ["ids", "q", "include_archived"] },
  buzz_help: { keys: [] },
});

/** The client a non-owner's session posts through: its messages notify no
 * one (no `p` tags, no `@Name` resolution) and each carries `GUEST_TAG`
 * naming the requester, so no other agent of the owner takes it for the
 * owner's. The tag is added here, never by the model. */
export function guestClient(base: BuzzClient, requester: string): BuzzClient {
  // Everything else is the base client's, looked up on it as before.
  const client: BuzzClient = Object.create(base);
  return Object.assign(client, {
    mentionless: true as const,
    publish: (
      event: Parameters<BuzzClient["publish"]>[0],
      options?: Parameters<BuzzClient["publish"]>[1],
    ) =>
      base.publish(
        {
          ...event,
          tags: [
            ...event.tags.filter(
              (tag) => tag[0] !== "p" && tag[0] !== GUEST_TAG,
            ),
            [GUEST_TAG, requester],
          ],
        },
        options,
      ),
  });
}

/** Why a non-owner's session may not make this call, or undefined. */
export function guestRefusal(
  name: string,
  args: Readonly<Record<string, unknown>>,
  scope: GuestScope,
): string | undefined {
  const rule = Object.hasOwn(GUEST_TOOLS, name) ? GUEST_TOOLS[name] : undefined;
  if (!rule) return `${name} is not available`;
  const extra = Object.keys(args).find((key) => !rule.keys.includes(key));
  if (extra !== undefined) return `${name} cannot take ${extra}`;
  return rule.outside?.(args, scope);
}

const REFUSED =
  "Blocked: you are answering someone the agent's owner authorized, not the owner. In this conversation you can only read and post in this channel; you have no files, commands, memory or settings.";

/** The context a non-owner's session works in: its channel and thread only. */
export const guestContext = (scope: GuestScope): Context => ({
  channel: scope.channel,
  ...(scope.root ? { root: scope.root } : { topLevel: true }),
});

/** Answers one JSON-RPC message for a non-owner's restricted session: lists
 * only the allowed tools, without the arguments they may not take, each
 * loaded up front (the session has no tool search), and refuses any other
 * call before it reaches the client. */
export async function respondAsGuest(
  source: ClientSource,
  scope: GuestScope,
  input: unknown,
) {
  const context = guestContext(scope);
  const { id, method, params } = (input ?? {}) as {
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  if (method === "tools/call" && id !== undefined && id !== null) {
    const name = String(params?.name);
    const args = params?.arguments ?? {};
    const refused =
      typeof args !== "object" || args === null || Array.isArray(args)
        ? "arguments must be an object."
        : guestRefusal(name, args as Record<string, unknown>, scope);
    if (refused !== undefined)
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `${REFUSED} (${refused})` }],
          isError: true,
        },
      };
  }
  try {
    const reply = (await respond(source, context, input, [], {
      tool: ({ load: _, ...tool }) => tool,
    })) as { result?: { tools?: unknown } } & Record<string, unknown>;
    if (method !== "tools/list" || !Array.isArray(reply.result?.tools))
      return reply;
    const tools = (
      reply.result.tools as {
        name: string;
        inputSchema?: {
          properties?: Record<string, unknown>;
          required?: string[];
        };
      }[]
    )
      .filter((tool) => Object.hasOwn(GUEST_TOOLS, tool.name))
      .map((tool) => {
        const keys = GUEST_TOOLS[tool.name]?.keys ?? [];
        const properties = Object.fromEntries(
          Object.entries(tool.inputSchema?.properties ?? {}).filter(([key]) =>
            keys.includes(key),
          ),
        );
        return {
          ...tool,
          inputSchema: {
            ...tool.inputSchema,
            properties,
            ...(tool.inputSchema?.required && {
              required: tool.inputSchema.required.filter((key) =>
                keys.includes(key),
              ),
            }),
          },
          _meta: { "anthropic/alwaysLoad": true },
        };
      });
    return { ...reply, result: { ...reply.result, tools } };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id: id ?? 0,
      error: { code: -32603, message: errorText(error) },
    };
  }
}
