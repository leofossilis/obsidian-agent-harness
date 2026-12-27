import {
	Component,
	ItemView,
	Notice,
	TFile,
	setIcon,
	MarkdownRenderer,
	type WorkspaceLeaf,
} from 'obsidian';
import { AgentHarnessRunner, type AttachedNoteContext } from '../agent/runner';
import type AgentHarnessPlugin from '../main';
import { VaultVectorMemory } from '../memory/vectorMemory';
import { getVectorMemoryConfig } from '../settings';
import { loadVaultSkills, selectActiveSkills } from '../skills/loader';
import { MarkdownConversationStore } from '../storage/conversationStore';
import { NoteSuggestModal } from './NoteSuggestModal';
import { SkillSuggestModal } from './SkillSuggestModal';
import type { AgentSkill } from '../skills/loader';
import {DEFAULT_WORKFLOWS,loadVaultWorkflows,renderWorkflowPrompt,type AgentWorkflow,
} from '../workflows/workflows';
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
	
	private isRunning = false;
	private activeStream: ActiveStreamState | null = null;
	private renderComponent = new Component();

	private selectedSkills: AgentSkill[] = [];
	private attachedFiles: TFile[] = [];
	private chipsEl: HTMLElement | null = null;
	private skillChipsEl: HTMLElement | null = null;
	private activeWorkflow: AgentWorkflow | null = null;
	private workflowChipEl: HTMLElement | null = null;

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
		this.render();
	}

	override async onClose(): Promise<void> {
		this.runner.stop();
		this.renderComponent.unload();
		this.readyNoticeEl = null;
		this.activeStream = null;
		this.chipsEl = null;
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

		// Composer: Enter sends, Shift+Enter inserts newline, single Send/Stop control
		const composer = root.createDiv('ah-composer');

		const contextBar = composer.createDiv({ cls: 'ah-context-bar' });

		const activeBtn = contextBar.createEl('button', {
			cls: 'ah-attach-btn',
			attr: { type: 'button', 'aria-label': 'Attach active note' },
		});
		activeBtn.setText('+ Active note');
		activeBtn.addEventListener('click', () => {
			const active = this.app.workspace.getActiveFile();
			if (!active || active.extension !== 'md') {
				new Notice('No active Markdown note to attach.');
				return;
			}
			this.addAttachedFile(active);
		});

		const attachBtn = contextBar.createEl('button', {
			cls: 'ah-attach-btn',
			attr: { type: 'button', 'aria-label': 'Attach note' },
		});
		setIcon(attachBtn, 'paperclip');
		attachBtn.createSpan({ text: ' Attach note' });
		attachBtn.addEventListener('click', () => {
			new NoteSuggestModal(this.app, (file) => this.addAttachedFile(file)).open();
		});


		const skillBtn = contextBar.createEl('button', {
			cls: 'ah-attach-btn',
			attr: { type: 'button', 'aria-label': 'Select skill' },
		});
		setIcon(skillBtn, 'sparkles');
		skillBtn.createSpan({ text: ' Skills' });
		skillBtn.addEventListener('click', async () => {
			const allSkills = await loadVaultSkills(
				this.app,
				this.plugin.settings.skillsFolder
			);
			if (allSkills.length === 0) {
				new Notice(`No skills found in ${this.plugin.settings.skillsFolder || 'skills folder'}.`);
				return;
			}
			new SkillSuggestModal(this.app, allSkills, (skill) => {
				this.addSelectedSkill(skill);
			}).open();
		});

		

		const workflowBtn = contextBar.createEl('button', {
			cls: 'ah-attach-btn',
			attr: { type: 'button', 'aria-label': 'Select workflow' },
		});
		setIcon(workflowBtn, 'workflow');
		workflowBtn.createSpan({ text: ' Workflows' });
		workflowBtn.addEventListener('click', async () => {
			const vaultWorkflows = await loadVaultWorkflows(
				this.app,
				this.plugin.settings.workflowsFolder,
				DEFAULT_WORKFLOWS
			);
			const combined = [...this.plugin.settings.customWorkflows, ...vaultWorkflows];
			new WorkflowSuggestModal(this.app, combined, (wf) => {
				this.activeWorkflow = wf;
				this.renderWorkflowChip();
			}).open();
		});

		this.workflowChipEl = composer.createDiv({ cls: 'ah-chips' });
		this.renderWorkflowChip();

		this.skillChipsEl = composer.createDiv({ cls: 'ah-chips' });
		this.renderSkillChips();

		this.chipsEl = composer.createDiv({ cls: 'ah-chips' });
		this.renderAttachedChips();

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

		this.actionBtnEl = composer.createEl('button', {
			cls: 'mod-cta ah-action-btn',
			text: 'Send',
		});
		this.actionBtnEl.addEventListener('click', () => {
			if (this.isRunning) {
				this.runner.stop();
			} else {
				void this.handleRun();
			}
		});
	}

	public refreshHeaderMeta(): void {
		const provider = this.plugin.settings.provider;
		const model = this.plugin.settings.model.trim() || 'no model set';
		const show = this.plugin.settings.showDefaultModelInSidebar;

		if (this.modelEl) {
			if (!show || !this.plugin.settings.model.trim()) {
				this.modelEl.setText('');
				this.modelEl.toggleClass('is-hidden', true);
			} else {
				this.modelEl.setText(model);
				this.modelEl.title = `Default model (${provider}): ${model}`;
				this.modelEl.toggleClass('is-hidden', false);
			}
		}

		if (this.readyNoticeEl) {
			this.readyNoticeEl.setText(`Ready (${provider} · ${model})`);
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
			this.actionBtnEl.setText(running ? 'Stop' : 'Send');
			this.actionBtnEl.toggleClass('mod-warning', running);
			this.actionBtnEl.toggleClass('mod-cta', !running);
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

	private addAttachedFile(file: TFile): void {
		if (this.attachedFiles.some((f) => f.path === file.path)) return;
		this.attachedFiles.push(file);
		this.renderAttachedChips();
	}

	private removeAttachedFile(path: string): void {
		this.attachedFiles = this.attachedFiles.filter((f) => f.path !== path);
		this.renderAttachedChips();
	}

	private addSelectedSkill(skill: AgentSkill): void {
	if (this.selectedSkills.some((s) => s.name === skill.name)) return;
	this.selectedSkills.push(skill);
	this.renderSkillChips();
}

	private removeSelectedSkill(name: string): void {
		this.selectedSkills = this.selectedSkills.filter((s) => s.name !== name);
		this.renderSkillChips();
	}

	private renderSkillChips(): void {
		if (!this.skillChipsEl) return;
		this.skillChipsEl.empty();

		for (const skill of this.selectedSkills) {
			const chip = this.skillChipsEl.createDiv({ cls: 'ah-chip ah-chip-skill' });
			const icon = chip.createSpan({ cls: 'ah-chip-icon' });
			setIcon(icon, 'sparkles');
			chip.createSpan({ text: skill.name, cls: 'ah-chip-label' });
			const removeBtn = chip.createEl('button', {
				text: '×',
				cls: 'ah-chip-remove',
				attr: { type: 'button', 'aria-label': `Remove ${skill.name}` },
			});
			removeBtn.addEventListener('click', () => this.removeSelectedSkill(skill.name));
		}
	}

	private renderAttachedChips(): void {
		if (!this.chipsEl) return;
		this.chipsEl.empty();

		for (const file of this.attachedFiles) {
			const chip = this.chipsEl.createDiv({ cls: 'ah-chip' });
			chip.createSpan({ text: file.basename, cls: 'ah-chip-label' });
			const removeBtn = chip.createEl('button', {
				text: '×',
				cls: 'ah-chip-remove',
				attr: { type: 'button', 'aria-label': `Remove ${file.basename}` },
			});
			removeBtn.addEventListener('click', () => this.removeAttachedFile(file.path));
		}
	}

	private renderWorkflowChip(): void {
		if (!this.workflowChipEl) return;
		this.workflowChipEl.empty();

		if (!this.activeWorkflow) return;

		const chip = this.workflowChipEl.createDiv({ cls: 'ah-chip ah-chip-workflow' });
		const icon = chip.createSpan({ cls: 'ah-chip-icon' });
		setIcon(icon, 'workflow');
		chip.createSpan({ text: this.activeWorkflow.name, cls: 'ah-chip-label' });

		const removeBtn = chip.createEl('button', {
			text: '×',
			cls: 'ah-chip-remove',
			attr: { type: 'button', 'aria-label': `Remove workflow ${this.activeWorkflow.name}` },
		});
		removeBtn.addEventListener('click', () => {
			this.activeWorkflow = null;
			this.renderWorkflowChip();
		});
	}

	private async handleRun(): Promise<void> {
		if (!this.inputEl || this.isRunning) return;
		const prompt = this.inputEl.value.trim();
		if (!prompt) return;

		this.inputEl.value = '';

		const allSkills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
		const autoSkills = selectActiveSkills(allSkills, prompt, {
			enabledIds: this.plugin.settings.enabledSkillIds,
			autoMatch: this.plugin.settings.autoMatchSkills,
		});

		const skillMap = new Map<string, AgentSkill>();
		for (const s of [...this.selectedSkills, ...autoSkills]) {
			skillMap.set(s.name, s);
		}
		const activeSkills = Array.from(skillMap.values());

		if (activeSkills.length > 0) {
			this.appendSystemNotice(`Skills active: ${activeSkills.map((s) => s.name).join(', ')}`);
		}

		const attachedNotes: AttachedNoteContext[] = [];
		for (const file of this.attachedFiles) {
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

		let lastAssistantText = '';
		let lastReasoning: string | undefined;

		await this.runner.run(
			prompt,
			this.plugin.settings,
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
						userPrompt: prompt,
						assistantText: lastAssistantText,
						reasoning: lastReasoning,
						skillsUsed: activeSkills.map((s) => s.name),
						provider: this.plugin.settings.provider,
						model: this.plugin.settings.model,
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
					title: prompt.slice(0, 60),
					text: `User: ${prompt}\nAssistant: ${lastAssistantText}`,
				});
			} catch (err) {
				console.warn('[AgentHarness] Failed to index memory:', err);
			}
		}
	}
}