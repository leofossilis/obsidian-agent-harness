import { Notice, Plugin } from 'obsidian';

export default class AgentHarnessPlugin extends Plugin {
	override async onload(): Promise<void> {
		this.addCommand({
			id: 'agent-harness-hello',
			name: 'Hello from Agent Harness',
			callback: () => {
				new Notice('Agent Harness plugin loaded!');
			},
		});
	}

	override onunload(): void {
		// cleanup if needed
	}
}