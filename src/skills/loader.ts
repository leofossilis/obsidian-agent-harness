import { App, TFile, normalizePath } from 'obsidian';

export function normalizeSkillsFolder(folder: string | undefined): string {
	const cleaned = (folder ?? '').trim().replace(/^\/+|\/+$/g, '');
	return cleaned ? normalizePath(cleaned) : 'Skills';
}

export interface AgentSkill {
	id: string;
	name: string;
	description: string;
	path: string;
	triggers: string[];
	alwaysOn: boolean;
	body: string;
}

function parseFrontmatter(raw: string): {
	meta: Record<string, string | string[] | boolean>;
	body: string;
} {
	const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
	if (!match) {
		return { meta: {}, body: raw.trim() };
	}

	const [, fmBlock, body] = match;
	const meta: Record<string, string | string[] | boolean> = {};
	let currentKey: string | null = null;

	for (const line of (fmBlock ?? '').split(/\r?\n/)) {
		const listMatch = line.match(/^\s*-\s+(.+)$/);
		if (listMatch && currentKey) {
			const existing = meta[currentKey];
			const arr = Array.isArray(existing) ? existing : [];
			arr.push(listMatch[1]!.trim().replace(/^["']|["']$/g, ''));
			meta[currentKey] = arr;
			continue;
		}

		const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
		if (!kvMatch) continue;

		const key = kvMatch[1]!.trim();
		const rawVal = kvMatch[2]!.trim();
		currentKey = key;

		if (!rawVal) {
			meta[key] = [];
		} else if (rawVal === 'true' || rawVal === 'false') {
			meta[key] = rawVal === 'true';
		} else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
			meta[key] = rawVal
				.slice(1, -1)
				.split(',')
				.map((s) => s.trim().replace(/^["']|["']$/g, ''))
				.filter(Boolean);
		} else {
			meta[key] = rawVal.replace(/^["']|["']$/g, '');
		}
	}

	return { meta, body: (body ?? '').trim() };
}

export async function loadVaultSkills(
	app: App,
	skillsFolder: string
): Promise<AgentSkill[]> {
	const folder = normalizePath(skillsFolder.trim() || 'Skills');
	const files = app.vault
		.getMarkdownFiles()
		.filter((f) => {
			const p = normalizePath(f.path);
			if (!(p === folder || p.startsWith(`${folder}/`))) return false;
			return f.name === 'SKILL.md' || !p.includes('/references/');
		});

	const skills: AgentSkill[] = [];

	for (const file of files) {
		const raw = await app.vault.cachedRead(file);
		const { meta, body } = parseFrontmatter(raw);
		if (!body) continue;

		const fallbackName =
			file.name.toLowerCase() === 'skill.md'
				? file.parent?.name || file.basename
				: file.basename;

		const name = typeof meta.name === 'string' && meta.name ? meta.name : fallbackName;
		const description = typeof meta.description === 'string' ? meta.description : '';
		const triggers = Array.isArray(meta.triggers)
			? meta.triggers.map((t) => t.toLowerCase())
			: [];
		const alwaysOn = meta.alwaysOn === true;

		skills.push({
			id: normalizePath(file.path),
			name,
			description,
			path: file.path,
			triggers,
			alwaysOn,
			body,
		});
	}

	return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export function selectActiveSkills(
	skills: AgentSkill[],
	prompt: string,
	options: {
		enabledIds?: string[];
		autoMatch?: boolean;
		maxSkills?: number;
	} = {}
): AgentSkill[] {
	const enabledSet = options.enabledIds ? new Set(options.enabledIds) : null;
	const autoMatch = options.autoMatch ?? true;
	const maxSkills = options.maxSkills ?? 4;
	const q = prompt.toLowerCase();

	const selected: AgentSkill[] = [];
	const seen = new Set<string>();

	for (const skill of skills) {
		const explicitlyEnabled = enabledSet ? enabledSet.has(skill.id) : true;
		const matchedTrigger =
			autoMatch &&
			(skill.alwaysOn ||
				skill.triggers.some((t) => t.length > 1 && q.includes(t)));

		if (explicitlyEnabled || matchedTrigger) {
			if (!seen.has(skill.id)) {
				seen.add(skill.id);
				selected.push(skill);
			}
		}
		if (selected.length >= maxSkills) break;
	}

	return selected;
}

export function formatSkillsForPrompt(skills: AgentSkill[]): string {
	if (!skills.length) return '';
	const blocks = skills.map((s) =>
		[
			`### Skill: ${s.name}`,
			s.description ? `Description: ${s.description}` : '',
			s.body,
		]
			.filter(Boolean)
			.join('\n')
	);

	return [
		'## Active Vault Skills',
		'Follow these instructions when applicable to the user request:',
		'',
		blocks.join('\n\n---\n\n'),
	].join('\n');
}