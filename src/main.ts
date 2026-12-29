import {
	Plugin,
	WorkspaceLeaf,
	MarkdownView,
	normalizePath,
	Notice,
	type Editor,
	type MarkdownFileInfo,
} from 'obsidian';
import { AgentHarnessView, AGENT_HARNESS_VIEW_TYPE } from './views/AgentHarnessView';
import { NoteInlineSuggest } from './editor/NoteInlineSuggest';
import {
	type AgentHarnessSettings,
	DEFAULT_SETTINGS,
	AgentHarnessSettingTab,
} from './settings';

export function normalizeSkillsFolder(folder: string | undefined): string {
	const cleaned = (folder ?? '').trim().replace(/^\/+|\/+$/g, '');
	return cleaned ? normalizePath(cleaned) : 'Skills';
}

export default class AgentHarnessPlugin extends Plugin {
	private noteSuggest: NoteInlineSuggest | null = null;
	override settings: AgentHarnessSettings = { ...DEFAULT_SETTINGS };

	override async onload(): Promise<void> {
		await this.loadSettings();

		this.addSettingTab(new AgentHarnessSettingTab(this.app, this));

		this.registerView(
			AGENT_HARNESS_VIEW_TYPE,
			(leaf: WorkspaceLeaf) => new AgentHarnessView(leaf, this)
		);

		this.noteSuggest = new NoteInlineSuggest(this.app, this);
		this.registerEditorSuggest(this.noteSuggest);

		this.addRibbonIcon('bot', 'Open Agent Harness', () => {
			void this.activateSidebarView();
		});

		this.addCommand({
			id: 'open-agent-harness-sidebar',
			name: 'Open Agent Harness in sidebar',
			callback: () => {
				void this.activateSidebarView();
			},
		});


		this.addCommand({
			id: 'complete-sentence-inline',
			name: 'Toggle inline sentence autocomplete',
			editorCallback: (editor) => {
				if (!this.noteSuggest) return;
				const next = !this.noteSuggest.enabled;
				void this.noteSuggest.setEnabled(next, editor);
				new Notice(`Inline autocomplete ${next ? 'enabled' : 'disabled'}.`);
			},
		});
	}

	override onunload(): void {
		this.app.workspace.detachLeavesOfType(AGENT_HARNESS_VIEW_TYPE);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		this.settings.skillsFolder = normalizeSkillsFolder(this.settings.skillsFolder);
		if (!Array.isArray(this.settings.mcpServers)) {
			this.settings.mcpServers = [];
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.refreshSidebarHeaderMeta();
	}

	async activateSidebarView(): Promise<WorkspaceLeaf> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)[0];

		if (!leaf) {
			leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf('split', 'vertical');
			await leaf.setViewState({
				type: AGENT_HARNESS_VIEW_TYPE,
				active: true,
			});
		}

		await workspace.revealLeaf(leaf);
		return leaf;
	}

	public async activateInlineView(): Promise<void> {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) {
			new Notice('Open a Markdown note to use inline suggestions.');
			return;
		}

		if (!this.noteSuggest) {
			this.noteSuggest = new NoteInlineSuggest(this.app, this);
			this.registerEditorSuggest(this.noteSuggest);
		}

		const next = !this.noteSuggest.enabled;
		await this.noteSuggest.setEnabled(next, view.editor);
		new Notice(
			next
				? 'Inline note suggestions ON (type @, $, or })'
				: 'Inline note suggestions OFF'
		);
	}

	refreshSidebarHeaderMeta(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof AgentHarnessView) {
				view.refreshHeaderMeta();
			}
		}
	}
}