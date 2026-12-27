import type { App,TFile } from 'obsidian';
import { streamModel, type ChatMessage } from '../llm/client';
import { discoverAllMcpTools, formatMcpToolsForPrompt } from '../mcp/client';
import type { AgentHarnessSettings } from '../settings';
import { formatSkillsForPrompt, type AgentSkill } from '../skills/loader';
import {formatMemoriesForPrompt,type VaultVectorMemory,} from '../memory/vectorMemory';
import { getVectorMemoryConfig } from '../settings';

const BASE_SYSTEM_PROMPT =
	'You are an Obsidian Agent Harness assistant. Answer clearly and concisely.';

    

export interface HarnessCallbacks {
	onUserMessage?: (text: string) => void;
	onToolTrace?: (toolName: string, argsPreview: string, resultPreview: string) => void;
	onAssistantStart?: () => void;
	onAssistantDelta?: (delta: string) => void;
	onReasoningDelta?: (delta: string) => void;
	onAssistantMessage?: (text: string, reasoning?: string) => void;
	onNotice?: (text: string) => void;
	onStatusChange?: (status: 'Idle' | 'Running', running: boolean) => void;
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
	if (signal.aborted) return true;
	if (err instanceof DOMException && err.name === 'AbortError') return true;
	return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

export interface AttachedNoteContext {
	path: string;
	content: string;
}

export function formatAttachedNotesForPrompt(
	notes: AttachedNoteContext[],
	maxCharsPerNote = 6000
): string {
	if (!notes.length) return '';
	const blocks = notes.map((n) => {
		const trimmed = n.content.trim();
		const body =
			trimmed.length > maxCharsPerNote
				? `${trimmed.slice(0, maxCharsPerNote)}\n…[truncated]`
				: trimmed;
		return `### ${n.path}\n${body}`;
	});
	return [
		'## Attached Notes (Explicit Context)',
		'The user explicitly attached the following vault notes for this turn:',
		...blocks,
	].join('\n\n');
}

export class AgentHarnessRunner {
	private abortController: AbortController | null = null;
	private history: ChatMessage[] = [
		{ role: 'system', content: BASE_SYSTEM_PROMPT },
	];

    constructor(
		private readonly app: App,
		private readonly vectorMemory?: VaultVectorMemory
	) {}

	stop(): void {
		const controller = this.abortController;
		this.abortController = null;
		controller?.abort();
	}

	resetHistory(): void {
		this.history = [{ role: 'system', content: BASE_SYSTEM_PROMPT }];
	}

	getHistory(): readonly ChatMessage[] {
		return this.history;
	}

	async run(
		prompt: string,
		settings: AgentHarnessSettings,
		callbacks: HarnessCallbacks,
		skills: AgentSkill[] = [],
        attachedNotes: AttachedNoteContext[] = []
	): Promise<void> {
		const trimmed = prompt.trim();
		if (!trimmed) return;

		// Abort any in-flight run before starting a new one.
		this.stop();
		const controller = new AbortController();
		this.abortController = controller;

		callbacks.onStatusChange?.('Running', true);
		callbacks.onUserMessage?.(trimmed);
		this.history.push({ role: 'user', content: trimmed });
        

		let stoppedNotified = false;
		const notifyStopped = () => {
			if (!stoppedNotified) {
				stoppedNotified = true;
				callbacks.onNotice?.('Run stopped.');
			}
		};

		try {
			const skillBlock = formatSkillsForPrompt(skills);

			let mcpBlock = '';
			const enabledServers = (settings.mcpServers ?? []).filter(
				(s) => s.enabled && s.url?.trim()
			);
			if (enabledServers.length > 0) {
				const { tools: mcpTools, errors: mcpErrors } =
					await discoverAllMcpTools(enabledServers);
				if (controller.signal.aborted) {
					notifyStopped();
					return;
				}
				if (mcpErrors.length > 0) {
					callbacks.onNotice?.(`MCP warning: ${mcpErrors.join(' | ')}`);
				}
				mcpBlock = formatMcpToolsForPrompt(mcpTools);
			}

            // 1. ADD THE MEMORY BLOCK HERE (before systemContent + before the turn loop)
            let memoryBlock = '';
            if (settings.memoryEnabled && this.vectorMemory && this.app) {
                try {
                    const memConfig = getVectorMemoryConfig(settings);
                    const matches = await this.vectorMemory.search(this.app, memConfig, trimmed);
                    if (matches.length > 0) {
                        memoryBlock = formatMemoriesForPrompt(matches);
                        const summary = matches
                            .map((m) => `${m.entry.title} (${m.score.toFixed(2)})`)
                            .join(', ');
                        callbacks.onNotice?.(`Memory retrieved (${matches.length}): ${summary}`);
                    }
                } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    callbacks.onNotice?.(`Memory warning: ${msg}`);
                }
            }

            const attachedBlock = formatAttachedNotesForPrompt(attachedNotes);

			const systemContent = [
                BASE_SYSTEM_PROMPT, 
                skillBlock, 
                mcpBlock, 
                memoryBlock,
                attachedBlock,
            ]
				.filter(Boolean)
				.join('\n\n');

			if (this.history.length === 0 || this.history[0]?.role !== 'system') {
				this.history.unshift({ role: 'system', content: systemContent });
			} else {
				this.history[0] = { role: 'system', content: systemContent };
			}

			const maxTurns = Math.max(1, settings.maxTurns || 1);

			for (let turn = 0; turn < maxTurns; turn++) {
				if (controller.signal.aborted) {
					notifyStopped();
					return;
				}

				let streamedText = '';
				let streamedReasoning = '';

				callbacks.onAssistantStart?.();

				const result = await streamModel(
					settings,
					this.history,
					{
						onTextDelta: (delta) => {
							streamedText += delta;
							callbacks.onAssistantDelta?.(delta);
						},
						onReasoningDelta: (delta) => {
							streamedReasoning += delta;
							callbacks.onReasoningDelta?.(delta);
						},
					},
					controller.signal
				);

				if (controller.signal.aborted) {
					// Finalize whatever partial output arrived so the UI isn't stuck in streaming state.
					const partial = (result.text ?? streamedText).trim();
					if (partial || streamedReasoning.trim()) {
						callbacks.onAssistantMessage?.(partial, result.reasoning ?? streamedReasoning);
					}
					notifyStopped();
					return;
				}

				const finalText = (result.text ?? streamedText).trim();
				const finalReasoning = (result.reasoning ?? streamedReasoning).trim() || undefined;

				if (!finalText) {
					callbacks.onNotice?.(
						`Model (${result.model || settings.model}) returned an empty response.`
					);
					return;
				}

				this.history.push({ role: 'assistant', content: finalText });
				callbacks.onAssistantMessage?.(finalText, finalReasoning);
				break;
			}
		} catch (err) {
			if (isAbortError(err, controller.signal)) {
				notifyStopped();
				return;
			}
			const message = err instanceof Error ? err.message : String(err);
			console.error('[AgentHarnessRunner]', err);
			callbacks.onNotice?.(`Error: ${message}`);
		} finally {
			if (this.abortController === controller) {
				this.abortController = null;
			}
			callbacks.onStatusChange?.('Idle', false);
		}
	}
    
        
}