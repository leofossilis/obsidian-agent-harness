import { App, TFile, normalizePath } from 'obsidian';
import type { ChatMessage } from '../llm/client';

export interface ConversationStoreOptions {
	enabled: boolean;
	folder: string;
	includeReasoning: boolean;
}

export function normalizeConversationsFolder(folder: string | undefined): string {
	const cleaned = (folder ?? '').trim().replace(/^\/+|\/+$/g, '');
	return cleaned ? normalizePath(cleaned) : 'Agent Harness/Chats';
}

function sanitizeFileName(input: string): string {
	return (
		input
			.replace(/[\\/:*?"<>|#^[\]]+/g, '-')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 60) || 'Conversation'
	);
}

function formatTimestamp(date: Date): string {
	return date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

function formatFileStamp(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export class MarkdownConversationStore {
	private currentFilePath: string | null = null;
	private sessionStartedAt: Date = new Date();
	private initialized = false;

	resetSession(): void {
		this.currentFilePath = null;
		this.sessionStartedAt = new Date();
		this.initialized = false;
	}

	getCurrentFilePath(): string | null {
		return this.currentFilePath;
	}

	private async ensureFolder(app: App, folderPath: string): Promise<void> {
		const parts = folderPath.split('/').filter(Boolean);
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!app.vault.getAbstractFileByPath(current)) {
				await app.vault.createFolder(current);
			}
		}
	}

	private async ensureFile(
		app: App,
		folderPath: string,
		firstPrompt: string,
		meta: { provider: string; model: string }
	): Promise<TFile> {
		await this.ensureFolder(app, folderPath);

		if (this.currentFilePath) {
			const existing = app.vault.getAbstractFileByPath(this.currentFilePath);
			if (existing instanceof TFile) {
				return existing;
			}
		}

		const slug = sanitizeFileName(firstPrompt);
		const stamp = formatFileStamp(this.sessionStartedAt);
		const basePath = normalizePath(`${folderPath}/${stamp} - ${slug}.md`);

		let filePath = basePath;
		let counter = 2;
		while (app.vault.getAbstractFileByPath(filePath)) {
			filePath = normalizePath(`${folderPath}/${stamp} - ${slug} (${counter}).md`);
			counter++;
		}

		const frontmatter = [
			'---',
			`created: "${formatTimestamp(this.sessionStartedAt)}"`,
			`provider: "${meta.provider}"`,
			`model: "${meta.model}"`,
			'tags:',
			'  - agent-harness',
			'  - chat',
			'---',
			'',
			`# ${slug}`,
			'',
		].join('\n');

		const file = await app.vault.create(filePath, frontmatter);
		this.currentFilePath = file.path;
		this.initialized = true;
		return file;
	}

	async appendTurn(
		app: App,
		options: ConversationStoreOptions,
		turn: {
			userPrompt: string;
			assistantText: string;
			reasoning?: string;
			skillsUsed?: string[];
			provider: string;
			model: string;
		}
	): Promise<string | null> {
		if (!options.enabled) return null;

		const folderPath = normalizeConversationsFolder(options.folder);
		const file = await this.ensureFile(app, folderPath, turn.userPrompt, {
			provider: turn.provider,
			model: turn.model,
		});

		const now = formatTimestamp(new Date());
		const blocks: string[] = [];

		if (this.initialized && turn.skillsUsed && turn.skillsUsed.length > 0) {
			blocks.push(`> Skills active: ${turn.skillsUsed.join(', ')}`, '');
		}

		blocks.push(`## You · ${now}`, '', turn.userPrompt.trim(), '');

		if (options.includeReasoning && turn.reasoning?.trim()) {
			blocks.push(
				'<details>',
				'<summary>Reasoning</summary>',
				'',
				turn.reasoning.trim(),
				'',
				'</details>',
				''
			);
		}

		blocks.push(`## Agent · ${now}`, '', turn.assistantText.trim(), '');

		await app.vault.append(file, blocks.join('\n'));
		return file.path;
	}

	async exportHistory(
		app: App,
		options: ConversationStoreOptions,
		messages: ChatMessage[],
		meta: { provider: string; model: string }
	): Promise<string | null> {
		if (!messages.length) return null;
		const folderPath = normalizeConversationsFolder(options.folder);
		const firstUser = messages.find((m) => m.role === 'user')?.content ?? 'Exported Chat';
		const file = await this.ensureFile(app, folderPath, firstUser, meta);

		const lines = messages
			.filter((m) => m.role !== 'system')
			.map((m) => `## ${m.role === 'user' ? 'You' : 'Agent'}\n\n${m.content.trim()}\n`);

		await app.vault.append(file, lines.join('\n'));
		return file.path;
	}
}