import { App, normalizePath, TFile } from 'obsidian';

export interface AgentWorkflow {
	id: string;
	name: string;
	description?: string;
	promptTemplate: string;
	/** Optional skill names to auto-attach when this workflow runs */
	skills?: string[];
	/** Whether to automatically include the active Markdown note if not already attached */
	includeActiveNote?: boolean;
	/** Optional override for model/system framing */
	systemPrefix?: string;
}

export const DEFAULT_WORKFLOWS: AgentWorkflow[] = [
	{
		id: 'summarize-note',
		name: 'Summarize Note',
		description: 'Concise summary + key takeaways + action items',
		includeActiveNote: true,
		promptTemplate: [
			'Summarize the attached/active note clearly.',
			'Return: 1) 3-bullet TL;DR, 2) Key concepts, 3) Action items.',
			'Extra instructions: {{prompt}}',
		].join('\n'),
	},
	{
		id: 'critique-draft',
		name: 'Critique & Rewrite',
		description: 'Identify gaps, strengthen clarity, and provide a tightened revision',
		includeActiveNote: true,
		promptTemplate: [
			'Critique the attached/active draft for structure, accuracy, and clarity.',
			'List top issues first, then provide a revised version.',
			'Focus: {{prompt}}',
		].join('\n'),
	},
	{
		id: 'extract-tasks',
		name: 'Extract Tasks',
		description: 'Turn notes or context into checklist items',
		includeActiveNote: true,
		promptTemplate: [
			'Extract all actionable tasks from the provided context as Markdown checkboxes (`- [ ]`).',
			'Group by priority or project if clear.',
			'{{prompt}}',
		].join('\n'),
	},
];

export interface WorkflowRenderInput {
	userPrompt: string;
	activeNotePath?: string;
	activeNoteContent?: string;
	selectionText?: string;
	attachedNotePaths?: string[];
}

export function renderWorkflowPrompt(
	workflow: AgentWorkflow,
	input: WorkflowRenderInput
): string {
	const today = new Date().toISOString().slice(0, 10);
	const replacements: Record<string, string> = {
		'{{prompt}}': input.userPrompt.trim(),
		'{{date}}': today,
		'{{active_note_path}}': input.activeNotePath ?? '',
		'{{active_note}}': (input.activeNoteContent ?? '').trim(),
		'{{selection}}': (input.selectionText ?? '').trim(),
		'{{attached_notes}}': (input.attachedNotePaths ?? []).join(', '),
	};

	let out = workflow.promptTemplate;
	for (const [token, value] of Object.entries(replacements)) {
		out = out.split(token).join(value);
	}

	// Clean up trailing empty lines when {{prompt}} is blank
	return out
		.split('\n')
		.filter((line) => !/^(Extra instructions|Focus):\s*$/i.test(line.trim()))
		.join('\n')
		.trim();
}

export function serializeWorkflowMarkdown(workflow: AgentWorkflow): string {
	const lines: string[] = ['---'];
	lines.push(`name: ${JSON.stringify(workflow.name)}`);
	if (workflow.description?.trim()) {
		lines.push(`description: ${JSON.stringify(workflow.description.trim())}`);
	}
	lines.push(`includeActiveNote: ${Boolean(workflow.includeActiveNote)}`);
	if (workflow.skills && workflow.skills.length > 0) {
		lines.push(`skills: [${workflow.skills.map((s) => JSON.stringify(s)).join(', ')}]`);
	}
	lines.push('---', '', workflow.promptTemplate.trim(), '');
	return lines.join('\n');
}

export async function createWorkflowMarkdownFile(
	app: App,
	workflowsFolder: string,
	workflow: AgentWorkflow
): Promise<TFile> {
	const folder = normalizePath((workflowsFolder || 'Model/workflows').trim());
	if (!(await app.vault.adapter.exists(folder))) {
		await app.vault.createFolder(folder);
	}

	const slug = workflow.name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '') || 'workflow';
	const filePath = normalizePath(`${folder}/${slug}.md`);

	const content = serializeWorkflowMarkdown(workflow);
	const existing = app.vault.getAbstractFileByPath(filePath);
	if (existing instanceof TFile) {
		await app.vault.modify(existing, content);
		return existing;
	}
	return await app.vault.create(filePath, content);
}

export async function loadVaultWorkflows(
	app: App,
	workflowsFolder?: string,
	fallback: AgentWorkflow[] = DEFAULT_WORKFLOWS
): Promise<AgentWorkflow[]> {
	const folder = (workflowsFolder ?? '').trim();
	if (!folder) return fallback;

	const normalized = normalizePath(folder);
	const files = app.vault
		.getMarkdownFiles()
		.filter((f) => f.path.startsWith(`${normalized}/`));

	if (files.length === 0) return fallback;

	const loaded: AgentWorkflow[] = [];
	for (const file of files) {
		const raw = await app.vault.cachedRead(file);
		const parsed = parseWorkflowMarkdown(file, raw);
		if (parsed) loaded.push(parsed);
	}

	return loaded.length > 0 ? loaded : fallback;
}

function parseWorkflowMarkdown(file: TFile, raw: string): AgentWorkflow | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;

	// Optional YAML frontmatter for name, description, skills, includeActiveNote
	let body = trimmed;
	let name = file.basename;
	let description: string | undefined;
	let includeActiveNote = false;
	let skills: string[] | undefined;

	const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (fmMatch) {
		const fm = fmMatch[1] ?? '';
		body = (fmMatch[2] ?? '').trim();

		const nameMatch = fm.match(/^name:\s*(.+)$/m);
		if (nameMatch?.[1]) name = nameMatch[1].trim().replace(/^["']|["']$/g, '');

		const descMatch = fm.match(/^description:\s*(.+)$/m);
		if (descMatch?.[1]) description = descMatch[1].trim().replace(/^["']|["']$/g, '');

		const activeMatch = fm.match(/^includeActiveNote:\s*(true|false)$/mi);
		if (activeMatch?.[1]) includeActiveNote = activeMatch[1].toLowerCase() === 'true';

		const skillsMatch = fm.match(/^skills:\s*\[([^\]]*)\]/m);
		if (skillsMatch?.[1]) {
			skills = skillsMatch[1]
				.split(',')
				.map((s) => s.trim().replace(/^["']|["']$/g, ''))
				.filter(Boolean);
		}
	}

	if (!body) return null;

	return {
		id: file.path,
		name,
		description,
		includeActiveNote,
		skills,
		promptTemplate: body,
	};
}