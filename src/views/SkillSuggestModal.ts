import { App, FuzzySuggestModal } from 'obsidian';
import type { AgentSkill } from '../skills/loader';

export class SkillSuggestModal extends FuzzySuggestModal<AgentSkill> {
	constructor(
		app: App,
		private readonly skills: AgentSkill[],
		private readonly onChoose: (skill: AgentSkill) => void
	) {
		super(app);
		this.setPlaceholder('Select a skill to attach…');
	}

	getItems(): AgentSkill[] {
		return this.skills;
	}

	getItemText(skill: AgentSkill): string {
		return skill.description ? `${skill.name} — ${skill.description}` : skill.name;
	}

	onChooseItem(skill: AgentSkill): void {
		this.onChoose(skill);
	}
}