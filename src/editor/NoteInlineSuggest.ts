import {
	Editor,
	EditorSuggest,
	MarkdownView,
	Notice,
	TFile,
	requestUrl,
	type App,
	type EditorPosition,
	type EditorSuggestContext,
	type EditorSuggestTriggerInfo,
} from 'obsidian';
import type AgentHarnessPlugin from '../main';
import { VaultVectorMemory } from '../memory/vectorMemory';
import { getVectorMemoryConfig } from '../settings';
import { loadVaultSkills, type AgentSkill } from '../skills/loader';
import {
	DEFAULT_WORKFLOWS,
	loadVaultWorkflows,
	type AgentWorkflow,
} from '../workflows/workflows';

export type NoteSuggestKind = 'note' | 'skill' | 'workflow' | 'completion';

export interface NoteSuggestItem {
	kind: NoteSuggestKind;
	id: string;
	label: string;
	subtitle?: string;
	score?: number;
	file?: TFile;
	skill?: AgentSkill;
	workflow?: AgentWorkflow;
	completionText?: string;
}

export class NoteInlineSuggest extends EditorSuggest<NoteSuggestItem> {
	public enabled = true;

	private vectorMemory = new VaultVectorMemory();
	private cachedSkills: AgentSkill[] = [];
	private cachedWorkflows: AgentWorkflow[] = [];
	private lastCacheRefresh = 0;

	private activeCompletionRequest = 0;
	private manualCompletionTrigger = false;

	constructor(
		app: App,
		private readonly plugin: AgentHarnessPlugin
	) {
		super(app);
	}

	public async setEnabled(next: boolean, _editor?: Editor): Promise<void> {
		this.enabled = next;
		if (!next) {
			this.activeCompletionRequest++;
			this.close();
			return;
		}
		await this.refreshCaches();
	}

	public requestSentenceCompletion(editor?: Editor): void {
		if (!this.enabled) {
			new Notice('Inline suggestions are disabled.');
			return;
		}

		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const targetEditor = editor ?? view?.editor;
		const file = view?.file;

		if (!targetEditor || !file || file.extension !== 'md') {
			new Notice('Open a Markdown note to autocomplete.');
			return;
		}

		this.manualCompletionTrigger = true;
		const cursor = targetEditor.getCursor();

		// Obsidian's EditorSuggest exposes `trigger(editor, file, triggerByUser)` at runtime
		const suggestInternal = this as unknown as {
			trigger?: (ed: Editor, f: TFile, triggerByUser?: boolean) => void;
		};

		if (typeof suggestInternal.trigger === 'function') {
			suggestInternal.trigger(targetEditor, file, true);
			return;
		}

		// Fallback: real cursor nudge so onTrigger() runs if cursor position is unchanged
		if (cursor.ch > 0) {
			targetEditor.setCursor({ line: cursor.line, ch: cursor.ch - 1 });
			targetEditor.setCursor(cursor);
		} else {
			targetEditor.setCursor(cursor);
		}
	}

	private async refreshCaches(): Promise<void> {
		const now = Date.now();
		if (now - this.lastCacheRefresh < 5000 && this.cachedSkills.length > 0) {
			return;
		}
		this.lastCacheRefresh = now;

		const settings = this.plugin.settings;
		const [skills, vaultWorkflows] = await Promise.all([
			loadVaultSkills(this.app, settings.skillsFolder).catch(() => []),
			loadVaultWorkflows(this.app, settings.workflowsFolder, DEFAULT_WORKFLOWS).catch(
				() => DEFAULT_WORKFLOWS
			),
		]);

		this.cachedSkills = skills;
		this.cachedWorkflows = [...(settings.customWorkflows ?? []), ...vaultWorkflows];
	}

	override onTrigger(
		cursor: EditorPosition,
		editor: Editor,
		file: TFile
	): EditorSuggestTriggerInfo | null {
		if (!this.enabled || file.extension !== 'md') {
			return null;
		}

		const lineText = editor.getLine(cursor.line);
		const linePrefix = lineText.slice(0, cursor.ch);

		// 1. Check sentence completion FIRST so @, $, or / earlier on the line don't hijack ;;
		if (this.manualCompletionTrigger) {
			this.manualCompletionTrigger = false;
			console.debug('[NoteInlineSuggest] Manual completion triggered', { linePrefix });
			return {
				start: cursor,
				end: cursor,
				query: '__complete__:',
			};
		}

		if (linePrefix.endsWith('  ')) {
			console.debug('[NoteInlineSuggest] double-space trigger matched', { linePrefix });
			return {
				start: { line: cursor.line, ch: cursor.ch - 2 },
				end: cursor,
				query: '__complete__:strip',
			};
		}

		// 2. Explicit triggers: @ (semantic note search), $ (skills), / (workflows)
		const tokenMatch = /(?:^|\s)([@/$])([^\n@/$]*)$/.exec(linePrefix);
		if (tokenMatch) {
			const trigger = tokenMatch[1]!;
			const query = tokenMatch[2] ?? '';
			const isValid = trigger === '@' ? query.length <= 60 : !/\s/.test(query);
			if (isValid) {
				const startCh = cursor.ch - (trigger.length + query.length);
				return {
					start: { line: cursor.line, ch: startCh },
					end: cursor,
					query: `${trigger}${query}`,
				};
			}
		}

		return null;
	}

	override async getSuggestions(context: EditorSuggestContext): Promise<NoteSuggestItem[]> {
		const rawQuery = context.query;

		if (rawQuery.startsWith('__complete__:')) {
			return await this.getSentenceCompletions(context);
		}

		await this.refreshCaches();

		const trigger = rawQuery[0];
		const query = rawQuery.slice(1).trim();

		if (trigger === '@') {
			return await this.getSemanticNoteSuggestions(query, context.file.path);
		}

		if (trigger === '$') {
			const q = query.toLowerCase();
			return this.cachedSkills
				.filter(
					(s) =>
						s.name.toLowerCase().includes(q) ||
						(s.description ?? '').toLowerCase().includes(q)
				)
				.slice(0, 10)
				.map((skill) => ({
					kind: 'skill',
					id: skill.name,
					label: skill.name,
					subtitle: skill.description,
					skill,
				}));
		}

		if (trigger === '/') {
			const q = query.toLowerCase();
			const pool = this.cachedWorkflows.length ? this.cachedWorkflows : DEFAULT_WORKFLOWS;
			return pool
				.filter(
					(w) =>
						w.name.toLowerCase().includes(q) ||
						(w.description ?? '').toLowerCase().includes(q)
				)
				.slice(0, 10)
				.map((workflow) => ({
					kind: 'workflow',
					id: workflow.id,
					label: workflow.name,
					subtitle: workflow.description,
					workflow,
				}));
		}

		return [];
	}

	private async getSemanticNoteSuggestions(
		query: string,
		activePath: string
	): Promise<NoteSuggestItem[]> {
		const allFiles = this.app.vault
			.getMarkdownFiles()
			.filter((f) => f.path !== activePath);
		const filesByPath = new Map(allFiles.map((f) => [f.path, f]));

		if (query.length < 2) {
			return allFiles
				.sort((a, b) => b.stat.mtime - a.stat.mtime)
				.slice(0, 10)
				.map((file) => ({
					kind: 'note',
					id: file.path,
					label: file.basename,
					subtitle: file.path,
					file,
				}));
		}

		const results: NoteSuggestItem[] = [];
		const seen = new Set<string>();

		const memConfig = getVectorMemoryConfig(this.plugin.settings);
		if (memConfig.enabled) {
			try {
				const hits = (await this.vectorMemory.search(this.app, memConfig, query)).slice(
					0,
					8
				);
				for (const hit of hits as Array<{
					id?: string;
					path?: string;
					title?: string;
					score?: number;
					text?: string;
				}>) {
					const path = hit.path ?? hit.id ?? '';
					const file = filesByPath.get(path);
					if (!file || seen.has(file.path)) continue;
					seen.add(file.path);
					results.push({
						kind: 'note',
						id: file.path,
						label: file.basename,
						subtitle:
							typeof hit.score === 'number'
								? `${file.path} · ${Math.round(hit.score * 100)}% match`
								: file.path,
						score: hit.score,
						file,
					});
				}
			} catch (err) {
				console.warn('[NoteInlineSuggest] Vector search fallback to lexical:', err);
			}
		}

		const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
		const lexical = allFiles
			.filter((f) => {
				if (seen.has(f.path)) return false;
				const haystack = `${f.basename} ${f.path}`.toLowerCase();
				return tokens.every((t) => haystack.includes(t));
			})
			.sort((a, b) => b.stat.mtime - a.stat.mtime)
			.slice(0, Math.max(0, 10 - results.length))
			.map((file) => ({
				kind: 'note' as const,
				id: file.path,
				label: file.basename,
				subtitle: file.path,
				file,
			}));

		return [...results, ...lexical].slice(0, 10);
	}

	private async getSentenceCompletions(
		context: EditorSuggestContext
	): Promise<NoteSuggestItem[]> {
		const requestId = ++this.activeCompletionRequest;
		const { editor, start } = context;

		const fromLine = Math.max(0, start.line - 25);
		const previousLines =
			fromLine < start.line
				? editor.getRange({ line: fromLine, ch: 0 }, { line: start.line, ch: 0 })
				: '';
		const currentLine = editor.getLine(start.line).slice(0, start.ch);
		const trimmed = `${previousLines}${currentLine}`.trim();

		console.debug('[NoteInlineSuggest] Context sent to model:', {
			lineNumber: start.line,
			currentLine,
			totalChars: trimmed.length,
		});

		if (!trimmed) {
			new Notice('Sentence completion: no text found before cursor.');
			return [];
		}

		const s = this.plugin.settings as unknown as Record<string, unknown>;
		const baseUrl = String(
			s.baseUrl ?? s.endpoint ?? s.apiBaseUrl ?? s.serverUrl ?? 'http://localhost:1234/v1'
		).replace(/\/+$/, '');
		const settings = this.plugin.settings;
		const model = (
			settings.inlineCompletionModel?.trim() ||
			settings.model?.trim() ||
			''
		);
		const apiKey = String(s.apiKey ?? '').trim();

		if (!model) {
			new Notice('Sentence completion: no model set in Agent Harness settings.');
			return [];
		}

		const url = baseUrl.endsWith('/chat/completions')
			? baseUrl
			: `${baseUrl}/chat/completions`;

		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
		const cleanedContext = trimmed.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '').trim();
		if (!cleanedContext) {
			return [];
		}

try {
			const res = await requestUrl({
				url,
				method: 'POST',
				headers,
				body: JSON.stringify({
					model,
					temperature: 0.2,
					max_tokens: 120,
					reasoning_effort: 'none',
					chat_template_kwargs: { enable_thinking: false },
					messages: [
						{
							role: 'system',
							content:
								'Continue the user’s sentence naturally from the exact cursor position. Return ONLY the continuation words—do NOT repeat the last words the user already typed. Maximum 1 sentence, no quotes, no preamble.',
						},
						{ role: 'user', content: cleanedContext },
					],
				}),
			});

			const msg = res.json?.choices?.[0]?.message;
			let text = String(msg?.content ?? '')
				.replace(/<think>[\s\S]*?<\/think>/gi, '')
				.replace(/<think>[\s\S]*$/gi, '')
				.trim();

			const lastLine = currentLine.trim();
			if (lastLine && text.toLowerCase().startsWith(lastLine.toLowerCase())) {
				text = text.slice(lastLine.length).replace(/^\s+/, '');
			}

			if (!text) {
				new Notice('Completion returned empty content.');
				return [];
			}

			new Notice(`Completion ready: ${text.slice(0, 60)}…`);
			return [
				{
					kind: 'completion',
					id: `completion-${Date.now()}`,
					label: text,
					subtitle: 'AI sentence completion',
					completionText: text,
				},
			];
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Sentence completion failed: ${msg}`);
			return [];
		}
	}

	override renderSuggestion(item: NoteSuggestItem, el: HTMLElement): void {
		el.addClass('ah-editor-suggest-item');
		const titleEl = el.createDiv({ cls: 'ah-editor-suggest-title' });

		if (item.kind === 'completion') {
			titleEl.setText(item.label);
		} else {
			const prefix =
				item.kind === 'note' ? '[[ ' : item.kind === 'skill' ? 'Skill: ' : 'Workflow: ';
			titleEl.setText(`${prefix}${item.label}${item.kind === 'note' ? ' ]]' : ''}`);
		}

		if (item.subtitle) {
			el.createDiv({ cls: 'ah-editor-suggest-sub', text: item.subtitle });
		}
	}

	override selectSuggestion(item: NoteSuggestItem, _evt: MouseEvent | KeyboardEvent): void {
		const ctx = this.context;
		if (!ctx) return;

		let replacement = '';
		if (item.kind === 'note' && item.file) {
			replacement = this.app.fileManager.generateMarkdownLink(item.file, ctx.file.path);
		} else if (item.kind === 'skill' && item.skill) {
			replacement = `\`skill:${item.skill.name}\``;
		} else if (item.kind === 'workflow' && item.workflow) {
			replacement = item.workflow.promptTemplate;
		} else if (item.kind === 'completion' && item.completionText) {
			const needsSpace =
				ctx.start.ch > 0 &&
				!/\s$/.test(ctx.editor.getLine(ctx.start.line).slice(0, ctx.start.ch));
			replacement = `${needsSpace ? ' ' : ''}${item.completionText}`;
		}

		ctx.editor.replaceRange(replacement, ctx.start, ctx.end);
		ctx.editor.setCursor({
			line: ctx.start.line,
			ch: ctx.start.ch + replacement.length,
		});
		this.close();
	}
}