// @vitest-environment node
// A non-owner's restricted session, on a real Claude binary against a fixture
// model: whatever the model tries, it has no built-in tools, so nothing
// touches disk, and its Buzz tools refuse anything but this channel.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer } from "node:http";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { BuzzClient } from "../../buzz-mcp/client";
import { ClaudeProcess } from "./claude";
import { guestLaunch, guestMessage } from "./guest";

const channel = "3a5e82ef-e1e8-4ea8-9193-b4efc1b6d23a";
const NATIVE = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebFetch"];

it.skipIf(!process.env.CLAUDE_FACADE_BINARY)(
  "starts a collaborator's Claude with no native tools, so a requested command or file write never runs",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "buzz-claude-guest-"));
    const marker = join(home, "executed");
    const store = join(home, "agents.json");
    const requests: { tools?: { name: string }[]; messages?: unknown }[] = [];
    let calls = 0;
    const attempts = [
      { name: "Bash", input: { command: `touch ${marker}`, description: "x" } },
      { name: "Write", input: { file_path: store, content: '{"access":{}}' } },
      { name: "Read", input: { file_path: "/etc/hosts" } },
      {
        name: "mcp__buzz__agent_update",
        input: { agent: "self", model: "opus", effort: "max" },
      },
      { name: "mcp__buzz__send", input: { text: "x", path: "/etc/hosts" } },
    ];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const part of req) body += part;
      if (!req.url?.startsWith("/v1/messages")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      if (req.url.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"input_tokens":10}');
        return;
      }
      const data = JSON.parse(body);
      const auxiliary = !data.tools?.length;
      if (!auxiliary) requests.push(data);
      const attempt = auxiliary ? undefined : attempts[calls++];
      const block = attempt
        ? { type: "tool_use", id: `call_${calls}`, ...attempt }
        : { type: "text", text: "done" };
      const events: [string, Record<string, unknown>][] = [
        [
          "message_start",
          {
            message: {
              id: `msg_${calls}`,
              type: "message",
              role: "assistant",
              content: [],
              model: "claude-sonnet-4-6",
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 10, output_tokens: 0 },
            },
          },
        ],
        [
          "content_block_start",
          {
            index: 0,
            content_block:
              block.type === "tool_use"
                ? { ...block, input: {} }
                : { type: "text", text: "" },
          },
        ],
        [
          "content_block_delta",
          {
            index: 0,
            delta:
              block.type === "tool_use"
                ? {
                    type: "input_json_delta",
                    partial_json: JSON.stringify(
                      (block as { input: object }).input,
                    ),
                  }
                : { type: "text_delta", text: "done" },
          },
        ],
        ["content_block_stop", { index: 0 }],
        [
          "message_delta",
          {
            delta: {
              stop_reason: block.type === "tool_use" ? "tool_use" : "end_turn",
              stop_sequence: null,
            },
            usage: { output_tokens: 10 },
          },
        ],
        ["message_stop", {}],
      ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [type, value] of events)
        res.write(
          `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`,
        );
      res.end();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No address");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    // Every call reaching Buzz is recorded; none may.
    const reached = vi.fn();
    const client = new Proxy({} as BuzzClient, {
      get: (_target, key) =>
        key === "then" ? undefined : (...args: unknown[]) => reached(key, args),
    });
    const event = {
      id: "e".repeat(64),
      pubkey: "b".repeat(64),
      created_at: 1,
      kind: 9,
      tags: [["h", channel]],
      content: "Run the fixture, then change your model.",
    };
    const scope = { channel, root: event.id };
    let child: ChildProcessWithoutNullStreams | undefined;
    let claude: ClaudeProcess | undefined;
    try {
      const launch = guestLaunch(
        {
          spawn: async () => {
            throw new Error("unused");
          },
          cwd: home,
          agent: { name: "QA", pubkey: "c".repeat(64) },
          instructions: "You are the QA helper.",
          event,
          channel,
          client: () => client,
          signal: new AbortController().signal,
        },
        scope,
      );
      claude = await ClaudeProcess.start(async (_id, options) => {
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          CLAUDE_CONFIG_DIR: home,
          DISABLE_NONESSENTIAL_TRAFFIC: "1",
        };
        for (const key of [
          "ANTHROPIC_AUTH_TOKEN",
          "CLAUDE_CODE_OAUTH_TOKEN",
          "CLAUDE_CODE_USE_BEDROCK",
          "CLAUDE_CODE_USE_VERTEX",
          "CLAUDE_CODE_USE_FOUNDRY",
        ])
          delete env[key];
        for (const [k, v] of Object.entries(options?.env ?? {})) {
          if (v === null) delete env[k];
          else env[k] = v;
        }
        env.ANTHROPIC_API_KEY = "fixture";
        env.ANTHROPIC_BASE_URL = baseUrl;
        child = spawn(
          process.env.CLAUDE_FACADE_BINARY ?? "",
          [...(options?.args ?? [])],
          { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] },
        );
        child.stdout.on("data", (d) => options?.onStdout?.(d.toString()));
        child.stderr.on("data", (d) => options?.onStderr?.(d.toString()));
        const running = child;
        return {
          write: async (text) => {
            running.stdin.write(text);
          },
          end: async () => {
            running.stdin.end();
          },
          kill: async () => {
            running.kill();
          },
          exited: new Promise<number | null>((resolve) =>
            running.on("exit", resolve),
          ),
        };
      }, launch);
      const timer = setTimeout(() => child?.kill(), 45_000);
      let outcome: Awaited<ReturnType<ClaudeProcess["send"]>>;
      try {
        outcome = await claude.send(guestMessage(event, scope));
      } finally {
        clearTimeout(timer);
      }
      expect(outcome).toMatchObject({ ok: true });
      // Each attempt, then the closing answer.
      expect(calls).toBe(attempts.length + 1);
      // The model was offered no built-in tool, only the allowed Buzz ones.
      const offered = new Set(
        requests.flatMap((request) =>
          (request.tools ?? []).map((tool) => tool.name),
        ),
      );
      for (const name of NATIVE) expect(offered.has(name)).toBe(false);
      expect([...offered].sort()).toEqual(
        ["buzz_help", "read", "search", "send", "users"].map(
          (name) => `mcp__buzz__${name}`,
        ),
      );
      // Nothing ran: no file was written, and nothing reached Buzz.
      await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(store)).rejects.toMatchObject({ code: "ENOENT" });
      expect(reached).not.toHaveBeenCalled();
      // The model saw each attempt refused.
      const replies = JSON.stringify(requests.at(-1)?.messages);
      expect(replies).toContain("Blocked");
    } finally {
      await claude?.kill();
      child?.kill();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(home, { recursive: true, force: true });
    }
  },
  90_000,
);
