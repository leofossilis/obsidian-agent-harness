import { Plugin, WorkspaceLeaf, App, normalizePath } from 'obsidian';
import { AgentHarnessView, AGENT_HARNESS_VIEW_TYPE } from './views/AgentHarnessView';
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
	override settings: AgentHarnessSettings = { ...DEFAULT_SETTINGS };

	override async onload(): Promise<void> {
		await this.loadSettings();

		this.addSettingTab(new AgentHarnessSettingTab(this.app, this));

		this.registerView(
			AGENT_HARNESS_VIEW_TYPE,
			(leaf: WorkspaceLeaf) => new AgentHarnessView(leaf, this)
		);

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
		for (const leaf of this.app.workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)) {
			if (leaf.view instanceof AgentHarnessView) {
				leaf.view.refreshHeaderMeta();
			}
		}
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
}