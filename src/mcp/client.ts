import { requestUrl } from 'obsidian';

export interface McpServerConfig {
	id: string;
	name: string;
	url: string;
	apiKey?: string;
	enabled: boolean;
}

export interface McpTool {
	serverId: string;
	serverName: string;
	name: string;
	description?: string;
	inputSchema?: Record<string, unknown>;
}

interface JsonRpcResponse<T = unknown> {
	jsonrpc: '2.0';
	id?: number | string | null;
	result?: T;
	error?: { code: number; message: string; data?: unknown };
}

function normalizeUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

async function rpcCall<T>(
	server: McpServerConfig,
	method: string,
	params?: Record<string, unknown>,
	id = 1
): Promise<T> {
	const url = normalizeUrl(server.url);
	if (!url) throw new Error(`MCP server "${server.name}" has an empty URL.`);

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		Accept: 'application/json, text/event-stream',
	};
	if (server.apiKey?.trim()) {
		headers['Authorization'] = `Bearer ${server.apiKey.trim()}`;
	}

	const res = await requestUrl({
		url,
		method: 'POST',
		headers,
		body: JSON.stringify({
			jsonrpc: '2.0',
			id,
			method,
			params: params ?? {},
		}),
		throw: false,
	});

	if (res.status < 200 || res.status >= 300) {
		throw new Error(`HTTP ${res.status}: ${res.text || 'MCP request failed'}`);
	}

	// Support both plain JSON and SSE "data: {...}" payloads
	let payloadText = res.text.trim();
	if (payloadText.startsWith('data:') || payloadText.includes('\ndata:')) {
		const dataLines = payloadText
			.split(/\r?\n/)
			.filter((l) => l.startsWith('data:'))
			.map((l) => l.slice(5).trim())
			.filter((l) => l && l !== '[DONE]');
		payloadText = dataLines[dataLines.length - 1] ?? '{}';
	}

	const parsed = JSON.parse(payloadText) as JsonRpcResponse<T>;
	if (parsed.error) {
		throw new Error(`MCP error ${parsed.error.code}: ${parsed.error.message}`);
	}
	return parsed.result as T;
}

export async function initializeMcpServer(server: McpServerConfig): Promise<void> {
	await rpcCall(server, 'initialize', {
		protocolVersion: '2024-11-05',
		capabilities: {},
		clientInfo: { name: 'obsidian-agent-harness', version: '0.1.0' },
	});
}

export async function listMcpTools(server: McpServerConfig): Promise<McpTool[]> {
	try {
		await initializeMcpServer(server);
	} catch {
		// Some stateless MCP gateways skip initialize and allow tools/list directly.
	}

	const result = await rpcCall<{
		tools?: Array<{
			name: string;
			description?: string;
			inputSchema?: Record<string, unknown>;
		}>;
	}>(server, 'tools/list', {}, 2);

	return (result?.tools ?? []).map((t) => ({
		serverId: server.id,
		serverName: server.name,
		name: t.name,
		description: t.description,
		inputSchema: t.inputSchema,
	}));
}

export async function callMcpTool(
	server: McpServerConfig,
	toolName: string,
	args: Record<string, unknown> = {}
): Promise<string> {
	const result = await rpcCall<{
		content?: Array<{ type?: string; text?: string }>;
		isError?: boolean;
	}>(
		server,
		'tools/call',
		{ name: toolName, arguments: args },
		3
	);

	const text = (result?.content ?? [])
		.map((c) => (c.type === 'text' ? c.text ?? '' : JSON.stringify(c)))
		.join('\n')
		.trim();

	if (result?.isError) {
		throw new Error(text || `MCP tool "${toolName}" returned an error.`);
	}
	return text || '(empty tool result)';
}

export async function discoverAllMcpTools(
	servers: McpServerConfig[]
): Promise<{ tools: McpTool[]; errors: string[] }> {
	const tools: McpTool[] = [];
	const errors: string[] = [];

	for (const server of servers) {
		if (!server.enabled || !server.url.trim()) continue;
		try {
			const serverTools = await listMcpTools(server);
			tools.push(...serverTools);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			errors.push(`${server.name}: ${msg}`);
		}
	}

	return { tools, errors };
}

export function formatMcpToolsForPrompt(tools: McpTool[]): string {
	if (!tools.length) return '';
	const lines = tools.map((t) => {
		const desc = t.description ? ` — ${t.description}` : '';
		return `- \`${t.serverName}/${t.name}\`${desc}`;
	});
	return [
		'## Available MCP Tools',
		'The following external MCP tools are connected and available:',
		...lines,
	].join('\n');
}