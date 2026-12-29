import { App, Notice, PluginSettingTab, Setting, requestUrl } from 'obsidian';
import { loadVaultSkills, normalizeSkillsFolder } from './skills/loader';
import { listMcpTools, type McpServerConfig } from './mcp/client';
import { DEFAULT_WORKFLOWS, createWorkflowMarkdownFile, type AgentWorkflow } from './workflows/workflows';
import { normalizeConversationsFolder } from './storage/conversationStore';
import {
	embedText,
	inspectMemoryIndex,
	normalizeMemoryIndexPath,
	VaultVectorMemory,
	type VectorMemoryConfig,
} from './memory/vectorMemory';
import type AgentHarnessPlugin from './main';

export type ProviderId = 'lm-studio' | 'openai-compatible' | 'ollama' | 'anthropic';
type SettingsTabId = 'basic' | 'connector' | 'memory' | 'conversation';

export const PROVIDER_DEFAULT_ENDPOINTS: Record<ProviderId, string> = {
	'lm-studio': 'http://localhost:1234/v1',
	'openai-compatible': 'http://localhost:1234/v1',
	ollama: 'http://localhost:11434/v1',
	anthropic: 'https://api.anthropic.com',
};

export interface AgentHarnessSettings {
	provider: ProviderId;
	endpointUrl: string;
	apiKey: string;
	model: string;
	availableModels: string[];
	showDefaultModelInSidebar: boolean;
	skillsFolder: string;
	enabledSkillIds: string[];
	autoMatchSkills: boolean;
	saveConversationsAsMarkdown: boolean;
	conversationsFolder: string;
	saveReasoningInMarkdown: boolean;
	mcpServers: McpServerConfig[];
	maxTurns: number;
	requireApprovalForWrites: boolean;
	memoryEnabled: boolean;
	embeddingEndpointUrl: string;
	embeddingApiKey: string;
	embeddingModel: string;
	memoryTopK: number;
	memoryMinScore: number;
	memoryIndexPath: string;
	workflowsFolder: string;
	customWorkflows: AgentWorkflow[];
	inlineCompletionModel: string;
}

export const DEFAULT_SETTINGS: AgentHarnessSettings = {
	provider: 'lm-studio',
	endpointUrl: PROVIDER_DEFAULT_ENDPOINTS['lm-studio'],
	apiKey: '',
	model: 'google/gemma-4-e2b',
	availableModels: [],
	showDefaultModelInSidebar: true,
	skillsFolder: 'Skills',
	enabledSkillIds: [],
	autoMatchSkills: true,
	saveConversationsAsMarkdown: true,
	conversationsFolder: 'Model/conversations',
	saveReasoningInMarkdown: true,
	mcpServers: [],
	maxTurns: 8,
	requireApprovalForWrites: true,
	memoryEnabled: false,
	embeddingEndpointUrl: 'http://localhost:1234/v1',
	embeddingApiKey: '',
	embeddingModel: 'text-embedding-3-small',
	memoryTopK: 4,
	memoryMinScore: 0.25,
	memoryIndexPath: 'Model/memory-index.json',
	workflowsFolder: 'Model/workflows',
	customWorkflows: DEFAULT_WORKFLOWS,
	inlineCompletionModel: 'google/gemma-4-e2b',
};

function normalizeBaseUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

function extractModelIds(payload: unknown): string[] {
	if (!payload || typeof payload !== 'object') return [];
	const obj = payload as {
		data?: Array<{ id?: string; name?: string }>;
		models?: Array<{ id?: string; name?: string; model?: string }>;
	};

	const rawList = [
		...(Array.isArray(obj.data) ? obj.data.map((m) => m?.id ?? m?.name) : []),
		...(Array.isArray(obj.models) ? obj.models.map((m) => m?.model ?? m?.name ?? m?.id) : []),
	];

	return Array.from(
		new Set(rawList.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
	);
}

export async function fetchAvailableModels(
	settings: AgentHarnessSettings
): Promise<string[]> {
	const baseUrl = normalizeBaseUrl(settings.endpointUrl);
	if (!baseUrl) {
		throw new Error('Endpoint URL is empty.');
	}

	if (settings.provider === 'anthropic') {
		const url = baseUrl.endsWith('/models') ? baseUrl : `${baseUrl}/v1/models`;
		const headers: Record<string, string> = {
			'anthropic-version': '2023-06-01',
		};
		if (settings.apiKey) headers['x-api-key'] = settings.apiKey;

		const res = await requestUrl({ url, method: 'GET', headers, throw: false });
		if (res.status < 200 || res.status >= 300) {
			throw new Error(`HTTP ${res.status}: ${res.text || 'Failed to fetch models'}`);
		}
		return extractModelIds(res.json);
	}

	// LM Studio, OpenAI-compatible, and Ollama (/v1/models or /api/tags fallback)
	const modelsUrl = baseUrl.endsWith('/models')
		? baseUrl
		: baseUrl.endsWith('/v1')
			? `${baseUrl}/models`
			: `${baseUrl}/v1/models`;

	const headers: Record<string, string> = {};
	if (settings.apiKey) headers['Authorization'] = `Bearer ${settings.apiKey}`;

	const res = await requestUrl({ url: modelsUrl, method: 'GET', headers, throw: false });
	if (res.status >= 200 && res.status < 300) {
		const ids = extractModelIds(res.json);
		if (ids.length > 0) return ids;
	}

	if (settings.provider === 'ollama') {
		const rootUrl = baseUrl.replace(/\/v1$/, '');
		const tagsRes = await requestUrl({
			url: `${rootUrl}/api/tags`,
			method: 'GET',
			headers,
			throw: false,
		});
		if (tagsRes.status >= 200 && tagsRes.status < 300) {
			return extractModelIds(tagsRes.json);
		}
	}

	if (res.status < 200 || res.status >= 300) {
		throw new Error(`HTTP ${res.status}: ${res.text || 'Failed to fetch models'}`);
	}

	return [];
}

export function getVectorMemoryConfig(settings: AgentHarnessSettings): VectorMemoryConfig {
	return {
		enabled: settings.memoryEnabled,
		endpointUrl: settings.embeddingEndpointUrl,
		apiKey: settings.embeddingApiKey,
		model: settings.embeddingModel,
		topK: settings.memoryTopK,
		minScore: settings.memoryMinScore,
		indexPath: settings.memoryIndexPath,
	};
}

export class AgentHarnessSettingTab extends PluginSettingTab {
	plugin: AgentHarnessPlugin;
	private activeTab: SettingsTabId = 'basic';

	constructor(app: App, plugin: AgentHarnessPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	override display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl('h2', { text: 'Agent Harness Settings' });

		// Horizontal tab bar
		const tabBar = containerEl.createDiv({ cls: 'ah-settings-tabs' });
		const tabs: Array<{ id: SettingsTabId; label: string }> = [
			{ id: 'basic', label: 'Basic' },
			{ id: 'connector', label: 'Connector' },
			{ id: 'memory', label: 'Memory' },
			{ id: 'conversation', label: 'Conversation' },
		];

		for (const tab of tabs) {
			const btn = tabBar.createEl('button', {
				text: tab.label,
				cls: `ah-settings-tab ${this.activeTab === tab.id ? 'is-active' : ''}`,
				attr: { type: 'button' },
			});
			btn.addEventListener('click', () => {
				this.activeTab = tab.id;
				this.display();
			});
		}

		const panelEl = containerEl.createDiv({ cls: 'ah-settings-panel' });

		if (this.activeTab === 'basic') {
			this.renderBasicTab(panelEl);
		} else if (this.activeTab === 'connector') {
			this.renderConnectorTab(panelEl);
		} else if (this.activeTab === 'memory') {
			this.renderMemoryTab(panelEl);
		} else {
			this.renderConversationTab(panelEl);
		}
	}

	private renderBasicTab(containerEl: HTMLElement): void {
		let endpointInputEl: HTMLInputElement | null = null;
		let testStatusEl: HTMLElement | null = null;

		const addModelSelector = (opts: {
			name: string;
			desc: string;
			placeholder: string;
			getValue: () => string;
			setValue: (value: string) => Promise<void>;
			onChangeExtra?: () => void;
		}) => {
			let dropdownEl: HTMLSelectElement | null = null;
			let textInputEl: HTMLInputElement | null = null;

			const syncOptions = () => {
				if (!dropdownEl) return;
				const current = opts.getValue();
				const persisted = this.plugin.settings.availableModels ?? [];
				const options = Array.from(new Set([...(current ? [current] : []), ...persisted]));

				dropdownEl.empty();
				if (options.length === 0) {
					dropdownEl.createEl('option', {
						value: '',
						text: 'No models fetched yet (use text box or Test Connection)',
					});
					return;
				}

				for (const id of options) {
					const opt = dropdownEl.createEl('option', { value: id, text: id });
					if (id === current) opt.selected = true;
				}
			};

			const setting = new Setting(containerEl)
				.setName(opts.name)
				.setDesc(opts.desc)
				.addDropdown((dropdown) => {
					dropdownEl = dropdown.selectEl;
					syncOptions();
					dropdown.onChange(async (value) => {
						if (!value) return;
						await opts.setValue(value);
						if (textInputEl) textInputEl.value = value;
						opts.onChangeExtra?.();
					});
				})
				.addText((text) => {
					textInputEl = text.inputEl;
					text
						.setPlaceholder(opts.placeholder)
						.setValue(opts.getValue())
						.onChange(async (value) => {
							await opts.setValue(value.trim());
							syncOptions();
							opts.onChangeExtra?.();
						});
				});

			setting.controlEl.addClass('ah-model-controls');

			return {
				setting,
				syncOptions,
				setInputValue: (val: string) => {
					if (textInputEl) textInputEl.value = val;
				},
			};
		};

		const attachModelTestButton = (opts: {
			setting: Setting;
			getModel: () => string;
			labelPrefix: string;
			prompt: string;
			maxTokens?: number;
		}) => {
			const statusEl = opts.setting.descEl.createDiv({
				cls: 'setting-item-description',
				text: '',
			});

			opts.setting.addButton((btn) =>
				btn.setButtonText('Test').onClick(async () => {
					const model = opts.getModel().trim();
					const baseUrl = normalizeBaseUrl(this.plugin.settings.endpointUrl);

					if (!model) {
						new Notice(`Select a ${opts.labelPrefix.toLowerCase()} first.`);
						return;
					}
					if (!baseUrl) {
						new Notice('Endpoint URL is empty.');
						return;
					}

					const url = baseUrl.endsWith('/chat/completions')
						? baseUrl
						: `${baseUrl}/chat/completions`;
					const headers: Record<string, string> = { 'Content-Type': 'application/json' };
					if (this.plugin.settings.apiKey) {
						headers.Authorization = `Bearer ${this.plugin.settings.apiKey}`;
					}

					btn.setDisabled(true);
					btn.setButtonText('Testing…');
					statusEl.setText(`Sending test prompt to ${model}…`);

					try {
						const start = Date.now();
						const res = await requestUrl({
							url,
							method: 'POST',
							headers,
							throw: false,
							body: JSON.stringify({
								model,
								temperature: 0.2,
								max_tokens: opts.maxTokens ?? 24,
								messages: [{ role: 'user', content: opts.prompt }],
							}),
						});

						if (res.status < 200 || res.status >= 300) {
							const msg = `HTTP ${res.status}: ${res.text.slice(0, 120)}`;
							statusEl.setText(`Failed — ${msg}`);
							new Notice(`${opts.labelPrefix} test failed: ${msg}`);
							return;
						}

						const elapsed = Date.now() - start;
						const reply = String(res.json?.choices?.[0]?.message?.content ?? '').trim();
						const usedModel = String(res.json?.model || model);

						const summary = `OK (${elapsed}ms) · ${usedModel}: "${reply || '(empty)'}"`;
						statusEl.setText(summary);
						new Notice(`${opts.labelPrefix} OK (${usedModel})`);
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						statusEl.setText(`Failed — ${msg}`);
						new Notice(`${opts.labelPrefix} test failed: ${msg}`);
					} finally {
						btn.setDisabled(false);
						btn.setButtonText('Test');
					}
				})
			);
		};

		containerEl.createEl('h3', { text: 'Connection & API Key' });

		const defaultModelCtrl = addModelSelector({
			name: 'Default model',
			desc: 'Select a fetched model or enter a model ID manually.',
			placeholder: 'google/gemma-4-e2b',
			getValue: () => this.plugin.settings.model,
			setValue: async (value) => {
				this.plugin.settings.model = value;
				await this.plugin.saveSettings();
			},
			onChangeExtra: () => this.plugin.refreshSidebarHeaderMeta?.(),
		});

		attachModelTestButton({
			setting: defaultModelCtrl.setting,
			getModel: () => this.plugin.settings.model,
			labelPrefix: 'Default model',
			prompt: 'Reply with OK.',
			maxTokens: 16,
		});

		const inlineModelCtrl = addModelSelector({
			name: 'Inline completion model',
			desc: 'Explicit model sent for double-space inline sentence autocompletion.',
			placeholder: 'google/gemma-4-e2b',
			getValue: () => this.plugin.settings.inlineCompletionModel ?? '',
			setValue: async (value) => {
				this.plugin.settings.inlineCompletionModel = value;
				await this.plugin.saveSettings();
			},
		});

		attachModelTestButton({
			setting: inlineModelCtrl.setting,
			getModel: () =>
				this.plugin.settings.inlineCompletionModel || this.plugin.settings.model || '',
			labelPrefix: 'Inline completion',
			prompt: 'Complete in 3 words: The sky is',
			maxTokens: 24,
		});

		const syncAllModelOptions = () => {
			defaultModelCtrl.syncOptions();
			inlineModelCtrl.syncOptions();
		};

		new Setting(containerEl)
			.setName('Provider')
			.setDesc('Backend API format used by the harness.')
			.addDropdown((dropdown) =>
				dropdown
					.addOption('lm-studio', 'LM Studio')
					.addOption('openai-compatible', 'OpenAI-compatible')
					.addOption('ollama', 'Ollama')
					.addOption('anthropic', 'Anthropic')
					.setValue(this.plugin.settings.provider)
					.onChange(async (value) => {
						const nextProvider = value as ProviderId;
						const prevDefault = PROVIDER_DEFAULT_ENDPOINTS[this.plugin.settings.provider];
						this.plugin.settings.provider = nextProvider;

						const currentUrl = this.plugin.settings.endpointUrl.trim();
						if (!currentUrl || currentUrl === prevDefault) {
							this.plugin.settings.endpointUrl = PROVIDER_DEFAULT_ENDPOINTS[nextProvider];
							if (endpointInputEl) {
								endpointInputEl.value = this.plugin.settings.endpointUrl;
							}
						}

						this.plugin.settings.availableModels = [];
						syncAllModelOptions();
						await this.plugin.saveSettings();
						this.plugin.refreshSidebarHeaderMeta?.();
					})
			);

		new Setting(containerEl)
			.setName('Endpoint URL')
			.setDesc('Base URL (e.g., http://localhost:1234/v1 for LM Studio Connect).')
			.addText((text) => {
				endpointInputEl = text.inputEl;
				text
					.setPlaceholder(PROVIDER_DEFAULT_ENDPOINTS[this.plugin.settings.provider])
					.setValue(this.plugin.settings.endpointUrl)
					.onChange(async (value) => {
						this.plugin.settings.endpointUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('API key')
			.setDesc('Optional for LM Studio / Ollama; required for cloud APIs.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('sk-... or optional bearer token')
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Show default model in sidebar')
			.setDesc('Display the active default model name in the sidebar header.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showDefaultModelInSidebar)
					.onChange(async (value) => {
						this.plugin.settings.showDefaultModelInSidebar = value;
						await this.plugin.saveSettings();
						this.plugin.refreshSidebarHeaderMeta?.();
					})
			);

		const testSetting = new Setting(containerEl)
			.setName('Connection test')
			.setDesc('Verify reachability and refresh available models from the endpoint.')
			.addButton((btn) =>
				btn
					.setButtonText('Test connection')
					.setCta()
					.onClick(async () => {
						btn.setDisabled(true);
						btn.setButtonText('Testing…');
						if (testStatusEl) testStatusEl.setText('Contacting endpoint…');

						try {
							const models = await fetchAvailableModels(this.plugin.settings);
							this.plugin.settings.availableModels = models;

							if (models.length > 0 && !this.plugin.settings.model.trim()) {
								this.plugin.settings.model = models[0]!;
								defaultModelCtrl.setInputValue(models[0]!);
							}
							await this.plugin.saveSettings();

							syncAllModelOptions();
							this.plugin.refreshSidebarHeaderMeta?.();

							const summary =
								models.length > 0
									? `Connected (${models.length} model${models.length === 1 ? '' : 's'} found)`
									: 'Connected (endpoint responded, no model list returned)';
							if (testStatusEl) testStatusEl.setText(summary);
							new Notice(`Agent Harness: ${summary}`);
						} catch (err) {
							const msg = err instanceof Error ? err.message : String(err);
							if (testStatusEl) testStatusEl.setText(`Failed: ${msg}`);
							new Notice(`Agent Harness connection failed: ${msg}`);
						} finally {
							btn.setDisabled(false);
							btn.setButtonText('Test connection');
						}
					})
			);

		testStatusEl = testSetting.descEl.createDiv({
			cls: 'setting-item-description',
			text: this.plugin.settings.availableModels?.length
				? `${this.plugin.settings.availableModels.length} cached model(s) available.`
				: '',
		});

		new Setting(containerEl)
			.setName('Max turns')
			.setDesc('Maximum tool-calling iterations per run.')
			.addSlider((slider) =>
				slider
					.setLimits(1, 25, 1)
					.setValue(this.plugin.settings.maxTurns)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.maxTurns = value;
						await this.plugin.saveSettings();
					})
			);
	}

	private renderConnectorTab(containerEl: HTMLElement): void {
		// MCP Servers
		containerEl.createEl('h3', { text: 'MCP Servers' });

		new Setting(containerEl)
			.setName('Add MCP server')
			.setDesc('Connect to a Streamable HTTP / JSON-RPC MCP endpoint (e.g., http://localhost:3001/mcp).')
			.addButton((btn) =>
				btn
					.setButtonText('Add server')
					.setCta()
					.onClick(async () => {
						if (!Array.isArray(this.plugin.settings.mcpServers)) {
							this.plugin.settings.mcpServers = [];
						}
						this.plugin.settings.mcpServers.push({
							id: `mcp-${Date.now()}`,
							name: `Server ${this.plugin.settings.mcpServers.length + 1}`,
							url: 'http://localhost:3001/mcp',
							apiKey: '',
							enabled: true,
						});
						await this.plugin.saveSettings();
						this.display();
					})
			);

		const servers = this.plugin.settings.mcpServers ?? [];
		const mcpListEl = containerEl.createDiv({ cls: 'ah-mcp-list' });

		if (servers.length === 0) {
			mcpListEl.createDiv({
				cls: 'setting-item-description',
				text: 'No MCP servers configured yet. Click "Add server" to connect one.',
			});
		}

		for (const [index, server] of servers.entries()) {
			const card = mcpListEl.createDiv({ cls: 'ah-mcp-card' });

			const headerSetting = new Setting(card)
				.setName(server.name || `Server ${index + 1}`)
				.setDesc(server.url || 'No URL configured');

			const statusEl = headerSetting.descEl.createDiv({
				cls: 'setting-item-description ah-mcp-status',
				text: '',
			});

			headerSetting
				.addToggle((toggle) =>
					toggle
						.setTooltip('Enable server')
						.setValue(server.enabled)
						.onChange(async (val) => {
							server.enabled = val;
							await this.plugin.saveSettings();
						})
				)
				.addButton((btn) =>
					btn.setButtonText('Test').onClick(async () => {
						btn.setDisabled(true);
						btn.setButtonText('Testing…');
						statusEl.setText('Connecting…');
						try {
							const tools = await listMcpTools(server);
							statusEl.setText(
								`Connected (${tools.length} tool${tools.length === 1 ? '' : 's'})`
							);
							new Notice(`MCP "${server.name}": ${tools.length} tools found.`);
						} catch (err) {
							const msg = err instanceof Error ? err.message : String(err);
							statusEl.setText(`Failed: ${msg}`);
							new Notice(`MCP "${server.name}" failed: ${msg}`);
						} finally {
							btn.setDisabled(false);
							btn.setButtonText('Test');
						}
					})
				)
				.addExtraButton((btn) =>
					btn
						.setIcon('trash')
						.setTooltip('Remove server')
						.onClick(async () => {
							this.plugin.settings.mcpServers.splice(index, 1);
							await this.plugin.saveSettings();
							this.display();
						})
				);

			const fieldsEl = card.createDiv({ cls: 'ah-mcp-fields' });

			const nameField = fieldsEl.createDiv({ cls: 'ah-mcp-field' });
			nameField.createEl('label', { text: 'Name' });
			const nameInput = nameField.createEl('input', {
				type: 'text',
				value: server.name,
				attr: { placeholder: 'My MCP Server' },
			});
			nameInput.addEventListener('input', async () => {
				server.name = nameInput.value.trim() || `Server ${index + 1}`;
				headerSetting.setName(server.name);
				await this.plugin.saveSettings();
			});

			const urlField = fieldsEl.createDiv({ cls: 'ah-mcp-field ah-mcp-field-wide' });
			urlField.createEl('label', { text: 'Endpoint URL' });
			const urlInput = urlField.createEl('input', {
				type: 'text',
				value: server.url,
				attr: { placeholder: 'http://localhost:3001/mcp' },
			});
			urlInput.addEventListener('input', async () => {
				server.url = urlInput.value.trim();
				if (headerSetting.descEl.firstChild) {
					headerSetting.descEl.firstChild.textContent = server.url || 'No URL configured';
				}
				await this.plugin.saveSettings();
			});

			const keyField = fieldsEl.createDiv({ cls: 'ah-mcp-field' });
			keyField.createEl('label', { text: 'Bearer token (optional)' });
			const keyInput = keyField.createEl('input', {
				type: 'password',
				value: server.apiKey ?? '',
				attr: { placeholder: 'sk-...' },
			});
			keyInput.addEventListener('input', async () => {
				server.apiKey = keyInput.value.trim();
				await this.plugin.saveSettings();
			});
		}

		// Workflows
		containerEl.createEl('h3', { text: 'Workflows' });

		new Setting(containerEl)
			.setName('Workflows folder')
			.setDesc('Vault folder containing Markdown workflow templates.')
			.addText((text) =>
				text
					.setPlaceholder('Model/workflows')
					.setValue(this.plugin.settings.workflowsFolder)
					.onChange(async (value) => {
						this.plugin.settings.workflowsFolder = value.trim() || 'Model/workflows';
						await this.plugin.saveSettings();
					})
			);

		let draftName = '';
		let draftDesc = '';
		let draftIncludeActive = true;
		let draftTemplate = 'Summarize the context.\n\n{{prompt}}';

		new Setting(containerEl)
			.setName('New workflow name')
			.addText((text) => text.setPlaceholder('Weekly Review').onChange((v) => (draftName = v)));

		new Setting(containerEl)
			.setName('Description')
			.addText((text) =>
				text.setPlaceholder('Optional short summary').onChange((v) => (draftDesc = v))
			);

		new Setting(containerEl)
			.setName('Include active note by default')
			.addToggle((toggle) =>
				toggle.setValue(draftIncludeActive).onChange((v) => (draftIncludeActive = v))
			);

		new Setting(containerEl)
			.setName('Prompt template')
			.setDesc(
				'Supports {{prompt}}, {{active_note}}, {{active_note_path}}, {{attached_notes}}, {{selection}}, {{date}}.'
			)
			.addTextArea((area) => {
				area.setValue(draftTemplate).onChange((v) => (draftTemplate = v));
				area.inputEl.rows = 5;
				area.inputEl.style.width = '100%';
			});

		new Setting(containerEl)
			.addButton((btn) =>
				btn
					.setButtonText('Save as Vault Note')
					.setCta()
					.onClick(async () => {
						const name = draftName.trim();
						if (!name) {
							new Notice('Enter a workflow name first.');
							return;
						}
						const wf: AgentWorkflow = {
							id: `vault-${Date.now()}`,
							name,
							description: draftDesc.trim() || undefined,
							includeActiveNote: draftIncludeActive,
							promptTemplate: draftTemplate,
						};
						const file = await createWorkflowMarkdownFile(
							this.app,
							this.plugin.settings.workflowsFolder,
							wf
						);
						new Notice(`Saved workflow to ${file.path}`);
					})
			)
			.addButton((btn) =>
				btn.setButtonText('Add to Settings (data.json)').onClick(async () => {
					const name = draftName.trim();
					if (!name) {
						new Notice('Enter a workflow name first.');
						return;
					}
					const wf: AgentWorkflow = {
						id: `custom-${Date.now()}`,
						name,
						description: draftDesc.trim() || undefined,
						includeActiveNote: draftIncludeActive,
						promptTemplate: draftTemplate,
					};
					this.plugin.settings.customWorkflows = [
						wf,
						...this.plugin.settings.customWorkflows,
					];
					await this.plugin.saveSettings();
					this.display();
					new Notice(`Added workflow "${name}"`);
				})
			);

		for (const wf of this.plugin.settings.customWorkflows) {
			new Setting(containerEl)
				.setName(wf.name)
				.setDesc(wf.description || wf.promptTemplate.slice(0, 80))
				.addButton((btn) =>
					btn
						.setButtonText('Delete')
						.setWarning()
						.onClick(async () => {
							this.plugin.settings.customWorkflows =
								this.plugin.settings.customWorkflows.filter((item) => item.id !== wf.id);
							await this.plugin.saveSettings();
							this.display();
						})
				);
		}

		// Skills
		containerEl.createEl('h3', { text: 'Skills' });

		let skillsStatusEl: HTMLElement | null = null;
		let skillsInputEl: HTMLInputElement | null = null;

		const refreshSkillsFolderStatus = async () => {
			if (!skillsStatusEl) return;
			const folder = normalizeSkillsFolder(this.plugin.settings.skillsFolder);
			const folderExists = Boolean(this.app.vault.getAbstractFileByPath(folder));
			const skills = await loadVaultSkills(this.app, folder);

			if (!folderExists) {
				skillsStatusEl.setText(
					`Folder "${folder}" does not exist yet (will be checked when you create skills).`
				);
				return;
			}

			skillsStatusEl.setText(
				`Found ${skills.length} skill${skills.length === 1 ? '' : 's'} in "${folder}".`
			);
		};

		const skillsFolderSetting = new Setting(containerEl)
			.setName('Skills folder')
			.setDesc('Vault folder containing skill Markdown files (e.g., Skills or Assets/Skills).')
			.addText((text) => {
				skillsInputEl = text.inputEl;
				text
					.setPlaceholder('Skills')
					.setValue(this.plugin.settings.skillsFolder)
					.onChange(async (value) => {
						const normalized = normalizeSkillsFolder(value);
						this.plugin.settings.skillsFolder = normalized;
						await this.plugin.saveSettings();
						await refreshSkillsFolderStatus();
					});
			})
			.addButton((btn) =>
				btn.setButtonText('Scan').onClick(async () => {
					await refreshSkillsFolderStatus();
				})
			)
			.addExtraButton((btn) =>
				btn
					.setIcon('rotate-ccw')
					.setTooltip('Reset to default (Skills)')
					.onClick(async () => {
						this.plugin.settings.skillsFolder = 'Skills';
						if (skillsInputEl) skillsInputEl.value = 'Skills';
						await this.plugin.saveSettings();
						await refreshSkillsFolderStatus();
						new Notice('Agent Harness: Skills folder reset to "Skills".');
					})
			);

		skillsStatusEl = skillsFolderSetting.descEl.createDiv({
			cls: 'setting-item-description',
			text: '',
		});
		void refreshSkillsFolderStatus();

		new Setting(containerEl)
			.setName('Auto-match skills')
			.setDesc('Automatically activate relevant vault skills based on your prompt.')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoMatchSkills).onChange(async (value) => {
					this.plugin.settings.autoMatchSkills = value;
					await this.plugin.saveSettings();
				})
			);
	}

	private renderMemoryTab(containerEl: HTMLElement): void {
		containerEl.createEl('h3', { text: 'Vector Memory' });

		new Setting(containerEl)
			.setName('Enable vector memory')
			.setDesc('Embed completed turns and retrieve semantically similar memories.')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.memoryEnabled).onChange(async (value) => {
					this.plugin.settings.memoryEnabled = value;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName('Embedding endpoint URL')
			.setDesc('OpenAI-compatible embeddings base URL (e.g., http://localhost:1234/v1 or Ollama /v1).')
			.addText((text) =>
				text
					.setPlaceholder('http://localhost:1234/v1')
					.setValue(this.plugin.settings.embeddingEndpointUrl)
					.onChange(async (value) => {
						this.plugin.settings.embeddingEndpointUrl = value.trim();
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Embedding model')
			.setDesc('Model ID used for embeddings.')
			.addText((text) =>
				text
					.setPlaceholder('text-embedding-3-small')
					.setValue(this.plugin.settings.embeddingModel)
					.onChange(async (value) => {
						this.plugin.settings.embeddingModel = value.trim() || 'text-embedding-3-small';
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Embedding API key')
			.setDesc('Optional bearer token for remote embedding providers.')
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('Optional')
					.setValue(this.plugin.settings.embeddingApiKey)
					.onChange(async (value) => {
						this.plugin.settings.embeddingApiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Vector index path')
			.setDesc('Vault JSON file storing memory vectors.')
			.addText((text) =>
				text
					.setPlaceholder('Model/memory-index.json')
					.setValue(this.plugin.settings.memoryIndexPath)
					.onChange(async (value) => {
						this.plugin.settings.memoryIndexPath = normalizeMemoryIndexPath(value);
						await this.plugin.saveSettings();
					})
			)
			.addButton((btn) =>
				btn.setButtonText('Test embedding').onClick(async () => {
					btn.setDisabled(true);
					try {
						const vec = await embedText(getVectorMemoryConfig(this.plugin.settings), 'ping');
						new Notice(`Embedding OK (${vec.length} dimensions).`);
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						new Notice(`Embedding test failed: ${msg}`);
					} finally {
						btn.setDisabled(false);
					}
				})
			);

		new Setting(containerEl)
			.setName('Top K memories')
			.setDesc('Maximum number of semantic memories injected into the system prompt.')
			.addSlider((slider) =>
				slider
					.setLimits(1, 10, 1)
					.setValue(this.plugin.settings.memoryTopK)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.memoryTopK = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Minimum similarity score')
			.setDesc('Cosine similarity threshold (0.0–1.0). Higher = stricter matches.')
			.addSlider((slider) =>
				slider
					.setLimits(0, 0.9, 0.05)
					.setValue(this.plugin.settings.memoryMinScore)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.memoryMinScore = value;
						await this.plugin.saveSettings();
					})
			);

		containerEl.createEl('h4', { text: 'Manage Vector Database' });

		const statusDesc = containerEl.createEl('p', {
			text: 'Checking index status…',
			cls: 'setting-item-description',
		});

		const refreshStatus = async () => {
			const cfg = getVectorMemoryConfig(this.plugin.settings);
			const status = await inspectMemoryIndex(this.app, cfg);
			if (!status.exists) {
				statusDesc.setText(`Index not created yet (${status.path}).`);
			} else if (!status.validJson) {
				statusDesc.setText(`Invalid JSON in ${status.path}: ${status.error}`);
			} else {
				statusDesc.setText(
					`${status.entryCount} entries · ${status.dimensions ?? '?'} dims · model: ${status.storedModel ?? 'unknown'}`
				);
			}
		};
		void refreshStatus();

		new Setting(containerEl)
			.setName('Index vault notes')
			.setDesc('Embed Markdown notes from your vault (first 50 notes) into the vector index.')
			.addButton((btn) =>
				btn.setButtonText('Index notes').onClick(async () => {
					btn.setDisabled(true);
					const cfg = getVectorMemoryConfig(this.plugin.settings);
					try {
						const memory = new VaultVectorMemory();
						const { indexed, skipped } = await memory.indexVaultNotes(this.app, cfg, {
							maxNotes: 50,
							onProgress: (cur, total) => btn.setButtonText(`Indexing ${cur}/${total}...`),
						});
						new Notice(`Indexed ${indexed} notes (${skipped} empty skipped).`);
						await refreshStatus();
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						new Notice(`Note indexing failed: ${msg}`);
					} finally {
						btn.setButtonText('Index notes');
						btn.setDisabled(false);
					}
				})
			);

		new Setting(containerEl)
			.setName('Clear vector index')
			.setDesc('Remove all stored embeddings from memory-index.json (does not delete Markdown notes).')
			.addButton((btn) =>
				btn
					.setButtonText('Clear index')
					.setWarning()
					.onClick(async () => {
						btn.setDisabled(true);
						try {
							const memory = new VaultVectorMemory();
							await memory.clear(this.app, getVectorMemoryConfig(this.plugin.settings));
							new Notice('Vector index cleared.');
							await refreshStatus();
						} catch (err) {
							const msg = err instanceof Error ? err.message : String(err);
							new Notice(`Failed to clear index: ${msg}`);
						} finally {
							btn.setDisabled(false);
						}
					})
			);
	}

	private renderConversationTab(containerEl: HTMLElement): void {
		containerEl.createEl('h3', { text: 'Conversations' });

		new Setting(containerEl)
			.setName('Save conversations as Markdown')
			.setDesc('Automatically save and append each chat session as a Markdown note in your vault.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.saveConversationsAsMarkdown)
					.onChange(async (value) => {
						this.plugin.settings.saveConversationsAsMarkdown = value;
						await this.plugin.saveSettings();
					})
			);

		let convInputEl: HTMLInputElement | null = null;
		new Setting(containerEl)
			.setName('Conversations folder')
			.setDesc('Vault folder where chat transcripts are saved (e.g., Model/conversations or Journal/AI).')
			.addText((text) => {
				convInputEl = text.inputEl;
				text
					.setPlaceholder('Model/conversations')
					.setValue(this.plugin.settings.conversationsFolder)
					.onChange(async (value) => {
						this.plugin.settings.conversationsFolder = normalizeConversationsFolder(value);
						await this.plugin.saveSettings();
					});
			})
			.addExtraButton((btn) =>
				btn
					.setIcon('rotate-ccw')
					.setTooltip('Reset to default (Model/conversations)')
					.onClick(async () => {
						this.plugin.settings.conversationsFolder = 'Model/conversations';
						if (convInputEl) convInputEl.value = 'Model/conversations';
						await this.plugin.saveSettings();
						new Notice('Conversations folder reset to "Model/conversations".');
					})
			);

		new Setting(containerEl)
			.setName('Save reasoning in Markdown')
			.setDesc('Include collapsible reasoning blocks when saving assistant turns.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.saveReasoningInMarkdown)
					.onChange(async (value) => {
						this.plugin.settings.saveReasoningInMarkdown = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Require approval for writes')
			.setDesc('Prompt before file-modifying tool actions are executed.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.requireApprovalForWrites)
					.onChange(async (value) => {
						this.plugin.settings.requireApprovalForWrites = value;
						await this.plugin.saveSettings();
					})
			);
	}
}