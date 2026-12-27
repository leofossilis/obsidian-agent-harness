import { App, FuzzySuggestModal } from 'obsidian';
import type { AgentWorkflow } from '../workflows/workflows';

export class WorkflowSuggestModal extends FuzzySuggestModal<AgentWorkflow> {
	constructor(
		app: App,
		private readonly workflows: AgentWorkflow[],
		private readonly onChoose: (workflow: AgentWorkflow) => void
	) {
		super(app);
		this.setPlaceholder('Choose a workflow or prompt template…');
	}

	getItems(): AgentWorkflow[] {
		return this.workflows;
	}

	getItemText(workflow: AgentWorkflow): string {
		return workflow.description
			? `${workflow.name} — ${workflow.description}`
			: workflow.name;
	}

	onChooseItem(workflow: AgentWorkflow): void {
		this.onChoose(workflow);
	}
}