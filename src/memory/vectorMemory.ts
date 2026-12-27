import { App, normalizePath, requestUrl } from 'obsidian';

export interface VectorMemoryConfig {
	enabled: boolean;
	endpointUrl: string;
	apiKey?: string;
	model: string;
	topK: number;
	minScore: number;
	indexPath: string;
}

export interface MemoryEntry {
	id: string;
	source: 'conversation' | 'note' | 'skill';
	title: string;
	text: string;
	embedding: number[];
	createdAt: string;
}
export interface MemoryIndexStatus {
	path: string;
	exists: boolean;
	validJson: boolean;
	entryCount: number;
	storedModel?: string;
	dimensions?: number;
	error?: string;
}

export async function inspectMemoryIndex(
	app: App,
	config: Pick<VectorMemoryConfig, 'indexPath'>
): Promise<MemoryIndexStatus> {
	const path = normalizeMemoryIndexPath(config.indexPath);
	const exists = await app.vault.adapter.exists(path);
	if (!exists) {
		return { path, exists: false, validJson: false, entryCount: 0 };
	}

	try {
		const raw = await app.vault.adapter.read(path);
		const parsed = JSON.parse(raw) as Partial<VectorIndexPayload>;
		const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
		const firstDim = entries.find((e) => Array.isArray(e?.embedding))?.embedding?.length;

		return {
			path,
			exists: true,
			validJson: true,
			entryCount: entries.length,
			storedModel: typeof parsed.model === 'string' ? parsed.model : undefined,
			dimensions: firstDim,
		};
	} catch (err) {
		return {
			path,
			exists: true,
			validJson: false,
			entryCount: 0,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

interface VectorIndexPayload {
	version: 1;
	model: string;
	entries: MemoryEntry[];
}

export function normalizeMemoryIndexPath(path: string | undefined): string {
	const cleaned = (path ?? '').trim().replace(/^\/+/, '');
	return normalizePath(cleaned || 'Model/memory-index.json');
}

function normalizeBaseUrl(url: string): string {
	return url.trim().replace(/\/+$/, '');
}

export async function embedText(
	config: Pick<VectorMemoryConfig, 'endpointUrl' | 'apiKey' | 'model'>,
	input: string
): Promise<number[]> {
	const baseUrl = normalizeBaseUrl(config.endpointUrl);
	if (!baseUrl) {
		throw new Error('Embedding endpoint URL is empty.');
	}

	const url = baseUrl.endsWith('/embeddings')
		? baseUrl
		: `${baseUrl}/embeddings`;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	if (config.apiKey?.trim()) {
		headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
	}

	const res = await requestUrl({
		url,
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: config.model.trim() || 'text-embedding-3-small',
			input,
		}),
		throw: false,
	});

	if (res.status < 200 || res.status >= 300) {
		throw new Error(`Embedding HTTP ${res.status}: ${res.text || 'Request failed'}`);
	}

	const data = res.json as {
		data?: Array<{ embedding?: number[] }>;
		embedding?: number[];
	};

	const vector = data.data?.[0]?.embedding ?? data.embedding;
	if (!Array.isArray(vector) || vector.length === 0) {
		throw new Error('Embedding response did not contain a vector.');
	}
	return vector;
}

function cosineSimilarity(a: number[], b: number[]): number {
	if (a.length !== b.length || a.length === 0) return -1;
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		const x = a[i]!;
		const y = b[i]!;
		dot += x * y;
		normA += x * x;
		normB += y * y;
	}
	const denom = Math.sqrt(normA) * Math.sqrt(normB);
	return denom === 0 ? -1 : dot / denom;
}


export class VaultVectorMemory {
	private entries: MemoryEntry[] = [];
	private loadedPath: string | null = null;

	private async ensureParentFolder(app: App, filePath: string): Promise<void> {
		const parts = filePath.split('/').slice(0, -1).filter(Boolean);
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!app.vault.getAbstractFileByPath(current)) {
				await app.vault.createFolder(current);
			}
		}
	}

	async load(app: App, config: VectorMemoryConfig): Promise<void> {
		const indexPath = normalizeMemoryIndexPath(config.indexPath);
		if (this.loadedPath === indexPath) return;

		this.loadedPath = indexPath;
		this.entries = [];

		if (!(await app.vault.adapter.exists(indexPath))) {
			return;
		}

		try {
			const raw = await app.vault.adapter.read(indexPath);
			const parsed = JSON.parse(raw) as Partial<VectorIndexPayload>;
			if (Array.isArray(parsed.entries)) {
				this.entries = parsed.entries.filter(
					(e): e is MemoryEntry =>
						typeof e?.id === 'string' &&
						typeof e?.text === 'string' &&
						Array.isArray(e?.embedding)
				);
			}
		} catch (err) {
			console.warn('[VaultVectorMemory] Failed to load index, starting fresh:', err);
			this.entries = [];
		}
	}

	private async save(app: App, config: VectorMemoryConfig): Promise<void> {
		const indexPath = normalizeMemoryIndexPath(config.indexPath);
		await this.ensureParentFolder(app, indexPath);
		const payload: VectorIndexPayload = {
			version: 1,
			model: config.model,
			entries: this.entries,
		};
		await app.vault.adapter.write(indexPath, JSON.stringify(payload));
	}

	async upsertMemory(
		app: App,
		config: VectorMemoryConfig,
		item: {
			id: string;
			source: MemoryEntry['source'];
			title: string;
			text: string;
		}
	): Promise<void> {
		if (!config.enabled) return;
		const cleanText = item.text.trim();
		if (!cleanText) return;

		await this.load(app, config);
		const embedding = await embedText(config, cleanText.slice(0, 4000));

		const entry: MemoryEntry = {
			id: item.id,
			source: item.source,
			title: item.title,
			text: cleanText,
			embedding,
			createdAt: new Date().toISOString(),
		};

		const existingIdx = this.entries.findIndex((e) => e.id === item.id);
		if (existingIdx >= 0) {
			this.entries[existingIdx] = entry;
		} else {
			this.entries.push(entry);
		}

		await this.save(app, config);
	}

	async search(
		app: App,
		config: VectorMemoryConfig,
		query: string
	): Promise<Array<{ entry: MemoryEntry; score: number }>> {
		if (!config.enabled || !query.trim()) return [];
		await this.load(app, config);
		if (this.entries.length === 0) return [];

		const queryVec = await embedText(config, query.trim().slice(0, 4000));
		const scored = this.entries
			.map((entry) => ({
				entry,
				score: cosineSimilarity(queryVec, entry.embedding),
			}))
			.filter((r) => r.score >= config.minScore)
			.sort((a, b) => b.score - a.score)
			.slice(0, Math.max(1, config.topK || 4));

		return scored;
	}

    // Add inside VaultVectorMemory class in src/memory/vectorMemory.ts

	async listEntries(
		app: App,
		config: VectorMemoryConfig
	): Promise<Array<Omit<MemoryEntry, 'embedding'> & { dimensions: number }>> {
		await this.load(app, config);
		return this.entries.map(({ embedding, ...rest }) => ({
			...rest,
			dimensions: embedding.length,
		}));
	}

	async deleteById(
		app: App,
		config: VectorMemoryConfig,
		id: string
	): Promise<boolean> {
		await this.load(app, config);
		const before = this.entries.length;
		this.entries = this.entries.filter((e) => e.id !== id);
		if (this.entries.length === before) return false;
		await this.save(app, config);
		return true;
	}

	async clear(app: App, config: VectorMemoryConfig): Promise<void> {
		const indexPath = normalizeMemoryIndexPath(config.indexPath);
		this.entries = [];
		this.loadedPath = indexPath;
		await this.save(app, config);
	}

	async indexVaultNotes(
		app: App,
		config: VectorMemoryConfig,
		options?: {
			folder?: string;
			maxNotes?: number;
			chunkSize?: number;
			onProgress?: (current: number, total: number, path: string) => void;
		}
	): Promise<{ indexed: number; skipped: number }> {
		if (!config.enabled) {
			throw new Error('Vector memory is disabled in settings.');
		}

		await this.load(app, config);

		const folderPrefix = options?.folder
			? normalizePath(options.folder.trim()).replace(/\/+$/, '') + '/'
			: '';

		const files = app.vault
			.getMarkdownFiles()
			.filter((f) => (!folderPrefix ? true : f.path.startsWith(folderPrefix)))
			.slice(0, options?.maxNotes ?? 50);

		const chunkSize = options?.chunkSize ?? 1500;
		let indexed = 0;
		let skipped = 0;

		for (let i = 0; i < files.length; i++) {
			const file = files[i]!;
			options?.onProgress?.(i + 1, files.length, file.path);

			const content = (await app.vault.cachedRead(file)).trim();
			if (!content) {
				skipped++;
				continue;
			}

			// Chunk long notes so each vector stays focused
			const chunks: string[] = [];
			for (let start = 0; start < content.length; start += chunkSize) {
				chunks.push(content.slice(start, start + chunkSize));
			}

			for (let c = 0; c < chunks.length; c++) {
				const chunkId = `note:${file.path}#${c}`;
				await this.upsertMemory(app, config, {
					id: chunkId,
					source: 'note',
					title: chunks.length > 1 ? `${file.basename} (part ${c + 1})` : file.basename,
					text: chunks[c]!,
				});
			}
			indexed++;
		}

		return { indexed, skipped };
	}
}

export function formatMemoriesForPrompt(
	results: Array<{ entry: MemoryEntry; score: number }>
): string {
	if (!results.length) return '';
	const lines = results.map(
		({ entry, score }) =>
			`- [${entry.source} · ${entry.title} · ${score.toFixed(2)}] ${entry.text.slice(0, 500)}`
	);
	return [
		'## Relevant Memory',
		'Use these retrieved memories only if relevant to the current turn:',
		...lines,
	].join('\n');
}