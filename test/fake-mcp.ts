// The least of an MCP server on standard input and output: Gortex's `read` and `search`, answering that they were asked.
import { createInterface } from "node:readline";

const tools = ["read", "search"].map((name) => ({
	name,
	description: name,
	inputSchema: { type: "object", properties: {}, additionalProperties: true },
}));

for await (const line of createInterface({ input: process.stdin })) {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) continue;
	const result =
		method === "initialize"
			? {
					protocolVersion: params.protocolVersion,
					capabilities: { tools: {} },
					serverInfo: { name: "gortex", version: "0" },
				}
			: method === "tools/list"
				? { tools }
				: method === "tools/call"
					? { content: [{ type: "text", text: `gortex ${params.name} ${JSON.stringify(params.arguments)}` }] }
					: {};
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}
