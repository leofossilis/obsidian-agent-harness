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
var import_obsidian12 = require("obsidian");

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

// src/skills/loader.ts
var import_obsidian3 = require("obsidian");
function normalizeSkillsFolder(folder) {
  const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? (0, import_obsidian3.normalizePath)(cleaned) : "Skills";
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
  const folder = (0, import_obsidian3.normalizePath)(skillsFolder.trim() || "Skills");
  const files = app.vault.getMarkdownFiles().filter((f) => {
    const p = (0, import_obsidian3.normalizePath)(f.path);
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
      id: (0, import_obsidian3.normalizePath)(file.path),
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

// src/memory/vectorMemory.ts
var import_obsidian4 = require("obsidian");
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
  return (0, import_obsidian4.normalizePath)(cleaned || "Model/memory-index.json");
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
  const res = await (0, import_obsidian4.requestUrl)({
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
    const folderPrefix = options?.folder ? (0, import_obsidian4.normalizePath)(options.folder.trim()).replace(/\/+$/, "") + "/" : "";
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
  model: "local-model",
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
  customWorkflows: DEFAULT_WORKFLOWS
};
function normalizeBaseUrl3(url) {
  return url.trim().replace(/\/+$/, "");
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
    const json2 = res2.json;
    return (json2.data ?? []).map((m) => m.id).filter((id) => Boolean(id));
  }
  const modelsUrl = baseUrl.endsWith("/models") ? baseUrl : baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
  const headers = {};
  if (settings.apiKey) headers["Authorization"] = `Bearer ${settings.apiKey}`;
  const res = await (0, import_obsidian7.requestUrl)({ url: modelsUrl, method: "GET", headers, throw: false });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}: ${res.text || "Failed to fetch models"}`);
  }
  const json = res.json;
  return (json.data ?? []).map((m) => m.id).filter((id) => Boolean(id));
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
  discoveredModels = [];
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Agent Harness Settings" });
    let endpointInputEl = null;
    let modelDropdownEl = null;
    let modelTextInputEl = null;
    let testStatusEl = null;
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
    new import_obsidian7.Setting(containerEl).setName("Prompt template").setDesc("Supports {{prompt}}, {{active_note}}, {{active_note_path}}, {{attached_notes}}, {{selection}}, {{date}}.").addTextArea((area) => {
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
    const syncModelOptions = () => {
      if (!modelDropdownEl) return;
      const current = this.plugin.settings.model;
      const options = Array.from(
        /* @__PURE__ */ new Set([...current ? [current] : [], ...this.discoveredModels])
      );
      modelDropdownEl.empty();
      if (options.length === 0) {
        modelDropdownEl.createEl("option", {
          value: "",
          text: "No models fetched yet (use text box or Test Connection)"
        });
        return;
      }
      for (const id of options) {
        const opt = modelDropdownEl.createEl("option", { value: id, text: id });
        if (id === current) opt.selected = true;
      }
    };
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
        this.discoveredModels = [];
        syncModelOptions();
        await this.plugin.saveSettings();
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
      })
    );
    const modelSetting = new import_obsidian7.Setting(containerEl).setName("Default model").setDesc("Select a fetched model or enter a model ID manually.").addDropdown((dropdown) => {
      modelDropdownEl = dropdown.selectEl;
      syncModelOptions();
      dropdown.onChange(async (value) => {
        if (!value) return;
        this.plugin.settings.model = value;
        if (modelTextInputEl) modelTextInputEl.value = value;
        await this.plugin.saveSettings();
      });
    }).addText((text) => {
      modelTextInputEl = text.inputEl;
      text.setPlaceholder("local-model").setValue(this.plugin.settings.model).onChange(async (value) => {
        this.plugin.settings.model = value.trim();
        syncModelOptions();
        await this.plugin.saveSettings();
      });
    });
    modelSetting.controlEl.addClass("ah-model-controls");
    const testSetting = new import_obsidian7.Setting(containerEl).setName("Connection test").setDesc("Verify reachability and refresh available models from the endpoint.").addButton(
      (btn) => btn.setButtonText("Test connection").setCta().onClick(async () => {
        btn.setDisabled(true);
        btn.setButtonText("Testing\u2026");
        if (testStatusEl) testStatusEl.setText("Contacting endpoint\u2026");
        try {
          const models = await fetchAvailableModels(this.plugin.settings);
          this.discoveredModels = models;
          if (models.length > 0 && !this.plugin.settings.model.trim()) {
            this.plugin.settings.model = models[0];
            if (modelTextInputEl) modelTextInputEl.value = models[0];
            await this.plugin.saveSettings();
          }
          syncModelOptions();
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
      text: ""
    });
    new import_obsidian7.Setting(containerEl).setName("Max turns").setDesc("Maximum tool-calling iterations per run.").addSlider(
      (slider) => slider.setLimits(1, 25, 1).setValue(this.plugin.settings.maxTurns).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.maxTurns = value;
        await this.plugin.saveSettings();
      })
    );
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
      (text) => text.setPlaceholder("Agent Harness/memory-index.json").setValue(this.plugin.settings.memoryIndexPath).onChange(async (value) => {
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
        const def = "Model/conversations";
        this.plugin.settings.conversationsFolder = def;
        if (convInputEl) convInputEl.value = def;
        await this.plugin.saveSettings();
        new import_obsidian7.Notice(`Agent Harness: Conversations folder reset to "${def}".`);
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Include reasoning blocks").setDesc("Save `<think>` / reasoning output inside a collapsible `<details>` block.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.saveReasoningInMarkdown).onChange(async (value) => {
        this.plugin.settings.saveReasoningInMarkdown = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian7.Setting(containerEl).setName("Require approval for writes").setDesc("Pause and ask before executing tools that modify vault notes.").addToggle(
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
  return Boolean(err && typeof err === "object" && err.name === "AbortError");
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
    this.history.push({ role: "user", content: trimmed });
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
          if (partial || streamedReasoning.trim()) {
            callbacks.onAssistantMessage?.(partial, result.reasoning ?? streamedReasoning);
          }
          notifyStopped();
          return;
        }
        const finalText = (result.text ?? streamedText).trim();
        const finalReasoning = (result.reasoning ?? streamedReasoning).trim() || void 0;
        if (!finalText) {
          callbacks.onNotice?.(
            `Model (${result.model || settings.model}) returned an empty response.`
          );
          return;
        }
        this.history.push({ role: "assistant", content: finalText });
        callbacks.onAssistantMessage?.(finalText, finalReasoning);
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
  isRunning = false;
  activeStream = null;
  renderComponent = new import_obsidian11.Component();
  selectedSkills = [];
  attachedFiles = [];
  chipsEl = null;
  skillChipsEl = null;
  activeWorkflow = null;
  workflowChipEl = null;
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
    this.render();
  }
  async onClose() {
    this.runner.stop();
    this.renderComponent.unload();
    this.readyNoticeEl = null;
    this.activeStream = null;
    this.chipsEl = null;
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
    const activeBtn = contextBar.createEl("button", {
      cls: "ah-attach-btn",
      attr: { type: "button", "aria-label": "Attach active note" }
    });
    activeBtn.setText("+ Active note");
    activeBtn.addEventListener("click", () => {
      const active = this.app.workspace.getActiveFile();
      if (!active || active.extension !== "md") {
        new import_obsidian11.Notice("No active Markdown note to attach.");
        return;
      }
      this.addAttachedFile(active);
    });
    const attachBtn = contextBar.createEl("button", {
      cls: "ah-attach-btn",
      attr: { type: "button", "aria-label": "Attach note" }
    });
    (0, import_obsidian11.setIcon)(attachBtn, "paperclip");
    attachBtn.createSpan({ text: " Attach note" });
    attachBtn.addEventListener("click", () => {
      new NoteSuggestModal(this.app, (file) => this.addAttachedFile(file)).open();
    });
    const skillBtn = contextBar.createEl("button", {
      cls: "ah-attach-btn",
      attr: { type: "button", "aria-label": "Select skill" }
    });
    (0, import_obsidian11.setIcon)(skillBtn, "sparkles");
    skillBtn.createSpan({ text: " Skills" });
    skillBtn.addEventListener("click", async () => {
      const allSkills = await loadVaultSkills(
        this.app,
        this.plugin.settings.skillsFolder
      );
      if (allSkills.length === 0) {
        new import_obsidian11.Notice(`No skills found in ${this.plugin.settings.skillsFolder || "skills folder"}.`);
        return;
      }
      new SkillSuggestModal(this.app, allSkills, (skill) => {
        this.addSelectedSkill(skill);
      }).open();
    });
    const workflowBtn = contextBar.createEl("button", {
      cls: "ah-attach-btn",
      attr: { type: "button", "aria-label": "Select workflow" }
    });
    (0, import_obsidian11.setIcon)(workflowBtn, "workflow");
    workflowBtn.createSpan({ text: " Workflows" });
    workflowBtn.addEventListener("click", async () => {
      const vaultWorkflows = await loadVaultWorkflows(
        this.app,
        this.plugin.settings.workflowsFolder,
        DEFAULT_WORKFLOWS
      );
      const combined = [...this.plugin.settings.customWorkflows, ...vaultWorkflows];
      new WorkflowSuggestModal(this.app, combined, (wf) => {
        this.activeWorkflow = wf;
        this.renderWorkflowChip();
      }).open();
    });
    this.workflowChipEl = composer.createDiv({ cls: "ah-chips" });
    this.renderWorkflowChip();
    this.skillChipsEl = composer.createDiv({ cls: "ah-chips" });
    this.renderSkillChips();
    this.chipsEl = composer.createDiv({ cls: "ah-chips" });
    this.renderAttachedChips();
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
    this.actionBtnEl = composer.createEl("button", {
      cls: "mod-cta ah-action-btn",
      text: "Send"
    });
    this.actionBtnEl.addEventListener("click", () => {
      if (this.isRunning) {
        this.runner.stop();
      } else {
        void this.handleRun();
      }
    });
  }
  refreshHeaderMeta() {
    const provider = this.plugin.settings.provider;
    const model = this.plugin.settings.model.trim() || "no model set";
    const show = this.plugin.settings.showDefaultModelInSidebar;
    if (this.modelEl) {
      if (!show || !this.plugin.settings.model.trim()) {
        this.modelEl.setText("");
        this.modelEl.toggleClass("is-hidden", true);
      } else {
        this.modelEl.setText(model);
        this.modelEl.title = `Default model (${provider}): ${model}`;
        this.modelEl.toggleClass("is-hidden", false);
      }
    }
    if (this.readyNoticeEl) {
      this.readyNoticeEl.setText(`Ready (${provider} \xB7 ${model})`);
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
      this.actionBtnEl.setText(running ? "Stop" : "Send");
      this.actionBtnEl.toggleClass("mod-warning", running);
      this.actionBtnEl.toggleClass("mod-cta", !running);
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
  addAttachedFile(file) {
    if (this.attachedFiles.some((f) => f.path === file.path)) return;
    this.attachedFiles.push(file);
    this.renderAttachedChips();
  }
  removeAttachedFile(path) {
    this.attachedFiles = this.attachedFiles.filter((f) => f.path !== path);
    this.renderAttachedChips();
  }
  addSelectedSkill(skill) {
    if (this.selectedSkills.some((s) => s.name === skill.name)) return;
    this.selectedSkills.push(skill);
    this.renderSkillChips();
  }
  removeSelectedSkill(name) {
    this.selectedSkills = this.selectedSkills.filter((s) => s.name !== name);
    this.renderSkillChips();
  }
  renderSkillChips() {
    if (!this.skillChipsEl) return;
    this.skillChipsEl.empty();
    for (const skill of this.selectedSkills) {
      const chip = this.skillChipsEl.createDiv({ cls: "ah-chip ah-chip-skill" });
      const icon = chip.createSpan({ cls: "ah-chip-icon" });
      (0, import_obsidian11.setIcon)(icon, "sparkles");
      chip.createSpan({ text: skill.name, cls: "ah-chip-label" });
      const removeBtn = chip.createEl("button", {
        text: "\xD7",
        cls: "ah-chip-remove",
        attr: { type: "button", "aria-label": `Remove ${skill.name}` }
      });
      removeBtn.addEventListener("click", () => this.removeSelectedSkill(skill.name));
    }
  }
  renderAttachedChips() {
    if (!this.chipsEl) return;
    this.chipsEl.empty();
    for (const file of this.attachedFiles) {
      const chip = this.chipsEl.createDiv({ cls: "ah-chip" });
      chip.createSpan({ text: file.basename, cls: "ah-chip-label" });
      const removeBtn = chip.createEl("button", {
        text: "\xD7",
        cls: "ah-chip-remove",
        attr: { type: "button", "aria-label": `Remove ${file.basename}` }
      });
      removeBtn.addEventListener("click", () => this.removeAttachedFile(file.path));
    }
  }
  renderWorkflowChip() {
    if (!this.workflowChipEl) return;
    this.workflowChipEl.empty();
    if (!this.activeWorkflow) return;
    const chip = this.workflowChipEl.createDiv({ cls: "ah-chip ah-chip-workflow" });
    const icon = chip.createSpan({ cls: "ah-chip-icon" });
    (0, import_obsidian11.setIcon)(icon, "workflow");
    chip.createSpan({ text: this.activeWorkflow.name, cls: "ah-chip-label" });
    const removeBtn = chip.createEl("button", {
      text: "\xD7",
      cls: "ah-chip-remove",
      attr: { type: "button", "aria-label": `Remove workflow ${this.activeWorkflow.name}` }
    });
    removeBtn.addEventListener("click", () => {
      this.activeWorkflow = null;
      this.renderWorkflowChip();
    });
  }
  async handleRun() {
    if (!this.inputEl || this.isRunning) return;
    const prompt = this.inputEl.value.trim();
    if (!prompt) return;
    this.inputEl.value = "";
    const allSkills = await loadVaultSkills(this.app, this.plugin.settings.skillsFolder);
    const autoSkills = selectActiveSkills(allSkills, prompt, {
      enabledIds: this.plugin.settings.enabledSkillIds,
      autoMatch: this.plugin.settings.autoMatchSkills
    });
    const skillMap = /* @__PURE__ */ new Map();
    for (const s of [...this.selectedSkills, ...autoSkills]) {
      skillMap.set(s.name, s);
    }
    const activeSkills = Array.from(skillMap.values());
    if (activeSkills.length > 0) {
      this.appendSystemNotice(`Skills active: ${activeSkills.map((s) => s.name).join(", ")}`);
    }
    const attachedNotes = [];
    for (const file of this.attachedFiles) {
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
    let lastAssistantText = "";
    let lastReasoning;
    await this.runner.run(
      prompt,
      this.plugin.settings,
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
            userPrompt: prompt,
            assistantText: lastAssistantText,
            reasoning: lastReasoning,
            skillsUsed: activeSkills.map((s) => s.name),
            provider: this.plugin.settings.provider,
            model: this.plugin.settings.model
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
          title: prompt.slice(0, 60),
          text: `User: ${prompt}
Assistant: ${lastAssistantText}`
        });
      } catch (err) {
        console.warn("[AgentHarness] Failed to index memory:", err);
      }
    }
  }
};

// src/main.ts
function normalizeSkillsFolder2(folder) {
  const cleaned = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return cleaned ? (0, import_obsidian12.normalizePath)(cleaned) : "Skills";
}
var AgentHarnessPlugin = class extends import_obsidian12.Plugin {
  settings = { ...DEFAULT_SETTINGS };
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new AgentHarnessSettingTab(this.app, this));
    this.registerView(
      AGENT_HARNESS_VIEW_TYPE,
      (leaf) => new AgentHarnessView(leaf, this)
    );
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
    for (const leaf of this.app.workspace.getLeavesOfType(AGENT_HARNESS_VIEW_TYPE)) {
      if (leaf.view instanceof AgentHarnessView) {
        leaf.view.refreshHeaderMeta();
      }
    }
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
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  normalizeSkillsFolder
});
