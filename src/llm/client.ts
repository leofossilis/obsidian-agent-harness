import { requestUrl } from 'obsidian';
import type { AgentHarnessSettings } from '../settings';

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface ChatCompletionResult {
	text: string;
	reasoning?: string;
	model: string;
	raw?: unknown;
}

export interface StreamCallbacks {
	onTextDelta?: (delta: string) => void;
	onReasoningDelta?: (delta: string) => void;
}

function normalizeBaseUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

function splitThinkTags(rawText: string): { text: string; reasoning: string } {
	const reasoningParts: string[] = [];
	const cleaned = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner: string) => {
		const trimmed = inner.trim();
		if (trimmed) reasoningParts.push(trimmed);
		return '';
	});
	return {
		text: cleaned.trim(),
		reasoning: reasoningParts.join('\n\n'),
	};
}

export async function callModel(
	settings: AgentHarnessSettings,
	messages: ChatMessage[],
	signal?: AbortSignal
): Promise<ChatCompletionResult> {
	if (signal?.aborted) {
		throw new DOMException('Aborted', 'AbortError');
	}

	const baseUrl = normalizeBaseUrl(settings.endpointUrl);
	if (!baseUrl) {
		throw new Error('Endpoint URL is empty. Set it in Agent Harness settings.');
	}

	switch (settings.provider) {
		case 'anthropic':
			return callAnthropic(baseUrl, settings, messages);
		case 'lm-studio':
		case 'ollama':
		case 'openai-compatible':
		default:
			return callOpenAICompatible(baseUrl, settings, messages);
	}
}

export async function streamModel(
	settings: AgentHarnessSettings,
	messages: ChatMessage[],
	callbacks: StreamCallbacks,
	signal?: AbortSignal
): Promise<ChatCompletionResult> {
	const baseUrl = normalizeBaseUrl(settings.endpointUrl);
	if (!baseUrl) {
		throw new Error('Endpoint URL is empty. Set it in Agent Harness settings.');
	}

	// Anthropic or non-ReadableStream environments fall back cleanly to callModel
	if (settings.provider === 'anthropic' || typeof fetch !== 'function') {
		const res = await callModel(settings, messages, signal);
		if (res.reasoning) callbacks.onReasoningDelta?.(res.reasoning);
		if (res.text) callbacks.onTextDelta?.(res.text);
		return res;
	}

	const url = baseUrl.endsWith('/chat/completions')
		? baseUrl
		: `${baseUrl}/chat/completions`;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	if (settings.apiKey) {
		headers['Authorization'] = `Bearer ${settings.apiKey}`;
	}

	const response = await fetch(url, {
		method: 'POST',
		headers,
		signal,
		body: JSON.stringify({
			model: settings.model || 'local-model',
			temperature: 0.2,
			stream: true,
			messages,
		}),
	});

	if (!response.ok || !response.body) {
		const fallback = await callModel(settings, messages, signal);
		if (fallback.reasoning) callbacks.onReasoningDelta?.(fallback.reasoning);
		if (fallback.text) callbacks.onTextDelta?.(fallback.text);
		return fallback;
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let rawContent = '';
	let fieldReasoning = '';
	let modelName = settings.model;

	// Track inline <think>...</think> state across chunks
	let inThinkTag = false;
	let thinkBuffer = '';

	const emitContentChunk = (chunk: string) => {
		rawContent += chunk;
		let i = 0;
		while (i < chunk.length) {
			if (!inThinkTag) {
				const openIdx = chunk.toLowerCase().indexOf('<think>', i);
				if (openIdx === -1) {
					const visible = chunk.slice(i);
					if (visible) callbacks.onTextDelta?.(visible);
					break;
				}
				const visible = chunk.slice(i, openIdx);
				if (visible) callbacks.onTextDelta?.(visible);
				inThinkTag = true;
				thinkBuffer = '';
				i = openIdx + '<think>'.length;
			} else {
				const closeIdx = chunk.toLowerCase().indexOf('</think>', i);
				if (closeIdx === -1) {
					const part = chunk.slice(i);
					thinkBuffer += part;
					callbacks.onReasoningDelta?.(part);
					break;
				}
				const part = chunk.slice(i, closeIdx);
				thinkBuffer += part;
				callbacks.onReasoningDelta?.(part);
				inThinkTag = false;
				i = closeIdx + '</think>'.length;
			}
		}
	};

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;

		buffer += decoder.decode(value, { stream: true });
		const lines = buffer.split(/\r?\n/);
		buffer = lines.pop() ?? '';

		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed.startsWith('data:')) continue;
			const payload = trimmed.slice(5).trim();
			if (!payload || payload === '[DONE]') continue;

			try {
				const parsed = JSON.parse(payload) as {
					model?: string;
					choices?: Array<{
						delta?: {
							content?: string;
							reasoning_content?: string;
							reasoning?: string;
						};
					}>;
				};
				if (parsed.model) modelName = parsed.model;
				const delta = parsed.choices?.[0]?.delta;
				if (!delta) continue;

				const rDelta = delta.reasoning_content ?? delta.reasoning;
				if (rDelta) {
					fieldReasoning += rDelta;
					callbacks.onReasoningDelta?.(rDelta);
				}
				if (delta.content) {
					emitContentChunk(delta.content);
				}
			} catch {
				// Ignore partial JSON lines
			}
		}
	}

	const split = splitThinkTags(rawContent);
	const combinedReasoning = [fieldReasoning.trim(), thinkBuffer.trim(), split.reasoning]
		.filter(Boolean)
		.filter((v, idx, arr) => arr.indexOf(v) === idx)
		.join('\n\n');

	return {
		text: split.text || rawContent.trim(),
		reasoning: combinedReasoning || undefined,
		model: modelName,
	};
}

async function callOpenAICompatible(
	baseUrl: string,
	settings: AgentHarnessSettings,
	messages: ChatMessage[]
): Promise<ChatCompletionResult> {
	const url = baseUrl.endsWith('/chat/completions')
		? baseUrl
		: `${baseUrl}/chat/completions`;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	if (settings.apiKey) {
		headers['Authorization'] = `Bearer ${settings.apiKey}`;
	}

	const res = await requestUrl({
		url,
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: settings.model || 'local-model',
			temperature: 0.2,
			messages,
		}),
		throw: false,
	});

	if (res.status < 200 || res.status >= 300) {
		throw new Error(`HTTP ${res.status}: ${res.text || 'Model request failed'}`);
	}

	const data = res.json as {
		model?: string;
		choices?: Array<{
			message?: {
				content?: string;
				reasoning_content?: string;
				reasoning?: string;
			};
		}>;
	};

	const msg = data.choices?.[0]?.message;
	const rawContent = msg?.content ?? '';
	const fieldReasoning = (msg?.reasoning_content ?? msg?.reasoning ?? '').trim();
	const parsed = splitThinkTags(rawContent);
	const combinedReasoning = [fieldReasoning, parsed.reasoning].filter(Boolean).join('\n\n');

	return {
		text: parsed.text,
		reasoning: combinedReasoning || undefined,
		model: data.model ?? settings.model,
		raw: data,
	};
}

async function callAnthropic(
	baseUrl: string,
	settings: AgentHarnessSettings,
	messages: ChatMessage[]
): Promise<ChatCompletionResult> {
	const url = baseUrl.endsWith('/messages')
		? baseUrl
		: `${baseUrl}/v1/messages`;

	const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content);
	const chatMessages = messages
		.filter((m) => m.role !== 'system')
		.map((m) => ({ role: m.role, content: m.content }));

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		'anthropic-version': '2023-06-01',
	};
	if (settings.apiKey) {
		headers['x-api-key'] = settings.apiKey;
	}

	const res = await requestUrl({
		url,
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: settings.model || 'claude-3-5-sonnet-latest',
			max_tokens: 1024,
			system: systemParts.join('\n\n') || undefined,
			messages: chatMessages,
		}),
		throw: false,
	});

	if (res.status < 200 || res.status >= 300) {
		throw new Error(`Anthropic HTTP ${res.status}: ${res.text || 'Request failed'}`);
	}

	const data = res.json as {
		model?: string;
		content?: Array<{ type?: string; text?: string; thinking?: string }>;
	};

	const blocks = data.content ?? [];
	const reasoning = blocks
		.filter((b) => b.type === 'thinking' && typeof b.thinking === 'string')
		.map((b) => b.thinking)
		.join('\n\n')
		.trim();

	const text = blocks
		.filter((b) => b.type === 'text' && typeof b.text === 'string')
		.map((b) => b.text)
		.join('')
		.trim();

	return {
		text,
		reasoning: reasoning || undefined,
		model: data.model ?? settings.model,
		raw: data,
	};
}