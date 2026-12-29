"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => AgentHarnessPlugin,
  normalizeSkillsFolder: () => normalizeSkillsFolder2
});
module.exports = __toCommonJS(main_exports);
var import_obsidian13 = require("obsidian");

// src/views/AgentHarnessView.ts
var import_obsidian11 = require("obsidian");

// src/llm/client.ts
var import_obsidian = require("obsidian");
function normalizeBaseUrl(url) {
  return url.trim().replace(/\/+$/, "");
}
function splitThinkTags(rawText) {
  const reasoningParts = [];
  const cleaned = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner) => {
    const trimmed = inner.trim();
    if (trimmed) reasoningParts.push(trimmed);
    return "";
  });
  return {
    text: cleaned.trim(),
    reasoning: reasoningParts.join("\n\n")
  };
}
async function callModel(settings, messages, signal) {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const baseUrl = normalizeBaseUrl(settings.endpointUrl);
  if (!baseUrl) {
    throw new Error("Endpoint URL is empty. Set it in Agent Harness settings.");
  }
  switch (settings.provider) {
    case "anthropic":
      return callAnthropic(baseUrl, settings, messages);
    case "lm-studio":
    case "ollama":
    case "openai-compatible":
    default:
      return callOpenAICompatible(baseUrl, settings, messages);
  }
}
async function streamModel(settings, messages, callbacks, signal) {
  const baseUrl = normalizeBaseUrl(settings.endpointUrl);
  if (!baseUrl) {
    throw new Error("Endpoint URL is empty. Set it in Agent Harness settings.");
  }
  if (settings.provider === "anthropic" || typeof fetch !== "function") {
    const res = await callModel(settings, messages, signal);
    if (res.reasoning) callbacks.onReasoningDelta?.(res.reasoning);
    if (res.text) callbacks.onTextDelta?.(res.text);
    return res;
  }
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = {
    "Content-Type": "application/json"
  };
  if (settings.apiKey) {
    headers["Authorization"] = `Bearer ${settings.apiKey}`;
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: settings.model || "local-model",
      temperature: 0.2,
      stream: true,
      messages
    })
  });
  if (!response.ok || !response.body) {
    const fallback = await callModel(settings, messages, signal);
    if (fallback.reasoning) callbacks.onReasoningDelta?.(fallback.reasoning);
    if (fallback.text) callbacks.onTextDelta?.(fallback.text);
    return fallback;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let rawContent = "";
  let fieldReasoning = "";
  let modelName = settings.model;
  let inThinkTag = false;
  let thinkBuffer = "";
  const emitContentChunk = (chunk) => {
    rawContent += chunk;
    let i = 0;
    while (i < chunk.length) {
      if (!inThinkTag) {
        const openIdx = chunk.toLowerCase().indexOf("<think>", i);
        if (openIdx === -1) {
          const visible2 = chunk.slice(i);
          if (visible2) callbacks.onTextDelta?.(visible2);
          break;
        }
        const visible = chunk.slice(i, openIdx);
        if (visible) callbacks.onTextDelta?.(visible);
        inThinkTag = true;
        thinkBuffer = "";
        i = openIdx + "<think>".length;
      } else {
        const closeIdx = chunk.toLowerCase().indexOf("</think>", i);
        if (closeIdx === -1) {
          const part2 = chunk.slice(i);
          thinkBuffer += part2;
          callbacks.onReasoningDelta?.(part2);
          break;
        }
        const part = chunk.slice(i, closeIdx);
        thinkBuffer += part;
        callbacks.onReasoningDelta?.(part);
        inThinkTag = false;
        i = closeIdx + "</think>".length;
      }
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        if (parsed.model) modelName = parsed.model;
        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;
        const rDelta = delta.reasoning_content ?? delta.reasoning;
        if (rDelta) {
          fieldReasoning += rDelta;
          callbacks.onReasoningDelta?.(rDelta);
        }
        if (delta.content) {
          emitContentChunk(delta.content);
        }
      } catch {
      }
    }
  }
  const split = splitThinkTags(rawContent);
  const combinedReasoning = [fieldReasoning.trim(), thinkBuffer.trim(), split.reasoning].filter(Boolean).filter((v, idx, arr) => arr.indexOf(v) === idx).join("\n\n");
  return {
    text: split.text || rawContent.trim(),
    reasoning: combinedReasoning || void 0,
    model: modelName
  };
}
async function callOpenAICompatible(baseUrl, settings, messages) {
  const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = {
    "Content-Type": "application/json"
  };
  if (settings.apiKey) {
    headers["Authorization"] = `Bearer ${settings.apiKey}`;
  }
  const res = await (0, import_obsidian.requestUrl)({
    url,
    method: "POST",
    headers,
    body: JSON.stringify({
      model: settings.model || "local-model",
      temperature: 0.2,
      messages
    }),
    throw: false
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}: ${res.text || "Model request failed"}`);
  }
  const data = res.json;
  const msg = data.choices?.[0]?.message;
  const rawContent = msg?.content ?? "";
  const fieldReasoning = (msg?.reasoning_content ?? msg?.reasoning ?? "").trim();
  const parsed = splitThinkTags(rawContent);
  const combinedReasoning = [fieldReasoning, parsed.reasoning].filter(Boolean).join("\n\n");
  return {
    text: parsed.text,
    reasoning: combinedReasoning || void 0,
    model: data.model ?? settings.model,
    raw: data
  };
}
async function callAnthropic(baseUrl, settings, messages) {
  const url = baseUrl.endsWith("/messages") ? baseUrl : `${baseUrl}/v1/messages`;
  const systemParts = messages.filter((m) => m.role === "system").map((m) => m.content);
  const chatMessages = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
  const headers = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01"
  };
  if (settings.apiKey) {
    headers["x-api-key"] = settings.apiKey;
  }
  const res = await (0, import_obsidian.requestUrl)({
    url,
    method: "POST",
    headers,
    body: JSON.stringify({
      model: settings.model || "claude-3-5-sonnet-latest",
      max_tokens: 1024,
      system: systemParts.join("\n\n") || void 0,
      messages: chatMessages
    }),
    throw: false
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Anthropic HTTP ${res.status}: ${res.text || "Request failed"}`);
  }
  const data = res.json;
  const blocks = data.content ?? [];
  const reasoning = blocks.filter((b) => b.type === "thinking" && typeof b.thinking === "string").map((b) => b.thinking).join("\n\n").trim();
  const text = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("").trim();
  return {
    text,
    reasoning: reasoning || void 0,
    model: data.model ?? settings.model,
    raw: data
  };
}

// src/mcp/client.ts
var import_obsidian2 = require("obsidian");
function normalizeUrl(url) {
  return url.trim().replace(/\/+$/, "");
}
async function rpcCall(server, method, params, id = 1) {
  const url = normalizeUrl(server.url);
  if (!url) throw new Error(`MCP server "${server.name}" has an empty URL.`);
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream"
  };
  if (server.apiKey?.trim()) {
    headers["Authorization"] = `Bearer ${server.apiKey.trim()}`;
  }
  const res = await (0, import_obsidian2.requestUrl)({
    url,
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: params ?? {}
    }),
    throw: false
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}: ${res.text || "MCP request failed"}`);
  }
  let payloadText = res.text.trim();
  if (payloadText.startsWith("data:") || payloadText.includes("\ndata:")) {
    const dataLines = payloadText.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter((l) => l && l !== "[DONE]");
    payloadText = dataLines[dataLines.length - 1] ?? "{}";
  }
  const parsed = JSON.parse(payloadText);
  if (parsed.error) {
    throw new Error(`MCP error ${parsed.error.code}: ${parsed.error.message}`);
  }
  return parsed.result;
}
async function initializeMcpServer(server) {
  await rpcCall(server, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "obsidian-agent-harness", version: "0.1.0" }
  });
}
async function listMcpTools(server) {
  try {
    await initializeMcpServer(server);
  } catch {
  }
  const result = await rpcCall(server, "tools/list", {}, 2);
  return (result?.tools ?? []).map((t) => ({
    serverId: server.id,
    serverName: server.name,
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema
  }));
}
async function discoverAllMcpTools(servers) {
  const tools = [];
  const errors = [];
  for (const server of servers) {
    if (!server.enabled || !server.url.trim()) continue;
    try {
      const serverTools = await listMcpTools(server);
      tools.push(...serverTools);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${server.name}: ${msg}`);
    }
  }
  return { tools, errors };
}
function formatMcpToolsForPrompt(tools) {
  if (!tools.length) return "";
  const lines = tools.map((t) => {
    const desc = t.description ? ` \u2014 ${t.description}` : "";
    return `- \`${t.serverName}/${t.name}\`${desc}`;
  });
  return [
    "## Available MCP Tools",
    "The following external MCP tools are connected and available:",
    ...lines
  ].join("\n");
}

// src/memory/vectorMemory.ts
var import_obsidian3 = require("obsidian");
async function inspectMemoryIndex(app, config) {
  const path = normalizeMemoryIndexPath(config.indexPath);
  const exists = await app.vault.adapter.exists(path);
  if (!exists) {
    return { path, exists: false, validJson: false, entryCount: 0 };
  }
  try {
    const raw = await app.vault.adapter.read(path);
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const firstDim = entries.find((e) => Array.isArray(e?.embedding))?.embedding?.length;
    return {
      path,
      exists: true,
      validJson: true,
      entryCount: entries.length,
      storedModel: typeof parsed.model === "string" ? parsed.model : void 0,
      dimensions: firstDim
    };
  } catch (err) {
    return {
      path,
      exists: true,
      validJson: false,
      entryCount: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
function normalizeMemoryIndexPath(path) {
  const cleaned = (path ?? "").trim().replace(/^\/+/, "");
  return (0, import_obsidian3.normalizePath)(cleaned || "Model/memory-index.json");
}
function normalizeBaseUrl2(url) {
  return url.trim().replace(/\/+$/, "");
}
async function embedText(config, input) {
  const baseUrl = normalizeBaseUrl2(config.endpointUrl);
  if (!baseUrl) {
    throw new Error("Embedding endpoint URL is empty.");
  }
  const url = baseUrl.endsWith("/embeddings") ? baseUrl : `${baseUrl}/embeddings`;
  const headers = {
    "Content-Type": "application/json"
  };
  if (config.apiKey?.trim()) {
    headers["Authorization"] = `Bearer ${config.apiKey.trim()}`;
  }
  const res = await (0, import_obsidian3.requestUrl)({
    url,
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model.trim() || "text-embedding-3-small",
      input
    }),
    throw: false
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Embedding HTTP ${res.status}: ${res.text || "Request failed"}`);
  }
  const data = res.json;
  const vector = data.data?.[0]?.embedding ?? data.embedding;
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error("Embedding response did not contain a vector.");
  }
  return vector;
}
function cosineSimilarity(a, b) {
  if (a.length !== b.length || a.length === 0) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? -1 : dot / denom;
}
var VaultVectorMemory = class {
  entries = [];
  loadedPath = null;
  async ensureParentFolder(app, filePath) {
    const parts = filePath.split("/").slice(0, -1).filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!app.vault.getAbstractFileByPath(current)) {
        await app.vault.createFolder(current);
      }
    }
  }
  async load(app, config) {
    const indexPath = normalizeMemoryIndexPath(config.indexPath);
    if (this.loadedPath === indexPath) return;
    this.loadedPath = indexPath;
    this.entries = [];
    if (!await app.vault.adapter.exists(indexPath)) {
      return;
    }
    try {
      const raw = await app.vault.adapter.read(indexPath);
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.entries)) {
        this.entries = parsed.entries.filter(
          (e) => typeof e?.id === "string" && typeof e?.text === "string" && Array.isArray(e?.embedding)
        );
      }
    } catch (err) {
      console.warn("[VaultVectorMemory] Failed to load index, starting fresh:", err);
      this.entries = [];
    }
  }
  async save(app, config) {
    const indexPath = normalizeMemoryIndexPath(config.indexPath);
    await this.ensureParentFolder(app, indexPath);
    const payload = {
      version: 1,
      model: config.model,
      entries: this.entries
    };
    await app.vault.adapter.write(indexPath, JSON.stringify(payload));
  }
  async upsertMemory(app, config, item) {
    if (!config.enabled) return;
    const cleanText = item.text.trim();
    if (!cleanText) return;
    await this.load(app, config);
    const embedding = await embedText(config, cleanText.slice(0, 4e3));
    const entry = {
      id: item.id,
      source: item.source,
      title: item.title,
      text: cleanText,
      embedding,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const existingIdx = this.entries.findIndex((e) => e.id === item.id);
    if (existingIdx >= 0) {
      this.entries[existingIdx] = entry;
    } else {
      this.entries.push(entry);
    }
    await this.save(app, config);
  }
  async search(app, config, query) {
    if (!config.enabled || !query.trim()) return [];
    await this.load(app, config);
    if (this.entries.length === 0) return [];
    const queryVec = await embedText(config, query.trim().slice(0, 4e3));
    const scored = this.entries.map((entry) => ({
      entry,
      score: cosineSimilarity(queryVec, entry.embedding)
    })).filter((r) => r.score >= config.minScore).sort((a, b) => b.score - a.score).slice(0, Math.max(1, config.topK || 4));
    return scored;
  }
  // Add inside VaultVectorMemory class in src/memory/vectorMemory.ts
  async listEntries(app, config) {
    await this.load(app, config);
    return this.entries.map(({ embedding, ...rest }) => ({
      ...rest,
      dimensions: embedding.length
    }));
  }
  async deleteById(app, config, id) {
    await this.load(app, config);
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length === before) return false;
    await this.save(app, config);
    return true;
  }
  async clear(app, config) {
    const indexPath = normalizeMemoryIndexPath(config.indexPath);
    this.entries = [];
    this.loadedPath = indexPath;
    await this.save(app, config);
  }
  async indexVaultNotes(app, config, options) {
    if (!config.enabled) {
      throw new Error("Vector memory is disabled in settings.");
    }
    await this.load(app, config);
    const folderPrefix = options?.folder ? (0, import_obsidian3.normalizePath)(options.folder.trim()).replace(/\/+$/, "") + "/" : "";
    const files = app.vault.getMarkdownFiles().filter((f) => !folderPrefix ? true : f.path.startsWith(folderPrefix)).slice(0, options?.maxNotes ?? 50);
    const chunkSize = options?.chunkSize ?? 1500;
    let indexed = 0;
    let skipped = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      options?.onProgress?.(i + 1, files.length, file.path);
      const content = (await app.vault.cachedRead(file)).trim();
      if (!content) {
        skipped++;
        continue;
      }
      const chunks = [];
      for (let start = 0; start < content.length; start += chunkSize) {
        chunks.push(content.slice(start, start + chunkSize));
      }
      for (let c = 0; c < chunks.length; c++) {
        const chunkId = `note:${file.path}#${c}`;
        await this.upsertMemory(app, config, {
          id: chunkId,
          source: "note",
          title: chunks.length > 1 ? `${file.basename} (part ${c + 1})` : file.basename,
          text: chunks[c]
        });
      }
      indexed++;
    }
    return { indexed, skipped };
  }
};
function formatMemoriesForPrompt(results) {
  if (!results.length) return "";
  const lines = results.map(
    ({ entry, score }) => `- [${entry.source} \xB7 ${entry.title} \xB7 ${score.toFixed(2)}] ${entry.text.slice(0, 500)}`
  );
  return [
    "## Relevant Memory",
    "Use these retrieved memories only if relevant to the current turn:",
    ...lines
  ].join("\n");
}

// src/settings.ts
var import_obsidian7 = require("obsidian");

// src/skills/loader.ts
var import_obsidian4 = require("obsidian");
function normalizeSkillsFolder(folder) {
  const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? (0, import_obsidian4.normalizePath)(cleaned) : "Skills";
}
function parseFrontmatter(raw) {
  const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: raw.trim() };
  }
  const [, fmBlock, body] = match;
  const meta = {};
  let currentKey = null;
  for (const line of (fmBlock ?? "").split(/\r?\n/)) {
    const listMatch = line.match(/^\s*-\s+(.+)$/);
    if (listMatch && currentKey) {
      const existing = meta[currentKey];
      const arr = Array.isArray(existing) ? existing : [];
      arr.push(listMatch[1].trim().replace(/^["']|["']$/g, ""));
      meta[currentKey] = arr;
      continue;
    }
    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) continue;
    const key = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();
    currentKey = key;
    if (!rawVal) {
      meta[key] = [];
    } else if (rawVal === "true" || rawVal === "false") {
      meta[key] = rawVal === "true";
    } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      meta[key] = rawVal.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    } else {
      meta[key] = rawVal.replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: (body ?? "").trim() };
}
async function loadVaultSkills(app, skillsFolder) {
  const folder = (0, import_obsidian4.normalizePath)(skillsFolder.trim() || "Skills");
  const files = app.vault.getMarkdownFiles().filter((f) => {
    const p = (0, import_obsidian4.normalizePath)(f.path);
    if (!(p === folder || p.startsWith(`${folder}/`))) return false;
    return f.name === "SKILL.md" || !p.includes("/references/");
  });
  const skills = [];
  for (const file of files) {
    const raw = await app.vault.cachedRead(file);
    const { meta, body } = parseFrontmatter(raw);
    if (!body) continue;
    const fallbackName = file.name.toLowerCase() === "skill.md" ? file.parent?.name || file.basename : file.basename;
    const name = typeof meta.name === "string" && meta.name ? meta.name : fallbackName;
    const description = typeof meta.description === "string" ? meta.description : "";
    const triggers = Array.isArray(meta.triggers) ? meta.triggers.map((t) => t.toLowerCase()) : [];
    const alwaysOn = meta.alwaysOn === true;
    skills.push({
      id: (0, import_obsidian4.normalizePath)(file.path),
      name,
      description,
      path: file.path,
      triggers,
      alwaysOn,
      body
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}
function selectActiveSkills(skills, prompt, options = {}) {
  const enabledSet = options.enabledIds ? new Set(options.enabledIds) : null;
  const autoMatch = options.autoMatch ?? true;
  const maxSkills = options.maxSkills ?? 4;
  const q = prompt.toLowerCase();
  const selected = [];
  const seen = /* @__PURE__ */ new Set();
  for (const skill of skills) {
    const explicitlyEnabled = enabledSet ? enabledSet.has(skill.id) : true;
    const matchedTrigger = autoMatch && (skill.alwaysOn || skill.triggers.some((t) => t.length > 1 && q.includes(t)));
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
function formatSkillsForPrompt(skills) {
  if (!skills.length) return "";
  const blocks = skills.map(
    (s) => [
      `### Skill: ${s.name}`,
      s.description ? `Description: ${s.description}` : "",
      s.body
    ].filter(Boolean).join("\n")
  );
  return [
    "## Active Vault Skills",
    "Follow these instructions when applicable to the user request:",
    "",
    blocks.join("\n\n---\n\n")
  ].join("\n");
}

// src/workflows/workflows.ts
var import_obsidian5 = require("obsidian");
var DEFAULT_WORKFLOWS = [
  {
    id: "summarize-note",
    name: "Summarize Note",
    description: "Concise summary + key takeaways + action items",
    includeActiveNote: true,
    promptTemplate: [
      "Summarize the attached/active note clearly.",
      "Return: 1) 3-bullet TL;DR, 2) Key concepts, 3) Action items.",
      "Extra instructions: {{prompt}}"
    ].join("\n")
  },
  {
    id: "critique-draft",
    name: "Critique & Rewrite",
    description: "Identify gaps, strengthen clarity, and provide a tightened revision",
    includeActiveNote: true,
    promptTemplate: [
      "Critique the attached/active draft for structure, accuracy, and clarity.",
      "List top issues first, then provide a revised version.",
      "Focus: {{prompt}}"
    ].join("\n")
  },
  {
    id: "extract-tasks",
    name: "Extract Tasks",
    description: "Turn notes or context into checklist items",
    includeActiveNote: true,
    promptTemplate: [
      "Extract all actionable tasks from the provided context as Markdown checkboxes (`- [ ]`).",
      "Group by priority or project if clear.",
      "{{prompt}}"
    ].join("\n")
  }
];
function renderWorkflowPrompt(workflow, input) {
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const replacements = {
    "{{prompt}}": input.userPrompt.trim(),
    "{{date}}": today,
    "{{active_note_path}}": input.activeNotePath ?? "",
    "{{active_note}}": (input.activeNoteContent ?? "").trim(),
    "{{selection}}": (input.selectionText ?? "").trim(),
    "{{attached_notes}}": (input.attachedNotePaths ?? []).join(", ")
  };
  let out = workflow.promptTemplate;
  for (const [token, value] of Object.entries(replacements)) {
    out = out.split(token).join(value);
  }
  return out.split("\n").filter((line) => !/^(Extra instructions|Focus):\s*$/i.test(line.trim())).join("\n").trim();
}
function serializeWorkflowMarkdown(workflow) {
  const lines = ["---"];
  lines.push(`name: ${JSON.stringify(workflow.name)}`);
  if (workflow.description?.trim()) {
    lines.push(`description: ${JSON.stringify(workflow.description.trim())}`);
  }
  lines.push(`includeActiveNote: ${Boolean(workflow.includeActiveNote)}`);
  if (workflow.skills && workflow.skills.length > 0) {
    lines.push(`skills: [${workflow.skills.map((s) => JSON.stringify(s)).join(", ")}]`);
  }
  lines.push("---", "", workflow.promptTemplate.trim(), "");
  return lines.join("\n");
}
async function createWorkflowMarkdownFile(app, workflowsFolder, workflow) {
  const folder = (0, import_obsidian5.normalizePath)((workflowsFolder || "Model/workflows").trim());
  if (!await app.vault.adapter.exists(folder)) {
    await app.vault.createFolder(folder);
  }
  const slug = workflow.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workflow";
  const filePath = (0, import_obsidian5.normalizePath)(`${folder}/${slug}.md`);
  const content = serializeWorkflowMarkdown(workflow);
  const existing = app.vault.getAbstractFileByPath(filePath);
  if (existing instanceof import_obsidian5.TFile) {
    await app.vault.modify(existing, content);
    return existing;
  }
  return await app.vault.create(filePath, content);
}
async function loadVaultWorkflows(app, workflowsFolder, fallback = DEFAULT_WORKFLOWS) {
  const folder = (workflowsFolder ?? "").trim();
  if (!folder) return fallback;
  const normalized = (0, import_obsidian5.normalizePath)(folder);
  const files = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${normalized}/`));
  if (files.length === 0) return fallback;
  const loaded = [];
  for (const file of files) {
    const raw = await app.vault.cachedRead(file);
    const parsed = parseWorkflowMarkdown(file, raw);
    if (parsed) loaded.push(parsed);
  }
  return loaded.length > 0 ? loaded : fallback;
}
function parseWorkflowMarkdown(file, raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let body = trimmed;
  let name = file.basename;
  let description;
  let includeActiveNote = false;
  let skills;
  const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1] ?? "";
    body = (fmMatch[2] ?? "").trim();
    const nameMatch = fm.match(/^name:\s*(.+)$/m);
    if (nameMatch?.[1]) name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
    const descMatch = fm.match(/^description:\s*(.+)$/m);
    if (descMatch?.[1]) description = descMatch[1].trim().replace(/^["']|["']$/g, "");
    const activeMatch = fm.match(/^includeActiveNote:\s*(true|false)$/mi);
    if (activeMatch?.[1]) includeActiveNote = activeMatch[1].toLowerCase() === "true";
    const skillsMatch = fm.match(/^skills:\s*\[([^\]]*)\]/m);
    if (skillsMatch?.[1]) {
      skills = skillsMatch[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    }
  }
  if (!body) return null;
  return {
    id: file.path,
    name,
    description,
    includeActiveNote,
    skills,
    promptTemplate: body
  };
}

// src/storage/conversationStore.ts
var import_obsidian6 = require("obsidian");
function normalizeConversationsFolder(folder) {
  const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? (0, import_obsidian6.normalizePath)(cleaned) : "Agent Harness/Chats";
}
function sanitizeFileName(input) {
  return input.replace(/[\\/:*?"<>|#^[\]]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 60) || "Conversation";
}
function formatTimestamp(date) {
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}
function formatFileStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}
var MarkdownConversationStore = class {
  currentFilePath = null;
  sessionStartedAt = /* @__PURE__ */ new Date();
  initialized = false;
  resetSession() {
    this.currentFilePath = null;
    this.sessionStartedAt = /* @__PURE__ */ new Date();
    this.initialized = false;
  }
  getCurrentFilePath() {
    return this.currentFilePath;
  }
  async ensureFolder(app, folderPath) {
    const parts = folderPath.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!app.vault.getAbstractFileByPath(current)) {
        await app.vault.createFolder(current);
      }
    }
  }
  async ensureFile(app, folderPath, firstPrompt, meta) {
    await this.ensureFolder(app, folderPath);
    if (this.currentFilePath) {
      const existing = app.vault.getAbstractFileByPath(this.currentFilePath);
      if (existing instanceof import_obsidian6.TFile) {
        return existing;
      }
    }
    const slug = sanitizeFileName(firstPrompt);
    const stamp = formatFileStamp(this.sessionStartedAt);
    const basePath = (0, import_obsidian6.normalizePath)(`${folderPath}/${stamp} - ${slug}.md`);
    let filePath = basePath;
    let counter = 2;
    while (app.vault.getAbstractFileByPath(filePath)) {
      filePath = (0, import_obsidian6.normalizePath)(`${folderPath}/${stamp} - ${slug} (${counter}).md`);
      counter++;
    }
    const frontmatter = [
      "---",
      `created: "${formatTimestamp(this.sessionStartedAt)}"`,
      `provider: "${meta.provider}"`,
      `model: "${meta.model}"`,
      "tags:",
      "  - agent-harness",
      "  - chat",
      "---",
      "",
      `# ${slug}`,
      ""
    ].join("\n");
    const file = await app.vault.create(filePath, frontmatter);
    this.currentFilePath = file.path;
    this.initialized = true;
    return file;
  }
  async appendTurn(app, options, turn) {
    if (!options.enabled) return null;
    const folderPath = normalizeConversationsFolder(options.folder);
    const file = await this.ensureFile(app, folderPath, turn.userPrompt, {
      provider: turn.provider,
      model: turn.model
    });
    const now = formatTimestamp(/* @__PURE__ */ new Date());
    const blocks = [];
    if (this.initialized && turn.skillsUsed && turn.skillsUsed.length > 0) {
      blocks.push(`> Skills active: ${turn.skillsUsed.join(", ")}`, "");
    }
    blocks.push(`## You \xB7 ${now}`, "", turn.userPrompt.trim(), "");
    if (options.includeReasoning && turn.reasoning?.trim()) {
      blocks.push(
        "<details>",
        "<summary>Reasoning</summary>",
        "",
        turn.reasoning.trim(),
        "",
        "</details>",
        ""
      );
    }
    blocks.push(`## Agent \xB7 ${now}`, "", turn.assistantText.trim(), "");
    await app.vault.append(file, blocks.join("\n"));
    return file.path;
  }
  async exportHistory(app, options, messages, meta) {
    if (!messages.length) return null;
    const folderPath = normalizeConversationsFolder(options.folder);
    const firstUser = messages.find((m) => m.role === "user")?.content ?? "Exported Chat";
    const file = await this.ensureFile(app, folderPath, firstUser, meta);
    const lines = messages.filter((m) => m.role !== "system").map((m) => `## ${m.role === "user" ? "You" : "Agent"}

${m.content.trim()}
`);
    await app.vault.append(file, lines.join("\n"));
    return file.path;
  }
};

// src/settings.ts
var PROVIDER_DEFAULT_ENDPOINTS = {
  "lm-studio": "http://localhost:1234/v1",
  "openai-compatible": "http://localhost:1234/v1",
  ollama: "http://localhost:11434/v1",
  anthropic: "https://api.anthropic.com"
};
var DEFAULT_SETTINGS = {
  provider: "lm-studio",
  endpointUrl: PROVIDER_DEFAULT_ENDPOINTS["lm-studio"],
  apiKey: "",
  model: "google/gemma-4-e2b",
  availableModels: [],
  showDefaultModelInSidebar: true,
  skillsFolder: "Skills",
  enabledSkillIds: [],
  autoMatchSkills: true,
  saveConversationsAsMarkdown: true,
  conversationsFolder: "Model/conversations",
  saveReasoningInMarkdown: true,
  mcpServers: [],
  maxTurns: 8,
  requireApprovalForWrites: true,
  memoryEnabled: false,
  embeddingEndpointUrl: "http://localhost:1234/v1",
  embeddingApiKey: "",
  embeddingModel: "text-embedding-3-small",
  memoryTopK: 4,
  memoryMinScore: 0.25,
  memoryIndexPath: "Model/memory-index.json",
  workflowsFolder: "Model/workflows",
  customWorkflows: DEFAULT_WORKFLOWS,
  inlineCompletionModel: "google/gemma-4-e2b"
};
function normalizeBaseUrl3(url) {
  return url.trim().replace(/\/+$/, "");
}
function extractModelIds(payload) {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload;
  const rawList = [
    ...Array.isArray(obj.data) ? obj.data.map((m) => m?.id ?? m?.name) : [],
    ...Array.isArray(obj.models) ? obj.models.map((m) => m?.model ?? m?.name ?? m?.id) : []
  ];
  return Array.from(
    new Set(rawList.filter((id) => typeof id === "string" && id.trim().length > 0))
  );
}
async function fetchAvailableModels(settings) {
  const baseUrl = normalizeBaseUrl3(settings.endpointUrl);
  if (!baseUrl) {
    throw new Error("Endpoint URL is empty.");
  }
  if (settings.provider === "anthropic") {
    const url = baseUrl.endsWith("/models") ? baseUrl : `${baseUrl}/v1/models`;
    const headers2 = {
      "anthropic-version": "2023-06-01"
    };
    if (settings.apiKey) headers2["x-api-key"] = settings.apiKey;
    const res2 = await (0, import_obsidian7.requestUrl)({ url, method: "GET", headers: headers2, throw: false });
    if (res2.status < 200 || res2.status >= 300) {
      throw new Error(`HTTP ${res2.status}: ${res2.text || "Failed to fetch models"}`);
    }
    return extractModelIds(res2.json);
  }
  const modelsUrl = baseUrl.endsWith("/models") ? baseUrl : baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
  const headers = {};
  if (settings.apiKey) headers["Authorization"] = `Bearer ${settings.apiKey}`;
  const res = await (0, import_obsidian7.requestUrl)({ url: modelsUrl, method: "GET", headers, throw: false });
  if (res.status >= 200 && res.status < 300) {
    const ids = extractModelIds(res.json);
    if (ids.length > 0) return ids;
  }
  if (settings.provider === "ollama") {
    const rootUrl = baseUrl.replace(/\/v1$/, "");
    const tagsRes = await (0, import_obsidian7.requestUrl)({
      url: `${rootUrl}/api/tags`,
      method: "GET",
      headers,
      throw: false
    });
    if (tagsRes.status >= 200 && tagsRes.status < 300) {
      return extractModelIds(tagsRes.json);
    }
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}: ${res.text || "Failed to fetch models"}`);
  }
  return [];
}
function getVectorMemoryConfig(settings) {
  return {
    enabled: settings.memoryEnabled,
    endpointUrl: settings.embeddingEndpointUrl,
    apiKey: settings.embeddingApiKey,
    model: settings.embeddingModel,
    topK: settings.memoryTopK,
    minScore: settings.memoryMinScore,
    indexPath: settings.memoryIndexPath
  };
}
var AgentHarnessSettingTab = class extends import_obsidian7.PluginSettingTab {
  plugin;
  activeTab = "basic";
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Agent Harness Settings" });
    const tabBar = containerEl.createDiv({ cls: "ah-settings-tabs" });
    const tabs = [
      { id: "basic", label: "Basic" },
      { id: "connector", label: "Connector" },
      { id: "memory", label: "Memory" },
      { id: "conversation", label: "Conversation" }
    ];
    for (const tab of tabs) {
      const btn = tabBar.createEl("button", {
        text: tab.label,
        cls: `ah-settings-tab ${this.activeTab === tab.id ? "is-active" : ""}`,
        attr: { type: "button" }
      });
      btn.addEventListener("click", () => {
        this.activeTab = tab.id;
        this.display();
      });
    }
    const panelEl = containerEl.createDiv({ cls: "ah-settings-panel" });
    if (this.activeTab === "basic") {
      this.renderBasicTab(panelEl);
    } else if (this.activeTab === "connector") {
      this.renderConnectorTab(panelEl);
    } else if (this.activeTab === "memory") {
      this.renderMemoryTab(panelEl);
    } else {
      this.renderConversationTab(panelEl);
    }
  }
  renderBasicTab(containerEl) {
    let endpointInputEl = null;
    let testStatusEl = null;
    const addModelSelector = (opts) => {
      let dropdownEl = null;
      let textInputEl = null;
      const syncOptions = () => {
        if (!dropdownEl) return;
        const current = opts.getValue();
        const persisted = this.plugin.settings.availableModels ?? [];
        const options = Array.from(/* @__PURE__ */ new Set([...current ? [current] : [], ...persisted]));
        dropdownEl.empty();
        if (options.length === 0) {
          dropdownEl.createEl("option", {
            value: "",
            text: "No models fetched yet (use text box or Test Connection)"
          });
          return;
        }
        for (const id of options) {
          const opt = dropdownEl.createEl("option", { value: id, text: id });
          if (id === current) opt.selected = true;
        }
      };
      const setting = new import_obsidian7.Setting(containerEl).setName(opts.name).setDesc(opts.desc).addDropdown((dropdown) => {
        dropdownEl = dropdown.selectEl;
        syncOptions();
        dropdown.onChange(async (value) => {
          if (!value) return;
          await opts.setValue(value);
          if (textInputEl) textInputEl.value = value;
          opts.onChangeExtra?.();
        });
      }).addText((text) => {
        textInputEl = text.inputEl;
        text.setPlaceholder(opts.placeholder).setValue(opts.getValue()).onChange(async (value) => {
          await opts.setValue(value.trim());
          syncOptions();
          opts.onChangeExtra?.();
        });
      });
      setting.controlEl.addClass("ah-model-controls");
      return {
        setting,
        syncOptions,
        setInputValue: (val) => {
          if (textInputEl) textInputEl.value = val;
        }
      };
    };
    const attachModelTestButton = (opts) => {
      const statusEl = opts.setting.descEl.createDiv({
        cls: "setting-item-description",
        text: ""
      });
      opts.setting.addButton(
        (btn) => btn.setButtonText("Test").onClick(async () => {
          const model = opts.getModel().trim();
          const baseUrl = normalizeBaseUrl3(this.plugin.settings.endpointUrl);
          if (!model) {
            new import_obsidian7.Notice(`Select a ${opts.labelPrefix.toLowerCase()} first.`);
            return;
          }
          if (!baseUrl) {
            new import_obsidian7.Notice("Endpoint URL is empty.");
            return;
          }
          const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
          const headers = { "Content-Type": "application/json" };
          if (this.plugin.settings.apiKey) {
            headers.Authorization = `Bearer ${this.plugin.settings.apiKey}`;
          }
          btn.setDisabled(true);
          btn.setButtonText("Testing\u2026");
          statusEl.setText(`Sending test prompt to ${model}\u2026`);
          try {
            const start = Date.now();
            const res = await (0, import_obsidian7.requestUrl)({
              url,
              method: "POST",
              headers,
              throw: false,
              body: JSON.stringify({
                model,
                temperature: 0.2,
                max_tokens: opts.maxTokens ?? 24,
                messages: [{ role: "user", content: opts.prompt }]
              })
            });
            if (res.status < 200 || res.status >= 300) {
              const msg = `HTTP ${res.status}: ${res.text.slice(0, 120)}`;
              statusEl.setText(`Failed \u2014 ${msg}`);
              new import_obsidian7.Notice(`${opts.labelPrefix} test failed: ${msg}`);
              return;
            }
            const elapsed = Date.now() - start;
            const reply = String(res.json?.choices?.[0]?.message?.content ?? "").trim();
            const usedModel = String(res.json?.model || model);
            const summary = `OK (${elapsed}ms) \xB7 ${usedModel}: "${reply || "(empty)"}"`;
            statusEl.setText(summary);
            new import_obsidian7.Notice(`${opts.labelPrefix} OK (${usedModel})`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            statusEl.setText(`Failed \u2014 ${msg}`);
            new import_obsidian7.Notice(`${opts.labelPrefix} test failed: ${msg}`);
          } finally {
            btn.setDisabled(false);
            btn.setButtonText("Test");
          }
        })
      );
    };
    containerEl.createEl("h3", { text: "Connection & API Key" });
    const defaultModelCtrl = addModelSelector({
      name: "Default model",
      desc: "Select a fetched model or enter a model ID manually.",
      placeholder: "google/gemma-4-e2b",
      getValue: () => this.plugin.settings.model,
      setValue: async (value) => {
        this.plugin.settings.model = value;
        await this.plugin.saveSettings();
      },
      onChangeExtra: () => this.plugin.refreshSidebarHeaderMeta?.()
    });
    attachModelTestButton({
      setting: defaultModelCtrl.setting,
      getModel: () => this.plugin.settings.model,
      labelPrefix: "Default model",
      prompt: "Reply with OK.",
      maxTokens: 16
    });
    const inlineModelCtrl = addModelSelector({
      name: "Inline completion model",
      desc: "Explicit model sent for double-space inline sentence autocompletion.",
      placeholder: "google/gemma-4-e2b",
      getValue: () => this.plugin.settings.inlineCompletionModel ?? "",
      setValue: async (value) => {
        this.plugin.settings.inlineCompletionModel = value;
        await this.plugin.saveSettings();
      }
    });
    attachModelTestButton({
      setting: inlineModelCtrl.setting,
      getModel: () => this.plugin.settings.inlineCompletionModel || this.plugin.settings.model || "",
      labelPrefix: "Inline completion",
      prompt: "Complete in 3 words: The sky is",
      maxTokens: 24
    });
    const syncAllModelOptions = () => {
      defaultModelCtrl.syncOptions();
      inlineModelCtrl.syncOptions();
    };
    new import_obsidian7.Setting(containerEl).setName("Provider").setDesc("Backend API format used by the harness.").addDropdown(
      (dropdown) => dropdown.addOption("lm-studio", "LM Studio").addOption("openai-compatible", "OpenAI-compatible").addOption("ollama", "Ollama").addOption("anthropic", "Anthropic").setValue(this.plugin.settings.provider).onChange(async (value) => {
        const nextProvider = value;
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
    new import_obsidian7.Setting(containerEl).setName("Endpoint URL").setDesc("Base URL (e.g., http://localhost:1234/v1 for LM Studio Connect).").addText((text) => {
      endpointInputEl = text.inputEl;
      text.setPlaceholder(PROVIDER_DEFAULT_ENDPOINTS[this.plugin.settings.provider]).setValue(this.plugin.settings.endpointUrl).onChange(async (value) => {
        this.plugin.settings.endpointUrl = value.trim();
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian7.Setting(containerEl).setName("API key").setDesc("Optional for LM Studio / Ollama; required for cloud APIs.").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("sk-... or optional bearer token").setValue(this.plugin.settings.apiKey).onChange(async (value) => {
        this.plugin.settings.apiKey = value.trim();
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian7.Setting(containerEl).setName("Show default model in sidebar").setDesc("Display the active default model name in the sidebar header.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.showDefaultModelInSidebar).onChange(async (value) => {
        this.plugin.settings.showDefaultModelInSidebar = value;
        await this.plugin.saveSettings();
        this.plugin.refreshSidebarHeaderMeta?.();
      })
    );
    const testSetting = new import_obsidian7.Setting(containerEl).setName("Connection test").setDesc("Verify reachability and refresh available models from the endpoint.").addButton(
      (btn) => btn.setButtonText("Test connection").setCta().onClick(async () => {
        btn.setDisabled(true);
        btn.setButtonText("Testing\u2026");
        if (testStatusEl) testStatusEl.setText("Contacting endpoint\u2026");
        try {
          const models = await fetchAvailableModels(this.plugin.settings);
          this.plugin.settings.availableModels = models;
          if (models.length > 0 && !this.plugin.settings.model.trim()) {
            this.plugin.settings.model = models[0];
            defaultModelCtrl.setInputValue(models[0]);
          }
          await this.plugin.saveSettings();
          syncAllModelOptions();
          this.plugin.refreshSidebarHeaderMeta?.();
          const summary = models.length > 0 ? `Connected (${models.length} model${models.length === 1 ? "" : "s"} found)` : "Connected (endpoint responded, no model list returned)";
          if (testStatusEl) testStatusEl.setText(summary);
          new import_obsidian7.Notice(`Agent Harness: ${summary}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (testStatusEl) testStatusEl.setText(`Failed: ${msg}`);
          new import_obsidian7.Notice(`Agent Harness connection failed: ${msg}`);
        } finally {
          btn.setDisabled(false);
          btn.setButtonText("Test connection");
        }
      })
    );
    testStatusEl = testSetting.descEl.createDiv({
      cls: "setting-item-description",
      text: this.plugin.settings.availableModels?.length ? `${this.plugin.settings.availableModels.length} cached model(s) available.` : ""
    });
    new import_obsidian7.Setting(containerEl).setName("Max turns").setDesc("Maximum tool-calling iterations per run.").addSlider(
      (slider) => slider.setLimits(1, 25, 1).setValue(this.plugin.settings.maxTurns).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.maxTurns = value;
        await this.plugin.saveSettings();
      })
    );
  }
  renderConnectorTab(containerEl) {
    containerEl.createEl("h3", { text: "MCP Servers" });
    new import_obsidian7.Setting(containerEl).setName("Add MCP server").setDesc("Connect to a Streamable HTTP / JSON-RPC MCP endpoint (e.g., http://localhost:3001/mcp).").addButton(
      (btn) => btn.setButtonText("Add server").setCta().onClick(async () => {
        if (!Array.isArray(this.plugin.settings.mcpServers)) {
          this.plugin.settings.mcpServers = [];
        }
        this.plugin.settings.mcpServers.push({
          id: `mcp-${Date.now()}`,
          name: `Server ${this.plugin.settings.mcpServers.length + 1}`,
          url: "http://localhost:3001/mcp",
          apiKey: "",
          enabled: true
        });
        await this.plugin.saveSettings();
        this.display();
      })
    );
    const servers = this.plugin.settings.mcpServers ?? [];
    const mcpListEl = containerEl.createDiv({ cls: "ah-mcp-list" });
    if (servers.length === 0) {
      mcpListEl.createDiv({
        cls: "setting-item-description",
        text: 'No MCP servers configured yet. Click "Add server" to connect one.'
      });
    }
    for (const [index, server] of servers.entries()) {
      const card = mcpListEl.createDiv({ cls: "ah-mcp-card" });
      const headerSetting = new import_obsidian7.Setting(card).setName(server.name || `Server ${index + 1}`).setDesc(server.url || "No URL configured");
      const statusEl = headerSetting.descEl.createDiv({
        cls: "setting-item-description ah-mcp-status",
        text: ""
      });
      headerSetting.addToggle(
        (toggle) => toggle.setTooltip("Enable server").setValue(server.enabled).onChange(async (val) => {
          server.enabled = val;
          await this.plugin.saveSettings();
        })
      ).addButton(
        (btn) => btn.setButtonText("Test").onClick(async () => {
          btn.setDisabled(true);
          btn.setButtonText("Testing\u2026");
          statusEl.setText("Connecting\u2026");
          try {
            const tools = await listMcpTools(server);
            statusEl.setText(
              `Connected (${tools.length} tool${tools.length === 1 ? "" : "s"})`
            );
            new import_obsidian7.Notice(`MCP "${server.name}": ${tools.length} tools found.`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            statusEl.setText(`Failed: ${msg}`);
            new import_obsidian7.Notice(`MCP "${server.name}" failed: ${msg}`);
          } finally {
            btn.setDisabled(false);
            btn.setButtonText("Test");
          }
        })
      ).addExtraButton(
        (btn) => btn.setIcon("trash").setTooltip("Remove server").onClick(async () => {
          this.plugin.settings.mcpServers.splice(index, 1);
          await this.plugin.saveSettings();
          this.display();
        })
      );
      const fieldsEl = card.createDiv({ cls: "ah-mcp-fields" });
      const nameField = fieldsEl.createDiv({ cls: "ah-mcp-field" });
      nameField.createEl("label", { text: "Name" });
      const nameInput = nameField.createEl("input", {
        type: "text",
        value: server.name,
        attr: { placeholder: "My MCP Server" }
      });
      nameInput.addEventListener("input", async () => {
        server.name = nameInput.value.trim() || `Server ${index + 1}`;
        headerSetting.setName(server.name);
        await this.plugin.saveSettings();
      });
      const urlField = fieldsEl.createDiv({ cls: "ah-mcp-field ah-mcp-field-wide" });
      urlField.createEl("label", { text: "Endpoint URL" });
      const urlInput = urlField.createEl("input", {
        type: "text",
        value: server.url,
        attr: { placeholder: "http://localhost:3001/mcp" }
      });
      urlInput.addEventListener("input", async () => {
        server.url = urlInput.value.trim();
        if (headerSetting.descEl.firstChild) {
          headerSetting.descEl.firstChild.textContent = server.url || "No URL configured";
        }
        await this.plugin.saveSettings();
      });
      const keyField = fieldsEl.createDiv({ cls: "ah-mcp-field" });
      keyField.createEl("label", { text: "Bearer token (optional)" });
      const keyInput = keyField.createEl("input", {
        type: "password",
        value: server.apiKey ?? "",
        attr: { placeholder: "sk-..." }
      });
      keyInput.addEventListener("input", async () => {
        server.apiKey = keyInput.value.trim();
        await this.plugin.saveSettings();
      });
    }
    containerEl.createEl("h3", { text: "Workflows" });
    new import_obsidian7.Setting(containerEl).setName("Workflows folder").setDesc("Vault folder containing Markdown workflow templates.").addText(
      (text) => text.setPlaceholder("Model/workflows").setValue(this.plugin.settings.workflowsFolder).onChange(async (value) => {
        this.plugin.settings.workflowsFolder = value.trim() || "Model/workflows";
        await this.plugin.saveSettings();
      })
    );
    let draftName = "";
    let draftDesc = "";
    let draftIncludeActive = true;
    let draftTemplate = "Summarize the context.\n\n{{prompt}}";
    new import_obsidian7.Setting(containerEl).setName("New workflow name").addText((text) => text.setPlaceholder("Weekly Review").onChange((v) => draftName = v));
    new import_obsidian7.Setting(containerEl).setName("Description").addText(
      (text) => text.setPlaceholder("Optional short summary").onChange((v) => draftDesc = v)
    );
    new import_obsidian7.Setting(containerEl).setName("Include active note by default").addToggle(
      (toggle) => toggle.setValue(draftIncludeActive).onChange((v) => draftIncludeActive = v)
    );
    new import_obsidian7.Setting(containerEl).setName("Prompt template").setDesc(
      "Supports {{prompt}}, {{active_note}}, {{active_note_path}}, {{attached_notes}}, {{selection}}, {{date}}."
    ).addTextArea((area) => {
      area.setValue(draftTemplate).onChange((v) => draftTemplate = v);
      area.inputEl.rows = 5;
      area.inputEl.style.width = "100%";
    });
    new import_obsidian7.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Save as Vault Note").setCta().onClick(async () => {
        const name = draftName.trim();
        if (!name) {
          new import_obsidian7.Notice("Enter a workflow name first.");
          return;
        }
        const wf = {
          id: `vault-${Date.now()}`,
          name,
          description: draftDesc.trim() || void 0,
          includeActiveNote: draftIncludeActive,
          promptTemplate: draftTemplate
        };
        const file = await createWorkflowMarkdownFile(
          this.app,
          this.plugin.settings.workflowsFolder,
          wf
        );
        new import_obsidian7.Notice(`Saved workflow to ${file.path}`);
      })
    ).addButton(
      (btn) => btn.setButtonText("Add to Settings (data.json)").onClick(async () => {
        const name = draftName.trim();
        if (!name) {
          new import_obsidian7.Notice("Enter a workflow name first.");
          return;
        }
        const wf = {
          id: `custom-${Date.now()}`,
          name,
          description: draftDesc.trim() || void 0,
          includeActiveNote: draftIncludeActive,
          promptTemplate: draftTemplate
        };
        this.plugin.settings.customWorkflows = [
          wf,
          ...this.plugin.settings.customWorkflows
        ];
        await this.plugin.saveSettings();
        this.display();
        new import_obsidian7.Notice(`Added workflow "${name}"`);
      })
    );
    for (const wf of this.plugin.settings.customWorkflows) {
      new import_obsidian7.Setting(containerEl).setName(wf.name).setDesc(wf.description || wf.promptTemplate.slice(0, 80)).addButton(
        (btn) => btn.setButtonText("Delete").setWarning().onClick(async () => {
          this.plugin.settings.customWorkflows = this.plugin.settings.customWorkflows.filter((item) => item.id !== wf.id);
          await this.plugin.saveSettings();
          this.display();
        })
      );
    }
    containerEl.createEl("h3", { text: "Skills" });
    let skillsStatusEl = null;
    let skillsInputEl = null;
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
        `Found ${skills.length} skill${skills.length === 1 ? "" : "s"} in "${folder}".`
      );
    };
    const skillsFolderSetting = new import_obsidian7.Setting(containerEl).setName("Skills folder").setDesc("Vault folder containing skill Markdown files (e.g., Skills or Assets/Skills).").addText((text) => {
      skillsInputEl = text.inputEl;
      text.setPlaceholder("Skills").setValue(this.plugin.settings.skillsFolder).onChange(async (value) => {
        const normalized = normalizeSkillsFolder(value);
        this.plugin.settings.skillsFolder = normalized;
        await this.plugin.saveSettings();
        await refreshSkillsFolderStatus();
      });
    }).addButton(
      (btn) => btn.setButtonText("Scan").onClick(async () => {
        await refreshSkillsFolderStatus();
      })
    ).addExtraButton(
      (btn) => btn.setIcon("rotate-ccw").setTooltip("Reset to default (Skills)").onClick(async () => {
        this.plugin.settings.skillsFolder = "Skills";
        if (skillsInputEl) skillsInputEl.value = "Skills";
        await this.plugin.saveSettings();
        await refreshSkillsFolderStatus();
        new import_obsidian7.Notice('Agent Harness: Skills folder reset to "Skills".');
      })
    );
    skillsStatusEl = skillsFolderSetting.descEl.createDiv({
      cls: "setting-item-description",
      text: ""
    });
    void refreshSkillsFolderStatus();
    new import_obsidian7.Setting(containerEl).setName("Auto-match skills").setDesc("Automatically activate relevant vault skills based on your prompt.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.autoMatchSkills).onChange(async (value) => {
        this.plugin.settings.autoMatchSkills = value;
        await this.plugin.saveSettings();
      })
    );
  }
  renderMemoryTab(containerEl) {
    containerEl.createEl("h3", { text: "Vector Memory" });
    new import_obsidian7.Setting(containerEl).setName("Enable vector memory").setDesc("Embed completed turns and retrieve semantically similar memories.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.memoryEnabled).onChange(async (value) => {
        this.plugin.settings.memoryEnabled = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Embedding endpoint URL").setDesc("OpenAI-compatible embeddings base URL (e.g., http://localhost:1234/v1 or Ollama /v1).").addText(
      (text) => text.setPlaceholder("http://localhost:1234/v1").setValue(this.plugin.settings.embeddingEndpointUrl).onChange(async (value) => {
        this.plugin.settings.embeddingEndpointUrl = value.trim();
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Embedding model").setDesc("Model ID used for embeddings.").addText(
      (text) => text.setPlaceholder("text-embedding-3-small").setValue(this.plugin.settings.embeddingModel).onChange(async (value) => {
        this.plugin.settings.embeddingModel = value.trim() || "text-embedding-3-small";
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Embedding API key").setDesc("Optional bearer token for remote embedding providers.").addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder("Optional").setValue(this.plugin.settings.embeddingApiKey).onChange(async (value) => {
        this.plugin.settings.embeddingApiKey = value.trim();
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian7.Setting(containerEl).setName("Vector index path").setDesc("Vault JSON file storing memory vectors.").addText(
      (text) => text.setPlaceholder("Model/memory-index.json").setValue(this.plugin.settings.memoryIndexPath).onChange(async (value) => {
        this.plugin.settings.memoryIndexPath = normalizeMemoryIndexPath(value);
        await this.plugin.saveSettings();
      })
    ).addButton(
      (btn) => btn.setButtonText("Test embedding").onClick(async () => {
        btn.setDisabled(true);
        try {
          const vec = await embedText(getVectorMemoryConfig(this.plugin.settings), "ping");
          new import_obsidian7.Notice(`Embedding OK (${vec.length} dimensions).`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          new import_obsidian7.Notice(`Embedding test failed: ${msg}`);
        } finally {
          btn.setDisabled(false);
        }
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Top K memories").setDesc("Maximum number of semantic memories injected into the system prompt.").addSlider(
      (slider) => slider.setLimits(1, 10, 1).setValue(this.plugin.settings.memoryTopK).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.memoryTopK = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Minimum similarity score").setDesc("Cosine similarity threshold (0.0\u20131.0). Higher = stricter matches.").addSlider(
      (slider) => slider.setLimits(0, 0.9, 0.05).setValue(this.plugin.settings.memoryMinScore).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.memoryMinScore = value;
        await this.plugin.saveSettings();
      })
    );
    containerEl.createEl("h4", { text: "Manage Vector Database" });
    const statusDesc = containerEl.createEl("p", {
      text: "Checking index status\u2026",
      cls: "setting-item-description"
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
          `${status.entryCount} entries \xB7 ${status.dimensions ?? "?"} dims \xB7 model: ${status.storedModel ?? "unknown"}`
        );
      }
    };
    void refreshStatus();
    new import_obsidian7.Setting(containerEl).setName("Index vault notes").setDesc("Embed Markdown notes from your vault (first 50 notes) into the vector index.").addButton(
      (btn) => btn.setButtonText("Index notes").onClick(async () => {
        btn.setDisabled(true);
        const cfg = getVectorMemoryConfig(this.plugin.settings);
        try {
          const memory = new VaultVectorMemory();
          const { indexed, skipped } = await memory.indexVaultNotes(this.app, cfg, {
            maxNotes: 50,
            onProgress: (cur, total) => btn.setButtonText(`Indexing ${cur}/${total}...`)
          });
          new import_obsidian7.Notice(`Indexed ${indexed} notes (${skipped} empty skipped).`);
          await refreshStatus();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          new import_obsidian7.Notice(`Note indexing failed: ${msg}`);
        } finally {
          btn.setButtonText("Index notes");
          btn.setDisabled(false);
        }
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Clear vector index").setDesc("Remove all stored embeddings from memory-index.json (does not delete Markdown notes).").addButton(
      (btn) => btn.setButtonText("Clear index").setWarning().onClick(async () => {
        btn.setDisabled(true);
        try {
          const memory = new VaultVectorMemory();
          await memory.clear(this.app, getVectorMemoryConfig(this.plugin.settings));
          new import_obsidian7.Notice("Vector index cleared.");
          await refreshStatus();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          new import_obsidian7.Notice(`Failed to clear index: ${msg}`);
        } finally {
          btn.setDisabled(false);
        }
      })
    );
  }
  renderConversationTab(containerEl) {
    containerEl.createEl("h3", { text: "Conversations" });
    new import_obsidian7.Setting(containerEl).setName("Save conversations as Markdown").setDesc("Automatically save and append each chat session as a Markdown note in your vault.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.saveConversationsAsMarkdown).onChange(async (value) => {
        this.plugin.settings.saveConversationsAsMarkdown = value;
        await this.plugin.saveSettings();
      })
    );
    let convInputEl = null;
    new import_obsidian7.Setting(containerEl).setName("Conversations folder").setDesc("Vault folder where chat transcripts are saved (e.g., Model/conversations or Journal/AI).").addText((text) => {
      convInputEl = text.inputEl;
      text.setPlaceholder("Model/conversations").setValue(this.plugin.settings.conversationsFolder).onChange(async (value) => {
        this.plugin.settings.conversationsFolder = normalizeConversationsFolder(value);
        await this.plugin.saveSettings();
      });
    }).addExtraButton(
      (btn) => btn.setIcon("rotate-ccw").setTooltip("Reset to default (Model/conversations)").onClick(async () => {
        this.plugin.settings.conversationsFolder = "Model/conversations";
        if (convInputEl) convInputEl.value = "Model/conversations";
        await this.plugin.saveSettings();
        new import_obsidian7.Notice('Conversations folder reset to "Model/conversations".');
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Save reasoning in Markdown").setDesc("Include collapsible reasoning blocks when saving assistant turns.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.saveReasoningInMarkdown).onChange(async (value) => {
        this.plugin.settings.saveReasoningInMarkdown = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Require approval for writes").setDesc("Prompt before file-modifying tool actions are executed.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.requireApprovalForWrites).onChange(async (value) => {
        this.plugin.settings.requireApprovalForWrites = value;
        await this.plugin.saveSettings();
      })
    );
  }
};

// src/agent/runner.ts
var BASE_SYSTEM_PROMPT = "You are an Obsidian Agent Harness assistant. Answer clearly and concisely.";
function isAbortError(err, signal) {
  if (signal.aborted) return true;
  if (err instanceof DOMException && err.name === "AbortError") return true;
  return Boolean(
    err && typeof err === "object" && err.name === "AbortError"
  );
}
function formatAttachedNotesForPrompt(notes, maxCharsPerNote = 6e3) {
  if (!notes.length) return "";
  const blocks = notes.map((n) => {
    const trimmed = n.content.trim();
    const body = trimmed.length > maxCharsPerNote ? `${trimmed.slice(0, maxCharsPerNote)}
\u2026[truncated]` : trimmed;
    return `### ${n.path}
${body}`;
  });
  return [
    "## Attached Notes (Explicit Context)",
    "The user explicitly attached the following vault notes for this turn:",
    ...blocks
  ].join("\n\n");
}
var AgentHarnessRunner = class {
  constructor(app, vectorMemory) {
    this.app = app;
    this.vectorMemory = vectorMemory;
  }
  app;
  vectorMemory;
  abortController = null;
  history = [
    { role: "system", content: BASE_SYSTEM_PROMPT }
  ];
  stop() {
    const controller = this.abortController;
    this.abortController = null;
    controller?.abort();
  }
  resetHistory() {
    this.history = [{ role: "system", content: BASE_SYSTEM_PROMPT }];
  }
  getHistory() {
    return this.history;
  }
  async run(prompt, settings, callbacks, skills = [], attachedNotes = []) {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    this.stop();
    const controller = new AbortController();
    this.abortController = controller;
    callbacks.onStatusChange?.("Running", true);
    callbacks.onUserMessage?.(trimmed);
    const userMsg = { role: "user", content: trimmed };
    this.history.push(userMsg);
    let turnSucceeded = false;
    let stoppedNotified = false;
    const notifyStopped = () => {
      if (!stoppedNotified) {
        stoppedNotified = true;
        callbacks.onNotice?.("Run stopped.");
      }
    };
    try {
      const skillBlock = formatSkillsForPrompt(skills);
      let mcpBlock = "";
      const enabledServers = (settings.mcpServers ?? []).filter(
        (s) => s.enabled && s.url?.trim()
      );
      if (enabledServers.length > 0) {
        const { tools: mcpTools, errors: mcpErrors } = await discoverAllMcpTools(enabledServers);
        if (controller.signal.aborted) {
          notifyStopped();
          return;
        }
        if (mcpErrors.length > 0) {
          callbacks.onNotice?.(`MCP warning: ${mcpErrors.join(" | ")}`);
        }
        mcpBlock = formatMcpToolsForPrompt(mcpTools);
      }
      let memoryBlock = "";
      if (settings.memoryEnabled && this.vectorMemory && this.app) {
        try {
          const memConfig = getVectorMemoryConfig(settings);
          const matches = await this.vectorMemory.search(this.app, memConfig, trimmed);
          if (controller.signal.aborted) {
            notifyStopped();
            return;
          }
          if (matches.length > 0) {
            memoryBlock = formatMemoriesForPrompt(matches);
            const summary = matches.map((m) => `${m.entry.title} (${m.score.toFixed(2)})`).join(", ");
            callbacks.onNotice?.(`Memory retrieved (${matches.length}): ${summary}`);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          callbacks.onNotice?.(`Memory warning: ${msg}`);
        }
      }
      const attachedBlock = formatAttachedNotesForPrompt(attachedNotes);
      const systemContent = [
        BASE_SYSTEM_PROMPT,
        skillBlock,
        mcpBlock,
        memoryBlock,
        attachedBlock
      ].filter(Boolean).join("\n\n");
      if (this.history.length === 0 || this.history[0]?.role !== "system") {
        this.history.unshift({ role: "system", content: systemContent });
      } else {
        this.history[0] = { role: "system", content: systemContent };
      }
      const maxTurns = Math.max(1, settings.maxTurns || 1);
      for (let turn = 0; turn < maxTurns; turn++) {
        if (controller.signal.aborted) {
          notifyStopped();
          return;
        }
        let streamedText = "";
        let streamedReasoning = "";
        callbacks.onAssistantStart?.();
        const result = await streamModel(
          settings,
          this.history,
          {
            onTextDelta: (delta) => {
              streamedText += delta;
              callbacks.onAssistantDelta?.(delta);
            },
            onReasoningDelta: (delta) => {
              streamedReasoning += delta;
              callbacks.onReasoningDelta?.(delta);
            }
          },
          controller.signal
        );
        if (controller.signal.aborted) {
          const partial = (result.text ?? streamedText).trim();
          const partialReasoning = (result.reasoning ?? streamedReasoning).trim() || void 0;
          if (partial || partialReasoning) {
            callbacks.onAssistantMessage?.(partial, partialReasoning);
          }
          notifyStopped();
          return;
        }
        const finalText = (result.text ?? streamedText).trim();
        const finalReasoning = (result.reasoning ?? streamedReasoning).trim() || void 0;
        if (!finalText) {
          callbacks.onAssistantMessage?.("", finalReasoning);
          callbacks.onNotice?.(
            `Model (${result.model || settings.model}) returned an empty response.`
          );
          return;
        }
        this.history.push({ role: "assistant", content: finalText });
        callbacks.onAssistantMessage?.(finalText, finalReasoning);
        turnSucceeded = true;
        break;
      }
    } catch (err) {
      if (isAbortError(err, controller.signal)) {
        notifyStopped();
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error("[AgentHarnessRunner]", err);
      callbacks.onNotice?.(`Error: ${message}`);
    } finally {
      if (!turnSucceeded) {
        const idx = this.history.lastIndexOf(userMsg);
        if (idx !== -1) {
          this.history.splice(idx, 1);
        }
      }
      if (this.abortController === controller) {
        this.abortController = null;
      }
      callbacks.onStatusChange?.("Idle", false);
    }
  }
};

// src/views/NoteSuggestModal.ts
var import_obsidian8 = require("obsidian");
var NoteSuggestModal = class extends import_obsidian8.FuzzySuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Attach a note as context\u2026");
  }
  onChoose;
  getItems() {
    return this.app.vault.getMarkdownFiles();
  }
  getItemText(file) {
    return file.path;
  }
  onChooseItem(file) {
    this.onChoose(file);
  }
};

// src/views/SkillSuggestModal.ts
var import_obsidian9 = require("obsidian");
var SkillSuggestModal = class extends import_obsidian9.FuzzySuggestModal {
  constructor(app, skills, onChoose) {
    super(app);
    this.skills = skills;
    this.onChoose = onChoose;
    this.setPlaceholder("Select a skill to attach\u2026");
  }
  skills;
  onChoose;
  getItems() {
    return this.skills;
  }
  getItemText(skill) {
    return skill.description ? `${skill.name} \u2014 ${skill.description}` : skill.name;
  }
  onChooseItem(skill) {
    this.onChoose(skill);
  }
};

// src/views/WorkflowSuggestModal.ts
var import_obsidian10 = require("obsidian");
var WorkflowSuggestModal = class extends import_obsidian10.FuzzySuggestModal {
  constructor(app, workflows, onChoose) {
    super(app);
    this.workflows = workflows;
    this.onChoose = onChoose;
    this.setPlaceholder("Choose a workflow or prompt template\u2026");
  }
  workflows;
  onChoose;
  getItems() {
    return this.workflows;
  }
  getItemText(workflow) {
    return workflow.description ? `${workflow.name} \u2014 ${workflow.description}` : workflow.name;
  }
  onChooseItem(workflow) {
    this.onChoose(workflow);
  }
};

// src/views/AgentHarnessView.ts
var AGENT_HARNESS_VIEW_TYPE = "agent-harness-view";
var AgentHarnessView = class extends import_obsidian11.ItemView {
  plugin;
  conversationStore = new MarkdownConversationStore();
  vectorMemory = new VaultVectorMemory();
  runner;
  statusEl = null;
  modelEl = null;
  readyNoticeEl = null;
  feedEl = null;
  inputEl = null;
  actionBtnEl = null;
  actionBtnIconEl = null;
  actionBtnLabelEl = null;
  modelSelectEl = null;
  modelOverride = null;
  isRunning = false;
  activeStream = null;
  renderComponent = new import_obsidian11.Component();
  contextChipsEl = null;
  activeNoteBtnEl = null;
  useActiveNote = false;
  lastActiveMarkdownFile = null;
  selectedSkills = [];
  attachedFiles = [];
  activeWorkflow = null;
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.runner = new AgentHarnessRunner(this.app, this.vectorMemory);
  }
  getViewType() {
    return AGENT_HARNESS_VIEW_TYPE;
  }
  getDisplayText() {
    return "Agent Harness";
  }
  getIcon() {
    return "bot";
  }
  async onOpen() {
    this.renderComponent = new import_obsidian11.Component();
    this.renderComponent.load();
    const initialFile = this.app.workspace.getActiveViewOfType(import_obsidian11.MarkdownView)?.file ?? null;
    if (initialFile) {
      this.lastActiveMarkdownFile = initialFile;
    }
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        const mdView = this.app.workspace.getActiveViewOfType(import_obsidian11.MarkdownView);
        if (mdView?.file) {
          this.lastActiveMarkdownFile = mdView.file;
        }
        this.syncActiveNoteToggle();
        if (this.useActiveNote) {
          this.renderContextStrip();
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file instanceof import_obsidian11.TFile && file.extension === "md") {
          this.lastActiveMarkdownFile = file;
        }
        this.syncActiveNoteToggle();
        if (this.useActiveNote) {
          this.renderContextStrip();
        }
      })
    );
    this.render();
  }
  async onClose() {
    this.runner.stop();
    this.renderComponent.unload();
    this.statusEl = null;
    this.modelEl = null;
    this.readyNoticeEl = null;
    this.feedEl = null;
    this.inputEl = null;
    this.actionBtnEl = null;
    this.actionBtnIconEl = null;
    this.actionBtnLabelEl = null;
    this.contextChipsEl = null;
    this.activeNoteBtnEl = null;
    this.useActiveNote = false;
    this.lastActiveMarkdownFile = null;
    this.activeStream = null;
    this.modelSelectEl = null;
  }
  getEffectiveModel() {
    return (this.modelOverride ?? this.plugin.settings.model).trim();
  }
  getConfiguredModels() {
    const raw = this.plugin.settings;
    const keys = ["availableModels", "models", "customModels", "modelPresets"];
    const found = [];
    for (const key of keys) {
      const val = raw[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string" && item.trim()) {
            found.push(item.trim());
          }
        }
      } else if (typeof val === "string" && val.trim()) {
        for (const part of val.split(",")) {
          if (part.trim()) found.push(part.trim());
        }
      }
    }
    return found;
  }
  populateModelSelect() {
    const select = this.modelSelectEl;
    if (!select) return;
    const defaultModel = this.plugin.settings.model.trim();
    const configuredModels = this.getConfiguredModels();
    const candidates = Array.from(
      new Set(
        [defaultModel, ...configuredModels, this.modelOverride ?? ""].map((m) => m.trim()).filter(Boolean)
      )
    );
    select.empty();
    select.createEl("option", {
      value: "",
      text: defaultModel ? `Default (${defaultModel})` : "Default model"
    });
    for (const model of candidates) {
      select.createEl("option", { value: model, text: model });
    }
    select.value = this.modelOverride ?? "";
  }
  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass("ah-root");
    const header = root.createDiv("ah-header");
    const titleWrap = header.createDiv("ah-title-wrap");
    const iconEl = titleWrap.createSpan("ah-title-icon");
    (0, import_obsidian11.setIcon)(iconEl, "bot");
    titleWrap.createEl("span", { text: "Agent Harness", cls: "ah-title" });
    const metaWrap = header.createDiv("ah-header-meta");
    this.modelEl = metaWrap.createSpan("ah-model-badge");
    this.statusEl = metaWrap.createSpan({ text: "Idle", cls: "ah-status is-idle" });
    this.feedEl = root.createDiv("ah-feed");
    this.readyNoticeEl = this.readyNoticeEl && this.readyNoticeEl.isConnected ? this.readyNoticeEl : this.feedEl.createDiv({ cls: "ah-notice" });
    this.refreshHeaderMeta();
    const composer = root.createDiv("ah-composer");
    const contextBar = composer.createDiv({ cls: "ah-context-bar" });
    const selectWrap = contextBar.createDiv({ cls: "ah-context-select-wrap" });
    const selectIcon = selectWrap.createSpan({ cls: "ah-context-select-icon" });
    (0, import_obsidian11.setIcon)(selectIcon, "list-plus");
    const contextSelect = selectWrap.createEl("select", {
      cls: "dropdown ah-context-select",
      attr: { "aria-label": "Add context" }
    });
    contextSelect.createEl("option", { value: "", text: "Context\u2026" });
    contextSelect.createEl("option", { value: "attach-note", text: "Attach note" });
    contextSelect.createEl("option", { value: "skill", text: "Skill" });
    contextSelect.createEl("option", { value: "workflow", text: "Workflow" });
    this.activeNoteBtnEl = contextBar.createEl("button", {
      cls: "ah-active-note-btn",
      attr: {
        type: "button",
        "aria-label": "Include active note",
        "aria-pressed": "false",
        title: "Include active note (@)"
      }
    });
    (0, import_obsidian11.setIcon)(this.activeNoteBtnEl, "at-sign");
    this.syncActiveNoteToggle();
    this.activeNoteBtnEl.addEventListener("click", () => {
      this.useActiveNote = !this.useActiveNote;
      this.syncActiveNoteToggle();
      this.renderContextStrip();
    });
    this.contextChipsEl = contextBar.createDiv({ cls: "ah-context-selected" });
    this.renderContextStrip();
    contextSelect.addEventListener("change", async () => {
      const action = contextSelect.value;
      contextSelect.value = "";
      if (!action) return;
      if (action === "attach-note") {
        new NoteSuggestModal(this.app, (file) => {
          this.addAttachedFile(file);
        }).open();
        return;
      }
      if (action === "skill") {
        const skills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
        if (!skills.length) {
          new import_obsidian11.Notice("No skills found.");
          return;
        }
        new SkillSuggestModal(this.app, skills, (skill) => {
          this.addSelectedSkill(skill);
        }).open();
        return;
      }
      if (action === "workflow") {
        const vaultWorkflows = await loadVaultWorkflows(
          this.app,
          this.plugin.settings.workflowsFolder,
          DEFAULT_WORKFLOWS
        );
        const customWorkflows = this.plugin.settings.customWorkflows ?? [];
        const combined = [...customWorkflows, ...vaultWorkflows];
        new WorkflowSuggestModal(this.app, combined, (wf) => {
          this.activeWorkflow = wf;
          this.renderContextStrip();
        }).open();
      }
    });
    this.inputEl = composer.createEl("textarea", {
      cls: "ah-input",
      attr: {
        placeholder: "Ask anything\u2026 (Enter to send, Shift+Enter for newline)",
        rows: "3"
      }
    });
    this.inputEl.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
        evt.preventDefault();
        if (this.isRunning) {
          this.runner.stop();
        } else {
          void this.handleRun();
        }
      }
    });
    const footerRow = composer.createDiv({ cls: "ah-footer-row" });
    this.modelSelectEl = footerRow.createEl("select", {
      cls: "dropdown ah-model-select",
      attr: { "aria-label": "Select model" }
    });
    this.populateModelSelect();
    this.modelSelectEl.addEventListener("change", () => {
      const value = this.modelSelectEl?.value ?? "";
      this.modelOverride = value || null;
      this.refreshHeaderMeta();
    });
    this.actionBtnEl = footerRow.createEl("button", {
      cls: "mod-cta ah-action-btn",
      attr: { type: "button", "aria-label": "Send" }
    });
    this.actionBtnIconEl = this.actionBtnEl.createSpan({ cls: "ah-action-icon" });
    this.actionBtnLabelEl = this.actionBtnEl.createSpan({ cls: "ah-action-label", text: "Send" });
    (0, import_obsidian11.setIcon)(this.actionBtnIconEl, "send");
    this.actionBtnEl.addEventListener("click", () => {
      if (this.isRunning) {
        this.runner.stop();
      } else {
        void this.handleRun();
      }
    });
  }
  syncActiveNoteToggle() {
    const btn = this.activeNoteBtnEl;
    if (!btn) return;
    const { file } = this.getActiveMarkdownContext();
    btn.toggleClass("is-active", this.useActiveNote);
    btn.setAttribute("aria-pressed", String(this.useActiveNote));
    btn.title = this.useActiveNote ? file ? `Active note included: ${file.basename} (click to disable)` : "Active note enabled (no active Markdown note)" : "Include active note (@)";
  }
  refreshHeaderMeta() {
    const provider = this.plugin.settings.provider;
    const activeModel = this.getEffectiveModel() || "no model set";
    const show = this.plugin.settings.showDefaultModelInSidebar;
    this.populateModelSelect();
    this.syncActiveNoteToggle();
    if (this.useActiveNote) {
      this.renderContextStrip();
    }
    if (this.modelEl) {
      if (!show || !this.getEffectiveModel()) {
        this.modelEl.setText("");
        this.modelEl.toggleClass("is-hidden", true);
      } else {
        this.modelEl.setText(activeModel);
        this.modelEl.title = `Active model (${provider}): ${activeModel}`;
        this.modelEl.toggleClass("is-hidden", false);
      }
    }
    if (this.readyNoticeEl) {
      this.readyNoticeEl.setText(`Ready (${provider} \xB7 ${activeModel})`);
    }
  }
  setStatus(label, running) {
    this.isRunning = running;
    this.contentEl.toggleClass("is-running", running);
    if (this.statusEl) {
      this.statusEl.setText(label);
      this.statusEl.toggleClass("is-running", running);
      this.statusEl.toggleClass("is-idle", !running);
    }
    if (this.actionBtnEl) {
      const btnLabel = running ? "Stop" : "Send";
      this.actionBtnEl.setAttribute("aria-label", btnLabel);
      this.actionBtnEl.toggleClass("mod-warning", running);
      this.actionBtnEl.toggleClass("mod-cta", !running);
      if (this.actionBtnLabelEl) {
        this.actionBtnLabelEl.setText(btnLabel);
      }
      if (this.actionBtnIconEl) {
        this.actionBtnIconEl.empty();
        (0, import_obsidian11.setIcon)(this.actionBtnIconEl, running ? "square" : "send");
      }
    }
  }
  appendSystemNotice(text) {
    if (!this.feedEl) return;
    this.feedEl.createDiv({ cls: "ah-notice", text });
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
  }
  appendToolCard(name, args, res) {
    if (!this.feedEl) return;
    const details = this.feedEl.createEl("details", { cls: "ah-tool-card" });
    details.createEl("summary", { text: `Tool: ${name}` });
    details.createEl("pre", { text: `Args: ${args}
Result: ${res}` });
  }
  async renderMarkdownInto(el, markdown) {
    el.empty();
    const sourcePath = this.plugin.manifest.dir ?? "";
    await import_obsidian11.MarkdownRenderer.render(this.app, markdown, el, sourcePath, this.renderComponent);
  }
  appendMessage(role, text, reasoning) {
    if (!this.feedEl) return;
    const card = this.feedEl.createDiv(`ah-msg ah-msg-${role}`);
    card.createDiv({ text: role === "user" ? "You" : "Agent", cls: "ah-msg-role" });
    if (role === "assistant" && reasoning) {
      const details = card.createEl("details", { cls: "ah-reasoning" });
      details.createEl("summary", { text: "Reasoning" });
      const rBody = details.createDiv({ cls: "ah-reasoning-body" });
      void this.renderMarkdownInto(rBody, reasoning);
    }
    const body = card.createDiv({ cls: "ah-msg-body" });
    if (role === "assistant") {
      void this.renderMarkdownInto(body, text);
    } else {
      body.setText(text);
    }
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
  }
  beginStreamingAssistant() {
    if (!this.feedEl) return;
    const card = this.feedEl.createDiv("ah-msg ah-msg-assistant");
    card.createDiv({ text: "Agent", cls: "ah-msg-role" });
    const bodyEl = card.createDiv({ cls: "ah-msg-body" });
    this.activeStream = {
      card,
      bodyEl,
      text: "",
      reasoning: "",
      lastRenderTs: 0
    };
  }
  appendStreamingReasoning(delta) {
    if (!this.activeStream) this.beginStreamingAssistant();
    const s = this.activeStream;
    if (!s.reasoningDetails) {
      const details = s.card.createEl("details", { cls: "ah-reasoning" });
      details.createEl("summary", { text: "Reasoning" });
      const rBody = details.createDiv({ cls: "ah-reasoning-body" });
      s.reasoningDetails = details;
      s.reasoningBodyEl = rBody;
    }
    s.reasoning += delta;
    s.reasoningBodyEl?.setText(s.reasoning);
  }
  appendStreamingText(delta) {
    if (!this.activeStream) this.beginStreamingAssistant();
    const s = this.activeStream;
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
  finalizeStreamingAssistant(text, reasoning) {
    const s = this.activeStream;
    this.activeStream = null;
    if (!s) {
      this.appendMessage("assistant", text, reasoning);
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
  getActiveMarkdownContext() {
    const view = this.app.workspace.getActiveViewOfType(import_obsidian11.MarkdownView);
    const file = view?.file ?? this.lastActiveMarkdownFile ?? void 0;
    const selection = view?.editor?.getSelection() ?? "";
    return { file, selection };
  }
  addAttachedFile(file) {
    if (this.attachedFiles.some((f) => f.path === file.path)) return;
    this.attachedFiles.push(file);
    this.renderContextStrip();
  }
  removeAttachedFile(path) {
    this.attachedFiles = this.attachedFiles.filter((f) => f.path !== path);
    this.renderContextStrip();
  }
  addSelectedSkill(skill) {
    if (this.selectedSkills.some((s) => s.name === skill.name)) return;
    this.selectedSkills.push(skill);
    this.renderContextStrip();
  }
  removeSelectedSkill(name) {
    this.selectedSkills = this.selectedSkills.filter((s) => s.name !== name);
    this.renderContextStrip();
  }
  renderContextStrip() {
    const container = this.contextChipsEl;
    if (!container) return;
    container.empty();
    const activeFile = this.getActiveMarkdownContext().file;
    if (this.activeWorkflow) {
      const workflow = this.activeWorkflow;
      this.appendContextChip(
        container,
        "workflow",
        "workflow",
        workflow.name,
        () => {
          if (this.activeWorkflow === workflow) {
            this.activeWorkflow = null;
            this.renderContextStrip();
          }
        },
        workflow.description ?? workflow.name
      );
    }
    if (this.useActiveNote && activeFile) {
      this.appendContextChip(
        container,
        "note",
        "at-sign",
        activeFile.basename,
        () => {
          this.useActiveNote = false;
          this.syncActiveNoteToggle();
          this.renderContextStrip();
        },
        `${activeFile.path} (active note @)`
      );
    }
    for (const file of this.attachedFiles) {
      const isActive = activeFile?.path === file.path;
      this.appendContextChip(
        container,
        "note",
        isActive ? "file-check" : "file-text",
        file.basename,
        () => this.removeAttachedFile(file.path),
        isActive ? `${file.path} (active note)` : file.path
      );
    }
    for (const skill of this.selectedSkills) {
      this.appendContextChip(
        container,
        "skill",
        "sparkles",
        skill.name,
        () => this.removeSelectedSkill(skill.name),
        skill.description ?? skill.name
      );
    }
  }
  appendContextChip(parent, kind, iconName, label, onRemove, title) {
    const chip = parent.createDiv({ cls: `ah-chip ah-chip-${kind}` });
    const icon = chip.createSpan({ cls: "ah-chip-icon" });
    (0, import_obsidian11.setIcon)(icon, iconName);
    const text = chip.createSpan({ cls: "ah-chip-label", text: label });
    text.title = title ?? label;
    const removeBtn = chip.createEl("button", {
      text: "\xD7",
      cls: "ah-chip-remove",
      attr: { type: "button", "aria-label": `Remove ${label}` }
    });
    removeBtn.addEventListener("click", onRemove);
  }
  async handleRun() {
    const effectiveModel = this.getEffectiveModel();
    const runSettings = effectiveModel ? { ...this.plugin.settings, model: effectiveModel } : this.plugin.settings;
    if (!this.inputEl || this.isRunning) return;
    const prompt = this.inputEl.value.trim();
    if (!prompt && !this.activeWorkflow) return;
    this.inputEl.value = "";
    const allSkills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
    const autoSkills = selectActiveSkills(allSkills, prompt, {
      enabledIds: this.plugin.settings.enabledSkillIds,
      autoMatch: this.plugin.settings.autoMatchSkills
    });
    const workflowSkills = this.activeWorkflow?.skills ? allSkills.filter((s) => this.activeWorkflow.skills.includes(s.name)) : [];
    const skillMap = /* @__PURE__ */ new Map();
    for (const s of [...this.selectedSkills, ...workflowSkills, ...autoSkills]) {
      skillMap.set(s.name, s);
    }
    const activeSkills = Array.from(skillMap.values());
    if (activeSkills.length > 0) {
      this.appendSystemNotice(`Skills active: ${activeSkills.map((s) => s.name).join(", ")}`);
    }
    const { file: activeFile, selection } = this.getActiveMarkdownContext();
    const shouldIncludeActiveNote = Boolean(activeFile) && (this.useActiveNote || Boolean(this.activeWorkflow?.includeActiveNote));
    const filesByPath = /* @__PURE__ */ new Map();
    if (shouldIncludeActiveNote && activeFile) {
      filesByPath.set(activeFile.path, activeFile);
    }
    for (const file of this.attachedFiles) {
      filesByPath.set(file.path, file);
    }
    const filesToRead = Array.from(filesByPath.values());
    const attachedNotes = [];
    for (const file of filesToRead) {
      try {
        const content = await this.app.vault.cachedRead(file);
        attachedNotes.push({ path: file.path, content });
      } catch (err) {
        console.warn(`[AgentHarness] Failed to read attached note ${file.path}:`, err);
      }
    }
    if (attachedNotes.length > 0) {
      this.appendSystemNotice(
        `Context attached: ${attachedNotes.map((n) => n.path).join(", ")}`
      );
    }
    let effectivePrompt = prompt;
    if (this.activeWorkflow) {
      const activeNoteCtx = activeFile ? attachedNotes.find((n) => n.path === activeFile.path) : attachedNotes[0];
      effectivePrompt = renderWorkflowPrompt(this.activeWorkflow, {
        userPrompt: prompt,
        activeNotePath: activeNoteCtx?.path ?? activeFile?.path,
        activeNoteContent: activeNoteCtx?.content,
        selectionText: selection,
        attachedNotePaths: attachedNotes.map((n) => n.path)
      });
      this.appendSystemNotice(`Workflow: ${this.activeWorkflow.name}`);
    }
    let lastAssistantText = "";
    let lastReasoning;
    await this.runner.run(
      effectivePrompt,
      runSettings,
      {
        onStatusChange: (label, running) => this.setStatus(label, running),
        onUserMessage: (text) => this.appendMessage("user", text),
        onAssistantStart: () => this.beginStreamingAssistant(),
        onAssistantDelta: (delta) => this.appendStreamingText(delta),
        onReasoningDelta: (delta) => this.appendStreamingReasoning(delta),
        onAssistantMessage: (text, reasoning) => {
          lastAssistantText = text;
          lastReasoning = reasoning;
          this.finalizeStreamingAssistant(text, reasoning);
        },
        onToolTrace: (name, args, res) => this.appendToolCard(name, args, res),
        onNotice: (text) => this.appendSystemNotice(text)
      },
      activeSkills,
      attachedNotes
    );
    this.activeWorkflow = null;
    this.renderContextStrip();
    let savedPath = null;
    if (!this.plugin.settings.saveConversationsAsMarkdown) {
      console.debug("[AgentHarness] Markdown conversation saving is disabled.");
    } else if (!lastAssistantText.trim()) {
      this.appendSystemNotice("Conversation not saved: assistant response was empty.");
    } else {
      try {
        savedPath = await this.conversationStore.appendTurn(
          this.app,
          {
            enabled: true,
            folder: this.plugin.settings.conversationsFolder,
            includeReasoning: this.plugin.settings.saveReasoningInMarkdown
          },
          {
            userPrompt: prompt || effectivePrompt,
            assistantText: lastAssistantText,
            reasoning: lastReasoning,
            skillsUsed: activeSkills.map((s) => s.name),
            provider: runSettings.provider,
            model: runSettings.model
          }
        );
        if (savedPath) {
          this.appendSystemNotice(`Saved to ${savedPath}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[AgentHarness] Failed to save conversation:", err);
        this.appendSystemNotice(`Failed to save conversation: ${msg}`);
      }
    }
    const memConfig = getVectorMemoryConfig(this.plugin.settings);
    if (memConfig.enabled && lastAssistantText.trim()) {
      try {
        await this.vectorMemory.upsertMemory(this.app, memConfig, {
          id: savedPath ?? `turn-${Date.now()}`,
          source: "conversation",
          title: (prompt || effectivePrompt).slice(0, 60),
          text: `User: ${prompt || effectivePrompt}
Assistant: ${lastAssistantText}`
        });
      } catch (err) {
        console.warn("[AgentHarness] Failed to index memory:", err);
      }
    }
  }
};

// src/editor/NoteInlineSuggest.ts
var import_obsidian12 = require("obsidian");
var NoteInlineSuggest = class extends import_obsidian12.EditorSuggest {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }
  plugin;
  enabled = true;
  vectorMemory = new VaultVectorMemory();
  cachedSkills = [];
  cachedWorkflows = [];
  lastCacheRefresh = 0;
  activeCompletionRequest = 0;
  manualCompletionTrigger = false;
  async setEnabled(next, _editor) {
    this.enabled = next;
    if (!next) {
      this.activeCompletionRequest++;
      this.close();
      return;
    }
    await this.refreshCaches();
  }
  requestSentenceCompletion(editor) {
    if (!this.enabled) {
      new import_obsidian12.Notice("Inline suggestions are disabled.");
      return;
    }
    const view = this.app.workspace.getActiveViewOfType(import_obsidian12.MarkdownView);
    const targetEditor = editor ?? view?.editor;
    const file = view?.file;
    if (!targetEditor || !file || file.extension !== "md") {
      new import_obsidian12.Notice("Open a Markdown note to autocomplete.");
      return;
    }
    this.manualCompletionTrigger = true;
    const cursor = targetEditor.getCursor();
    const suggestInternal = this;
    if (typeof suggestInternal.trigger === "function") {
      suggestInternal.trigger(targetEditor, file, true);
      return;
    }
    if (cursor.ch > 0) {
      targetEditor.setCursor({ line: cursor.line, ch: cursor.ch - 1 });
      targetEditor.setCursor(cursor);
    } else {
      targetEditor.setCursor(cursor);
    }
  }
  async refreshCaches() {
    const now = Date.now();
    if (now - this.lastCacheRefresh < 5e3 && this.cachedSkills.length > 0) {
      return;
    }
    this.lastCacheRefresh = now;
    const settings = this.plugin.settings;
    const [skills, vaultWorkflows] = await Promise.all([
      loadVaultSkills(this.app, settings.skillsFolder).catch(() => []),
      loadVaultWorkflows(this.app, settings.workflowsFolder, DEFAULT_WORKFLOWS).catch(
        () => DEFAULT_WORKFLOWS
      )
    ]);
    this.cachedSkills = skills;
    this.cachedWorkflows = [...settings.customWorkflows ?? [], ...vaultWorkflows];
  }
  onTrigger(cursor, editor, file) {
    if (!this.enabled || file.extension !== "md") {
      return null;
    }
    const lineText = editor.getLine(cursor.line);
    const linePrefix = lineText.slice(0, cursor.ch);
    if (this.manualCompletionTrigger) {
      this.manualCompletionTrigger = false;
      console.debug("[NoteInlineSuggest] Manual completion triggered", { linePrefix });
      return {
        start: cursor,
        end: cursor,
        query: "__complete__:"
      };
    }
    if (linePrefix.endsWith("  ")) {
      console.debug("[NoteInlineSuggest] double-space trigger matched", { linePrefix });
      return {
        start: { line: cursor.line, ch: cursor.ch - 2 },
        end: cursor,
        query: "__complete__:strip"
      };
    }
    const tokenMatch = /(?:^|\s)([@/$])([^\n@/$]*)$/.exec(linePrefix);
    if (tokenMatch) {
      const trigger = tokenMatch[1];
      const query = tokenMatch[2] ?? "";
      const isValid = trigger === "@" ? query.length <= 60 : !/\s/.test(query);
      if (isValid) {
        const startCh = cursor.ch - (trigger.length + query.length);
        return {
          start: { line: cursor.line, ch: startCh },
          end: cursor,
          query: `${trigger}${query}`
        };
      }
    }
    return null;
  }
  async getSuggestions(context) {
    const rawQuery = context.query;
    if (rawQuery.startsWith("__complete__:")) {
      return await this.getSentenceCompletions(context);
    }
    await this.refreshCaches();
    const trigger = rawQuery[0];
    const query = rawQuery.slice(1).trim();
    if (trigger === "@") {
      return await this.getSemanticNoteSuggestions(query, context.file.path);
    }
    if (trigger === "$") {
      const q = query.toLowerCase();
      return this.cachedSkills.filter(
        (s) => s.name.toLowerCase().includes(q) || (s.description ?? "").toLowerCase().includes(q)
      ).slice(0, 10).map((skill) => ({
        kind: "skill",
        id: skill.name,
        label: skill.name,
        subtitle: skill.description,
        skill
      }));
    }
    if (trigger === "/") {
      const q = query.toLowerCase();
      const pool = this.cachedWorkflows.length ? this.cachedWorkflows : DEFAULT_WORKFLOWS;
      return pool.filter(
        (w) => w.name.toLowerCase().includes(q) || (w.description ?? "").toLowerCase().includes(q)
      ).slice(0, 10).map((workflow) => ({
        kind: "workflow",
        id: workflow.id,
        label: workflow.name,
        subtitle: workflow.description,
        workflow
      }));
    }
    return [];
  }
  async getSemanticNoteSuggestions(query, activePath) {
    const allFiles = this.app.vault.getMarkdownFiles().filter((f) => f.path !== activePath);
    const filesByPath = new Map(allFiles.map((f) => [f.path, f]));
    if (query.length < 2) {
      return allFiles.sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 10).map((file) => ({
        kind: "note",
        id: file.path,
        label: file.basename,
        subtitle: file.path,
        file
      }));
    }
    const results = [];
    const seen = /* @__PURE__ */ new Set();
    const memConfig = getVectorMemoryConfig(this.plugin.settings);
    if (memConfig.enabled) {
      try {
        const hits = (await this.vectorMemory.search(this.app, memConfig, query)).slice(
          0,
          8
        );
        for (const hit of hits) {
          const path = hit.path ?? hit.id ?? "";
          const file = filesByPath.get(path);
          if (!file || seen.has(file.path)) continue;
          seen.add(file.path);
          results.push({
            kind: "note",
            id: file.path,
            label: file.basename,
            subtitle: typeof hit.score === "number" ? `${file.path} \xB7 ${Math.round(hit.score * 100)}% match` : file.path,
            score: hit.score,
            file
          });
        }
      } catch (err) {
        console.warn("[NoteInlineSuggest] Vector search fallback to lexical:", err);
      }
    }
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const lexical = allFiles.filter((f) => {
      if (seen.has(f.path)) return false;
      const haystack = `${f.basename} ${f.path}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    }).sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, Math.max(0, 10 - results.length)).map((file) => ({
      kind: "note",
      id: file.path,
      label: file.basename,
      subtitle: file.path,
      file
    }));
    return [...results, ...lexical].slice(0, 10);
  }
  async getSentenceCompletions(context) {
    const requestId = ++this.activeCompletionRequest;
    const { editor, start } = context;
    const fromLine = Math.max(0, start.line - 25);
    const previousLines = fromLine < start.line ? editor.getRange({ line: fromLine, ch: 0 }, { line: start.line, ch: 0 }) : "";
    const currentLine = editor.getLine(start.line).slice(0, start.ch);
    const trimmed = `${previousLines}${currentLine}`.trim();
    console.debug("[NoteInlineSuggest] Context sent to model:", {
      lineNumber: start.line,
      currentLine,
      totalChars: trimmed.length
    });
    if (!trimmed) {
      new import_obsidian12.Notice("Sentence completion: no text found before cursor.");
      return [];
    }
    const s = this.plugin.settings;
    const baseUrl = String(
      s.baseUrl ?? s.endpoint ?? s.apiBaseUrl ?? s.serverUrl ?? "http://localhost:1234/v1"
    ).replace(/\/+$/, "");
    const settings = this.plugin.settings;
    const model = settings.inlineCompletionModel?.trim() || settings.model?.trim() || "";
    const apiKey = String(s.apiKey ?? "").trim();
    if (!model) {
      new import_obsidian12.Notice("Sentence completion: no model set in Agent Harness settings.");
      return [];
    }
    const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const cleanedContext = trimmed.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, "").trim();
    if (!cleanedContext) {
      return [];
    }
    try {
      const res = await (0, import_obsidian12.requestUrl)({
        url,
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 120,
          reasoning_effort: "none",
          chat_template_kwargs: { enable_thinking: false },
          messages: [
            {
              role: "system",
              content: "Continue the user\u2019s sentence naturally from the exact cursor position. Return ONLY the continuation words\u2014do NOT repeat the last words the user already typed. Maximum 1 sentence, no quotes, no preamble."
            },
            { role: "user", content: cleanedContext }
          ]
        })
      });
      const msg = res.json?.choices?.[0]?.message;
      let text = String(msg?.content ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/gi, "").trim();
      const lastLine = currentLine.trim();
      if (lastLine && text.toLowerCase().startsWith(lastLine.toLowerCase())) {
        text = text.slice(lastLine.length).replace(/^\s+/, "");
      }
      if (!text) {
        new import_obsidian12.Notice("Completion returned empty content.");
        return [];
      }
      new import_obsidian12.Notice(`Completion ready: ${text.slice(0, 60)}\u2026`);
      return [
        {
          kind: "completion",
          id: `completion-${Date.now()}`,
          label: text,
          subtitle: "AI sentence completion",
          completionText: text
        }
      ];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new import_obsidian12.Notice(`Sentence completion failed: ${msg}`);
      return [];
    }
  }
  renderSuggestion(item, el) {
    el.addClass("ah-editor-suggest-item");
    const titleEl = el.createDiv({ cls: "ah-editor-suggest-title" });
    if (item.kind === "completion") {
      titleEl.setText(item.label);
    } else {
      const prefix = item.kind === "note" ? "[[ " : item.kind === "skill" ? "Skill: " : "Workflow: ";
      titleEl.setText(`${prefix}${item.label}${item.kind === "note" ? " ]]" : ""}`);
    }
    if (item.subtitle) {
      el.createDiv({ cls: "ah-editor-suggest-sub", text: item.subtitle });
    }
  }
  selectSuggestion(item, _evt) {
    const ctx = this.context;
    if (!ctx) return;
    let replacement = "";
    if (item.kind === "note" && item.file) {
      replacement = this.app.fileManager.generateMarkdownLink(item.file, ctx.file.path);
    } else if (item.kind === "skill" && item.skill) {
      replacement = `\`skill:${item.skill.name}\``;
    } else if (item.kind === "workflow" && item.workflow) {
      replacement = item.workflow.promptTemplate;
    } else if (item.kind === "completion" && item.completionText) {
      const needsSpace = ctx.start.ch > 0 && !/\s$/.test(ctx.editor.getLine(ctx.start.line).slice(0, ctx.start.ch));
      replacement = `${needsSpace ? " " : ""}${item.completionText}`;
    }
    ctx.editor.replaceRange(replacement, ctx.start, ctx.end);
    ctx.editor.setCursor({
      line: ctx.start.line,
      ch: ctx.start.ch + replacement.length
    });
    this.close();
  }
};

// src/main.ts
function normalizeSkillsFolder2(folder) {
  const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? (0, import_obsidian13.normalizePath)(cleaned) : "Skills";
}
var AgentHarnessPlugin = class extends import_obsidian13.Plugin {
  noteSuggest = null;
  settings = { ...DEFAULT_SETTINGS };
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new AgentHarnessSettingTab(this.app, this));
    this.registerView(
      AGENT_HARNESS_VIEW_TYPE,
      (leaf) => new AgentHarnessView(leaf, this)
    );
    this.noteSuggest = new NoteInlineSuggest(this.app, this);
    this.registerEditorSuggest(this.noteSuggest);
    this.addRibbonIcon("bot", "Open Agent Harness", () => {
      void this.activateSidebarView();
    });
    this.addCommand({
      id: "open-agent-harness-sidebar",
      name: "Open Agent Harness in sidebar",
      callback: () => {
        void this.activateSidebarView();
      }
    });
    this.addCommand({
      id: "toggle-note-inline-suggest",
      name: "Toggle inline typing suggestions in active note",
      editorCallback: (editor, _ctx) => {
        if (!this.noteSuggest) return;
        const next = !this.noteSuggest.enabled;
        void this.noteSuggest.setEnabled(next, editor);
        new import_obsidian13.Notice(
          next ? "Inline note suggestions ON (type @, $, or })" : "Inline note suggestions OFF"
        );
      }
    });
    this.addCommand({
      id: "complete-sentence-inline",
      name: "Toggle inline sentence autocomplete",
      editorCallback: (editor) => {
        if (!this.noteSuggest) return;
        const next = !this.noteSuggest.enabled;
        void this.noteSuggest.setEnabled(next, editor);
        new import_obsidian13.Notice(`Inline autocomplete ${next ? "enabled" : "disabled"}.`);
      }
    });
  }
  onunload() {
    this.app.workspace.detachLeavesOfType(AGENT_HARNESS_VIEW_TYPE);
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings.skillsFolder = normalizeSkillsFolder2(this.settings.skillsFolder);
    if (!Array.isArray(this.settings.mcpServers)) {
      this.settings.mcpServers = [];
    }
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.refreshSidebarHeaderMeta();
  }
  async activateSidebarView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf("split", "vertical");
      await leaf.setViewState({
        type: AGENT_HARNESS_VIEW_TYPE,
        active: true
      });
    }
    await workspace.revealLeaf(leaf);
    return leaf;
  }
  async activateInlineView() {
    const view = this.app.workspace.getActiveViewOfType(import_obsidian13.MarkdownView);
    if (!view) {
      new import_obsidian13.Notice("Open a Markdown note to use inline suggestions.");
      return;
    }
    if (!this.noteSuggest) {
      this.noteSuggest = new NoteInlineSuggest(this.app, this);
      this.registerEditorSuggest(this.noteSuggest);
    }
    const next = !this.noteSuggest.enabled;
    await this.noteSuggest.setEnabled(next, view.editor);
    new import_obsidian13.Notice(
      next ? "Inline note suggestions ON (type @, $, or })" : "Inline note suggestions OFF"
    );
  }
  refreshSidebarHeaderMeta() {
    for (const leaf of this.app.workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof AgentHarnessView) {
        view.refreshHeaderMeta();
      }
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  normalizeSkillsFolder
});
