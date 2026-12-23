import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { McpProcessPool, type McpToolSet } from "../mcp/pool.js";
import { processMessage } from "./router.js";

// The tests start the published starkfi package the way the bot does, so they need the npm registry.
// They need no keys and send no transactions: the answers of the model are written down here.

const dataDir = await mkdtemp(join(tmpdir(), "starkfi-bot-"));
// If a user's directory ever stops reaching the process, it must not change your own settings.
process.env.HOME = dataDir;
const pool = new McpProcessPool(dataDir, "npx", ["-y", "starkfi@latest", "mcp-start"]);

after(async () => {
	await pool.shutdown();
	await rm(dataDir, { recursive: true, force: true });
});

/** One answer of the Anthropic API, as it streams it. */
function answer(stopReason: string, block: object, delta: object): Response {
	const message = {
		id: "msg_test",
		type: "message",
		role: "assistant",
		model: "test",
		content: [],
		stop_reason: null,
		stop_sequence: null,
		usage: { input_tokens: 1, output_tokens: 1 },
	};
	const events = [
		{ type: "message_start", message },
		{ type: "content_block_start", index: 0, content_block: block },
		{ type: "content_block_delta", index: 0, delta },
		{ type: "content_block_stop", index: 0 },
		{
			type: "message_delta",
			delta: { stop_reason: stopReason, stop_sequence: null },
			usage: { output_tokens: 1 },
		},
		{ type: "message_stop" },
	];
	const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
	return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

async function callTool(tools: McpToolSet, name: string, input: object): Promise<string> {
	const options = { toolCallId: "call_test", messages: [], context: {} };
	const result = await tools[name].execute(input, options);
	return JSON.stringify(result);
}

test("a message goes to the model, through a StarkFi tool, and back to the chat", async (t) => {
	const { tools } = await pool.getClient("1");

	// StarkFi refuses this amount itself, so the answer does not depend on prices or the network.
	const input = JSON.stringify({ amount: "abc", from_token: "ETH", to_token: "USDC" });
	const answers = [
		answer(
			"tool_use",
			{ type: "tool_use", id: "toolu_test", name: "get_swap_quote", input: {} },
			{ type: "input_json_delta", partial_json: input }
		),
		answer(
			"end_turn",
			{ type: "text", text: "" },
			{ type: "text_delta", text: "Not an amount." }
		),
	];
	const requests: { tools: object[]; messages: object[] }[] = [];
	t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
		requests.push(JSON.parse(init.body));
		return answers[requests.length - 1];
	});

	const labels: string[] = [];
	const result = await processMessage({
		provider: "claude",
		apiKey: "test",
		modelName: "test",
		history: [],
		userMessage: "What do I get for abc ETH in USDC?",
		tools,
		onStatusUpdate: (label) => labels.push(label),
	});
	let text = "";
	for await (const part of result.textStream) text += part;

	assert.equal(text, "Not an amount.");
	assert.deepEqual(labels, ["Fetching swap quote"]);
	assert.equal(requests.length, 2);
	assert.equal(requests[0].tools.length, Object.keys(tools).length);
	assert.match(JSON.stringify(requests[1].messages.at(-1)), /INVALID_AMOUNT/);
	const history = await result.getFinalHistory();
	assert.deepEqual(
		history.map(({ role }) => role),
		["user", "assistant"]
	);
});

test("every user gets a StarkFi process and a home directory of their own", async () => {
	const first = await pool.getClient("1");
	const second = await pool.getClient("2");
	assert.notEqual(first.client, second.client);
	assert.equal((await pool.getClient("1")).client, first.client);

	await callTool(first.tools, "config_action", { action: "set-gas-token", value: "USDC" });
	assert.match(await callTool(first.tools, "config_action", { action: "list" }), /USDC/);
	assert.doesNotMatch(await callTool(second.tools, "config_action", { action: "list" }), /USDC/);
});
