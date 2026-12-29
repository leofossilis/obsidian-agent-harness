# Agent Harness (Obsidian Plugin)

An Obsidian plugin that brings a clean sidebar UI, in-vault storage for conversations, skills, and workflows, inline editor suggestions, vector-backed semantic note search, local LLM sentence autocompletion, and MCP server integration directly into your vault.

## ✨ Key Features

- **🖥️ Clean Sidebar UI**
  A streamlined, distraction-free sidebar workspace with optional active default model display in the header (`Show default model in sidebar`), keeping your chat and agent runs right alongside your notes.

- **🗄️ In-Vault Storage (Conversations, Skills & Workflows)**
  Everything lives as plain Markdown files inside your vault so it stays portable, searchable, and version-control friendly:
  - **Conversations** (`Model/conversations`): Automatically save and append chat sessions as Markdown notes, with optional collapsible reasoning blocks.
  - **Skills** (`Skills`): Store, scan, and auto-match reusable agent skills as Markdown files.
  - **Workflows** (`Model/workflows`): Create and store Markdown workflow templates supporting `{{prompt}}`, `{{active_note}}`, `{{active_note_path}}`, `{{attached_notes}}`, `{{selection}}`, and `{{date}}`.

- **⚡ Double-Space Inline Autocompletion (`  `)**
  Type two spaces mid-sentence to trigger fast, context-aware continuations from your local or OpenAI-compatible LLM. Includes guards for empty/indented lines, YAML frontmatter stripping, `<think>` tag cleanup, and prefix deduplication—while showing the active model right in the popup.

- **🧠 Dedicated Model Controls & Live Testing**
  Configure **Default model** and **Inline completion model** independently via synced dropdowns or manual IDs. Built-in **Test** buttons measure latency, confirm the resolved model ID, and display a sample reply before you start writing.

- **🔎 Semantic Note Search (`@`)**
  Find and link relevant vault notes directly inside your editor using `VaultVectorMemory`, with automatic fallback to lexical filename/path matching.

- **🛠️ Inline Skills (`$`) & Workflows (`/`)**
  Insert vault skills and reusable workflow templates on the fly without leaving your note.

- **🔌 Multi-Provider & MCP Support**
  Works out of the box with **LM Studio**, **OpenAI-compatible APIs**, **Ollama**, and **Anthropic**, plus configurable Streamable HTTP / JSON-RPC **MCP servers** with connection testing.

- **🗂️ Vector Memory & Safety Controls**
  Built-in embeddings configuration, note indexing (`Model/memory-index.json`), similarity thresholds, index-clearing tools, and optional write-approval prompts for file-modifying actions.

- **🎛️ One-Command Toggle**
  Quickly enable or disable inline suggestions from the Command Palette or a custom hotkey with **Toggle inline sentence autocomplete** (`complete-sentence-inline`).

## Project Structure

```text
src/
├── main.ts                  # Plugin lifecycle, commands, and EditorSuggest registration
├── settings.ts              # Settings schema, defaults, model fetching, and settings tab
├── editor/
│   └── NoteInlineSuggest.ts # Inline @, $, /, and double-space LLM completions
├── memory/
│   └── vectorMemory.ts      # VaultVectorMemory & index inspection/embedding helpers
├── skills/
│   └── loader.ts            # Vault skill discovery
├── workflows/
│   └── workflows.ts         # Default and vault-backed workflow templates
├── mcp/
│   └── client.ts            # MCP server tool listing client
└── storage/
    └── conversationStore.ts # Markdown transcript helpers
```
## Install and Build:

**Clone repo**
```bash
git clone https://github.com/leofossilis/obsidian-agent-harness
cd obsidian-agent-harness
```

**Build (Bun)**
```bash
bun install
bun run build
```

## TO DO

- [ ] Add support for **OpenRouter** and other API providers.
- [ ] Implement **MCP regestry** for server discovery.
- [ ] Add **custom hotkey support** for all actions.
