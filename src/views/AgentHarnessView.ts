import {
	Component,
	ItemView,
	MarkdownRenderer,
	MarkdownView,
	Notice,
	TFile,
	setIcon,
	type WorkspaceLeaf,
} from 'obsidian';
import { AgentHarnessRunner, type AttachedNoteContext } from '../agent/runner';
import type AgentHarnessPlugin from '../main';
import { VaultVectorMemory } from '../memory/vectorMemory';
import { getVectorMemoryConfig } from '../settings';
import { loadVaultSkills, selectActiveSkills, type AgentSkill } from '../skills/loader';
import { MarkdownConversationStore } from '../storage/conversationStore';
import {
	DEFAULT_WORKFLOWS,
	loadVaultWorkflows,
	renderWorkflowPrompt,
	type AgentWorkflow,
} from '../workflows/workflows';
import { NoteSuggestModal } from './NoteSuggestModal';
import { SkillSuggestModal } from './SkillSuggestModal';
import { WorkflowSuggestModal } from './WorkflowSuggestModal';

export const AGENT_HARNESS_VIEW_TYPE = 'agent-harness-view';

interface ActiveStreamState {
	card: HTMLElement;
	bodyEl: HTMLElement;
	reasoningDetails?: HTMLDetailsElement;
	reasoningBodyEl?: HTMLElement;
	text: string;
	reasoning: string;
	lastRenderTs: number;
}

export class AgentHarnessView extends ItemView {
	private plugin: AgentHarnessPlugin;
	private conversationStore = new MarkdownConversationStore();
	private vectorMemory = new VaultVectorMemory();
	private runner: AgentHarnessRunner;

	private statusEl: HTMLElement | null = null;
	private modelEl: HTMLElement | null = null;
	private readyNoticeEl: HTMLElement | null = null;
	private feedEl: HTMLElement | null = null;
	private inputEl: HTMLTextAreaElement | null = null;
	private actionBtnEl: HTMLButtonElement | null = null;
	private actionBtnIconEl: HTMLElement | null = null;
	private actionBtnLabelEl: HTMLElement | null = null;
	private modelSelectEl: HTMLSelectElement | null = null;
	private modelOverride: string | null = null;

	private isRunning = false;
	private activeStream: ActiveStreamState | null = null;
	private renderComponent = new Component();

	private contextChipsEl: HTMLElement | null = null;
	private activeNoteBtnEl: HTMLButtonElement | null = null;
	private useActiveNote = false;
	private lastActiveMarkdownFile: TFile | null = null;
	private selectedSkills: AgentSkill[] = [];
	private attachedFiles: TFile[] = [];
	private activeWorkflow: AgentWorkflow | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: AgentHarnessPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.runner = new AgentHarnessRunner(this.app, this.vectorMemory);
	}

	override getViewType(): string {
		return AGENT_HARNESS_VIEW_TYPE;
	}

	override getDisplayText(): string {
		return 'Agent Harness';
	}

	override getIcon(): string {
		return 'bot';
	}

	override async onOpen(): Promise<void> {
		this.renderComponent = new Component();
		this.renderComponent.load();

		const initialFile = this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? null;
		if (initialFile) {
			this.lastActiveMarkdownFile = initialFile;
		}

		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () => {
				const mdView = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (mdView?.file) {
					this.lastActiveMarkdownFile = mdView.file;
				}
				this.syncActiveNoteToggle();
				if (this.useActiveNote) {
					this.renderContextStrip();
				}
			})
		);

		this.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				if (file instanceof TFile && file.extension === 'md') {
					this.lastActiveMarkdownFile = file;
				}
				this.syncActiveNoteToggle();
				if (this.useActiveNote) {
					this.renderContextStrip();
				}
			})
		);

		this.render();
	}

	override async onClose(): Promise<void> {
		this.runner.stop();
		this.renderComponent.unload();
		this.statusEl = null;
		this.modelEl = null;
		this.readyNoticeEl = null;
		this.feedEl = null;
		this.inputEl = null;
		this.actionBtnEl = null;
		this.actionBtnIconEl = null;
		this.actionBtnLabelEl = null;
		this.contextChipsEl = null;
		this.activeNoteBtnEl = null;
		this.useActiveNote = false;
		this.lastActiveMarkdownFile = null;
		this.activeStream = null;
		this.modelSelectEl = null;
	}

	private getEffectiveModel(): string {
		return (this.modelOverride ?? this.plugin.settings.model).trim();
	}

	private getConfiguredModels(): string[] {
		const raw = this.plugin.settings as unknown as Record<string, unknown>;
		const keys = ['availableModels', 'models', 'customModels', 'modelPresets'];
		const found: string[] = [];

		for (const key of keys) {
			const val = raw[key];
			if (Array.isArray(val)) {
				for (const item of val) {
					if (typeof item === 'string' && item.trim()) {
						found.push(item.trim());
					}
				}
			} else if (typeof val === 'string' && val.trim()) {
				for (const part of val.split(',')) {
					if (part.trim()) found.push(part.trim());
				}
			}
		}

		return found;
	}

	private populateModelSelect(): void {
		const select = this.modelSelectEl;
		if (!select) return;

		const defaultModel = this.plugin.settings.model.trim();
		const configuredModels = this.getConfiguredModels();

		const candidates = Array.from(
			new Set(
				[defaultModel, ...configuredModels, this.modelOverride ?? '']
					.map((m) => m.trim())
					.filter(Boolean)
			)
		);

		select.empty();
		select.createEl('option', {
			value: '',
			text: defaultModel ? `Default (${defaultModel})` : 'Default model',
		});

		for (const model of candidates) {
			select.createEl('option', { value: model, text: model });
		}

		select.value = this.modelOverride ?? '';
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass('ah-root');

		// Header with Lucide icon + model badge + status pill
		const header = root.createDiv('ah-header');
		const titleWrap = header.createDiv('ah-title-wrap');
		const iconEl = titleWrap.createSpan('ah-title-icon');
		setIcon(iconEl, 'bot');
		titleWrap.createEl('span', { text: 'Agent Harness', cls: 'ah-title' });

		const metaWrap = header.createDiv('ah-header-meta');
		this.modelEl = metaWrap.createSpan('ah-model-badge');
		this.statusEl = metaWrap.createSpan({ text: 'Idle', cls: 'ah-status is-idle' });

		// Feed
		this.feedEl = root.createDiv('ah-feed');
		this.readyNoticeEl =
			this.readyNoticeEl && this.readyNoticeEl.isConnected
				? this.readyNoticeEl
				: this.feedEl.createDiv({ cls: 'ah-notice' });
		this.refreshHeaderMeta();

		// Composer: Enter sends, Shift+Enter inserts newline, context bar, footer row
		const composer = root.createDiv('ah-composer');

		const contextBar = composer.createDiv({ cls: 'ah-context-bar' });

		// Dropdown wrapper with leading Lucide icon
		const selectWrap = contextBar.createDiv({ cls: 'ah-context-select-wrap' });
		const selectIcon = selectWrap.createSpan({ cls: 'ah-context-select-icon' });
		setIcon(selectIcon, 'list-plus');

		const contextSelect = selectWrap.createEl('select', {
			cls: 'dropdown ah-context-select',
			attr: { 'aria-label': 'Add context' },
		});
		contextSelect.createEl('option', { value: '', text: 'Context…' });
		contextSelect.createEl('option', { value: 'attach-note', text: 'Attach note' });
		contextSelect.createEl('option', { value: 'skill', text: 'Skill' });
		contextSelect.createEl('option', { value: 'workflow', text: 'Workflow' });

		// '@' toggle for the active note (default: false)
		this.activeNoteBtnEl = contextBar.createEl('button', {
			cls: 'ah-active-note-btn',
			attr: {
				type: 'button',
				'aria-label': 'Include active note',
				'aria-pressed': 'false',
				title: 'Include active note (@)',
			},
		});
		setIcon(this.activeNoteBtnEl, 'at-sign');
		this.syncActiveNoteToggle();

		this.activeNoteBtnEl.addEventListener('click', () => {
			this.useActiveNote = !this.useActiveNote;
			this.syncActiveNoteToggle();
			this.renderContextStrip();
		});

		// Inline selected items right beside the dropdown & '@' toggle
		this.contextChipsEl = contextBar.createDiv({ cls: 'ah-context-selected' });
		this.renderContextStrip();

		contextSelect.addEventListener('change', async () => {
			const action = contextSelect.value;
			contextSelect.value = '';
			if (!action) return;

			if (action === 'attach-note') {
				new NoteSuggestModal(this.app, (file) => {
					this.addAttachedFile(file);
				}).open();
				return;
			}

			if (action === 'skill') {
				const skills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
				if (!skills.length) {
					new Notice('No skills found.');
					return;
				}
				new SkillSuggestModal(this.app, skills, (skill) => {
					this.addSelectedSkill(skill);
				}).open();
				return;
			}

			if (action === 'workflow') {
				const vaultWorkflows = await loadVaultWorkflows(
					this.app,
					this.plugin.settings.workflowsFolder,
					DEFAULT_WORKFLOWS
				);
				const customWorkflows = this.plugin.settings.customWorkflows ?? [];
				const combined = [...customWorkflows, ...vaultWorkflows];
				new WorkflowSuggestModal(this.app, combined, (wf) => {
					this.activeWorkflow = wf;
					this.renderContextStrip();
				}).open();
			}
		});

		this.inputEl = composer.createEl('textarea', {
			cls: 'ah-input',
			attr: {
				placeholder: 'Ask anything… (Enter to send, Shift+Enter for newline)',
				rows: '3',
			},
		});

		this.inputEl.addEventListener('keydown', (evt: KeyboardEvent) => {
			if (evt.key === 'Enter' && !evt.shiftKey && !evt.isComposing) {
				evt.preventDefault();
				if (this.isRunning) {
					this.runner.stop();
				} else {
					void this.handleRun();
				}
			}
		});

		// Footer row: model selector on the left, Send/Stop button on the right
		const footerRow = composer.createDiv({ cls: 'ah-footer-row' });

		this.modelSelectEl = footerRow.createEl('select', {
			cls: 'dropdown ah-model-select',
			attr: { 'aria-label': 'Select model' },
		});
		this.populateModelSelect();

		this.modelSelectEl.addEventListener('change', () => {
			const value = this.modelSelectEl?.value ?? '';
			this.modelOverride = value || null;
			this.refreshHeaderMeta();
		});

		this.actionBtnEl = footerRow.createEl('button', {
			cls: 'mod-cta ah-action-btn',
			attr: { type: 'button', 'aria-label': 'Send' },
		});
		this.actionBtnIconEl = this.actionBtnEl.createSpan({ cls: 'ah-action-icon' });
		this.actionBtnLabelEl = this.actionBtnEl.createSpan({ cls: 'ah-action-label', text: 'Send' });
		setIcon(this.actionBtnIconEl, 'send');

		this.actionBtnEl.addEventListener('click', () => {
			if (this.isRunning) {
				this.runner.stop();
			} else {
				void this.handleRun();
			}
		});
	}

	private syncActiveNoteToggle(): void {
		const btn = this.activeNoteBtnEl;
		if (!btn) return;
		const { file } = this.getActiveMarkdownContext();
		btn.toggleClass('is-active', this.useActiveNote);
		btn.setAttribute('aria-pressed', String(this.useActiveNote));
		btn.title = this.useActiveNote
			? file
				? `Active note included: ${file.basename} (click to disable)`
				: 'Active note enabled (no active Markdown note)'
			: 'Include active note (@)';
	}

	public refreshHeaderMeta(): void {
		const provider = this.plugin.settings.provider;
		const activeModel = this.getEffectiveModel() || 'no model set';
		const show = this.plugin.settings.showDefaultModelInSidebar;

		this.populateModelSelect();
		this.syncActiveNoteToggle();
		if (this.useActiveNote) {
			this.renderContextStrip();
		}

		if (this.modelEl) {
			if (!show || !this.getEffectiveModel()) {
				this.modelEl.setText('');
				this.modelEl.toggleClass('is-hidden', true);
			} else {
				this.modelEl.setText(activeModel);
				this.modelEl.title = `Active model (${provider}): ${activeModel}`;
				this.modelEl.toggleClass('is-hidden', false);
			}
		}

		if (this.readyNoticeEl) {
			this.readyNoticeEl.setText(`Ready (${provider} · ${activeModel})`);
		}
	}

	private setStatus(label: 'Idle' | 'Running', running: boolean): void {
		this.isRunning = running;
		this.contentEl.toggleClass('is-running', running);

		if (this.statusEl) {
			this.statusEl.setText(label);
			this.statusEl.toggleClass('is-running', running);
			this.statusEl.toggleClass('is-idle', !running);
		}

		if (this.actionBtnEl) {
			const btnLabel = running ? 'Stop' : 'Send';
			this.actionBtnEl.setAttribute('aria-label', btnLabel);
			this.actionBtnEl.toggleClass('mod-warning', running);
			this.actionBtnEl.toggleClass('mod-cta', !running);

			if (this.actionBtnLabelEl) {
				this.actionBtnLabelEl.setText(btnLabel);
			}
			if (this.actionBtnIconEl) {
				this.actionBtnIconEl.empty();
				setIcon(this.actionBtnIconEl, running ? 'square' : 'send');
			}
		}
	}

	private appendSystemNotice(text: string): void {
		if (!this.feedEl) return;
		this.feedEl.createDiv({ cls: 'ah-notice', text });
		this.feedEl.scrollTop = this.feedEl.scrollHeight;
	}

	private appendToolCard(name: string, args: string, res: string): void {
		if (!this.feedEl) return;
		const details = this.feedEl.createEl('details', { cls: 'ah-tool-card' });
		details.createEl('summary', { text: `Tool: ${name}` });
		details.createEl('pre', { text: `Args: ${args}\nResult: ${res}` });
	}

	private async renderMarkdownInto(el: HTMLElement, markdown: string): Promise<void> {
		el.empty();
		const sourcePath = this.plugin.manifest.dir ?? '';
		await MarkdownRenderer.render(this.app, markdown, el, sourcePath, this.renderComponent);
	}

	private appendMessage(role: 'user' | 'assistant', text: string, reasoning?: string): void {
		if (!this.feedEl) return;
		const card = this.feedEl.createDiv(`ah-msg ah-msg-${role}`);
		card.createDiv({ text: role === 'user' ? 'You' : 'Agent', cls: 'ah-msg-role' });

		if (role === 'assistant' && reasoning) {
			const details = card.createEl('details', { cls: 'ah-reasoning' });
			details.createEl('summary', { text: 'Reasoning' });
			const rBody = details.createDiv({ cls: 'ah-reasoning-body' });
			void this.renderMarkdownInto(rBody, reasoning);
		}

		const body = card.createDiv({ cls: 'ah-msg-body' });
		if (role === 'assistant') {
			void this.renderMarkdownInto(body, text);
		} else {
			body.setText(text);
		}
		this.feedEl.scrollTop = this.feedEl.scrollHeight;
	}

	private beginStreamingAssistant(): void {
		if (!this.feedEl) return;
		const card = this.feedEl.createDiv('ah-msg ah-msg-assistant');
		card.createDiv({ text: 'Agent', cls: 'ah-msg-role' });
		const bodyEl = card.createDiv({ cls: 'ah-msg-body' });
		this.activeStream = {
			card,
			bodyEl,
			text: '',
			reasoning: '',
			lastRenderTs: 0,
		};
	}

	private appendStreamingReasoning(delta: string): void {
		if (!this.activeStream) this.beginStreamingAssistant();
		const s = this.activeStream!;
		if (!s.reasoningDetails) {
			const details = s.card.createEl('details', { cls: 'ah-reasoning' });
			details.createEl('summary', { text: 'Reasoning' });
			const rBody = details.createDiv({ cls: 'ah-reasoning-body' });
			s.reasoningDetails = details;
			s.reasoningBodyEl = rBody;
		}
		s.reasoning += delta;
		s.reasoningBodyEl?.setText(s.reasoning);
	}

	private appendStreamingText(delta: string): void {
		if (!this.activeStream) this.beginStreamingAssistant();
		const s = this.activeStream!;
		s.text += delta;
		s.bodyEl.setText(s.text);

		const now = Date.now();
		if (now - s.lastRenderTs > 220) {
			s.lastRenderTs = now;
			void this.renderMarkdownInto(s.bodyEl, s.text);
		}
		if (this.feedEl) {
			this.feedEl.scrollTop = this.feedEl.scrollHeight;
		}
	}

	private finalizeStreamingAssistant(text: string, reasoning?: string): void {
		const s = this.activeStream;
		this.activeStream = null;
		if (!s) {
			this.appendMessage('assistant', text, reasoning);
			return;
		}
		const finalReasoning = (reasoning ?? s.reasoning).trim();
		if (finalReasoning && s.reasoningBodyEl) {
			void this.renderMarkdownInto(s.reasoningBodyEl, finalReasoning);
		}
		void this.renderMarkdownInto(s.bodyEl, text);
		if (this.feedEl) {
			this.feedEl.scrollTop = this.feedEl.scrollHeight;
		}
	}

	private getActiveMarkdownContext(): {
		file?: TFile;
		selection?: string;
	} {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file ?? this.lastActiveMarkdownFile ?? undefined;
		const selection = view?.editor?.getSelection() ?? '';
		return { file, selection };
	}

	private addAttachedFile(file: TFile): void {
		if (this.attachedFiles.some((f) => f.path === file.path)) return;
		this.attachedFiles.push(file);
		this.renderContextStrip();
	}

	private removeAttachedFile(path: string): void {
		this.attachedFiles = this.attachedFiles.filter((f) => f.path !== path);
		this.renderContextStrip();
	}

	private addSelectedSkill(skill: AgentSkill): void {
		if (this.selectedSkills.some((s) => s.name === skill.name)) return;
		this.selectedSkills.push(skill);
		this.renderContextStrip();
	}

	private removeSelectedSkill(name: string): void {
		this.selectedSkills = this.selectedSkills.filter((s) => s.name !== name);
		this.renderContextStrip();
	}

	private renderContextStrip(): void {
		const container = this.contextChipsEl;
		if (!container) return;
		container.empty();

		const activeFile = this.getActiveMarkdownContext().file;

		if (this.activeWorkflow) {
			const workflow = this.activeWorkflow;
			this.appendContextChip(
				container,
				'workflow',
				'workflow',
				workflow.name,
				() => {
					if (this.activeWorkflow === workflow) {
						this.activeWorkflow = null;
						this.renderContextStrip();
					}
				},
				workflow.description ?? workflow.name
			);
		}

		if (this.useActiveNote && activeFile) {
			this.appendContextChip(
				container,
				'note',
				'at-sign',
				activeFile.basename,
				() => {
					this.useActiveNote = false;
					this.syncActiveNoteToggle();
					this.renderContextStrip();
				},
				`${activeFile.path} (active note @)`
			);
		}

		for (const file of this.attachedFiles) {
			const isActive = activeFile?.path === file.path;
			this.appendContextChip(
				container,
				'note',
				isActive ? 'file-check' : 'file-text',
				file.basename,
				() => this.removeAttachedFile(file.path),
				isActive ? `${file.path} (active note)` : file.path
			);
		}

		for (const skill of this.selectedSkills) {
			this.appendContextChip(
				container,
				'skill',
				'sparkles',
				skill.name,
				() => this.removeSelectedSkill(skill.name),
				skill.description ?? skill.name
			);
		}
	}

	private appendContextChip(
		parent: HTMLElement,
		kind: 'note' | 'skill' | 'workflow',
		iconName: string,
		label: string,
		onRemove: () => void,
		title?: string
	): void {
		const chip = parent.createDiv({ cls: `ah-chip ah-chip-${kind}` });
		const icon = chip.createSpan({ cls: 'ah-chip-icon' });
		setIcon(icon, iconName);

		const text = chip.createSpan({ cls: 'ah-chip-label', text: label });
		text.title = title ?? label;

		const removeBtn = chip.createEl('button', {
			text: '×',
			cls: 'ah-chip-remove',
			attr: { type: 'button', 'aria-label': `Remove ${label}` },
		});
		removeBtn.addEventListener('click', onRemove);
	}

	private async handleRun(): Promise<void> {
		const effectiveModel = this.getEffectiveModel();
		const runSettings = effectiveModel
			? { ...this.plugin.settings, model: effectiveModel }
			: this.plugin.settings;

		if (!this.inputEl || this.isRunning) return;
		const prompt = this.inputEl.value.trim();
		if (!prompt && !this.activeWorkflow) return;

		this.inputEl.value = '';

		const allSkills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
		const autoSkills = selectActiveSkills(allSkills, prompt, {
			enabledIds: this.plugin.settings.enabledSkillIds,
			autoMatch: this.plugin.settings.autoMatchSkills,
		});

		const workflowSkills = this.activeWorkflow?.skills
			? allSkills.filter((s) => this.activeWorkflow!.skills!.includes(s.name))
			: [];

		const skillMap = new Map<string, AgentSkill>();
		for (const s of [...this.selectedSkills, ...workflowSkills, ...autoSkills]) {
			skillMap.set(s.name, s);
		}
		const activeSkills = Array.from(skillMap.values());

		if (activeSkills.length > 0) {
			this.appendSystemNotice(`Skills active: ${activeSkills.map((s) => s.name).join(', ')}`);
		}

		const { file: activeFile, selection } = this.getActiveMarkdownContext();
		const shouldIncludeActiveNote =
			Boolean(activeFile) &&
			(this.useActiveNote || Boolean(this.activeWorkflow?.includeActiveNote));

		const filesByPath = new Map<string, TFile>();
		if (shouldIncludeActiveNote && activeFile) {
			filesByPath.set(activeFile.path, activeFile);
		}
		for (const file of this.attachedFiles) {
			filesByPath.set(file.path, file);
		}
		const filesToRead = Array.from(filesByPath.values());

		const attachedNotes: AttachedNoteContext[] = [];
		for (const file of filesToRead) {
			try {
				const content = await this.app.vault.cachedRead(file);
				attachedNotes.push({ path: file.path, content });
			} catch (err) {
				console.warn(`[AgentHarness] Failed to read attached note ${file.path}:`, err);
			}
		}

		if (attachedNotes.length > 0) {
			this.appendSystemNotice(
				`Context attached: ${attachedNotes.map((n) => n.path).join(', ')}`
			);
		}

		let effectivePrompt = prompt;
		if (this.activeWorkflow) {
			const activeNoteCtx = activeFile
				? attachedNotes.find((n) => n.path === activeFile.path)
				: attachedNotes[0];

			effectivePrompt = renderWorkflowPrompt(this.activeWorkflow, {
				userPrompt: prompt,
				activeNotePath: activeNoteCtx?.path ?? activeFile?.path,
				activeNoteContent: activeNoteCtx?.content,
				selectionText: selection,
				attachedNotePaths: attachedNotes.map((n) => n.path),
			});
			this.appendSystemNotice(`Workflow: ${this.activeWorkflow.name}`);
		}

		let lastAssistantText = '';
		let lastReasoning: string | undefined;

		await this.runner.run(
			effectivePrompt,
			runSettings,
			{
				onStatusChange: (label, running) => this.setStatus(label, running),
				onUserMessage: (text) => this.appendMessage('user', text),
				onAssistantStart: () => this.beginStreamingAssistant(),
				onAssistantDelta: (delta) => this.appendStreamingText(delta),
				onReasoningDelta: (delta) => this.appendStreamingReasoning(delta),
				onAssistantMessage: (text, reasoning) => {
					lastAssistantText = text;
					lastReasoning = reasoning;
					this.finalizeStreamingAssistant(text, reasoning);
				},
				onToolTrace: (name, args, res) => this.appendToolCard(name, args, res),
				onNotice: (text) => this.appendSystemNotice(text),
			},
			activeSkills,
			attachedNotes
		);

		this.activeWorkflow = null;
		this.renderContextStrip();

		let savedPath: string | null = null;

		if (!this.plugin.settings.saveConversationsAsMarkdown) {
			console.debug('[AgentHarness] Markdown conversation saving is disabled.');
		} else if (!lastAssistantText.trim()) {
			this.appendSystemNotice('Conversation not saved: assistant response was empty.');
		} else {
			try {
				savedPath = await this.conversationStore.appendTurn(
					this.app,
					{
						enabled: true,
						folder: this.plugin.settings.conversationsFolder,
						includeReasoning: this.plugin.settings.saveReasoningInMarkdown,
					},
					{
						userPrompt: prompt || effectivePrompt,
						assistantText: lastAssistantText,
						reasoning: lastReasoning,
						skillsUsed: activeSkills.map((s) => s.name),
						provider: runSettings.provider,
						model: runSettings.model,
					}
				);
				if (savedPath) {
					this.appendSystemNotice(`Saved to ${savedPath}`);
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				console.error('[AgentHarness] Failed to save conversation:', err);
				this.appendSystemNotice(`Failed to save conversation: ${msg}`);
			}
		}

		const memConfig = getVectorMemoryConfig(this.plugin.settings);
		if (memConfig.enabled && lastAssistantText.trim()) {
			try {
				await this.vectorMemory.upsertMemory(this.app, memConfig, {
					id: savedPath ?? `turn-${Date.now()}`,
					source: 'conversation',
					title: (prompt || effectivePrompt).slice(0, 60),
					text: `User: ${prompt || effectivePrompt}\nAssistant: ${lastAssistantText}`,
				});
			} catch (err) {
				console.warn('[AgentHarness] Failed to index memory:', err);
			}
		}
	}
}