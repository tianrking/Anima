<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>Breathing local hands and living, self-forging tools into web-based AI.</h3>

<p>
  <img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" />
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="License" />
</p>

<p>
  <strong>English</strong> &nbsp;&bull;&nbsp;
  <a href="README.zh-HK.md">繁體中文</a> &nbsp;&bull;&nbsp;
  <a href="README.es.md">Español</a>
</p>

<p>
  <a href="#system-architecture">Architecture</a> &nbsp;&bull;&nbsp;
  <a href="#built-in-tools">Built-in Tools</a> &nbsp;&bull;&nbsp;
  <a href="#quickstart">Quickstart</a> &nbsp;&bull;&nbsp;
  <a href="#tool-forge">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#security-model">Security</a> &nbsp;&bull;&nbsp;
  <a href="#verification">Verification</a>
</p>

</div>

---

**Anima** is a local-first, high-performance Model Context Protocol (MCP) system composed of a single-binary Rust daemon (**`anima`**) and a hot-sync Chrome extension (**`Anima Bridge`**). It replaces the heavyweight `Node Proxy + server-filesystem + desktop-commander` stack with a lightweight native runtime that connects web AI interfaces (Google AI Studio, Gemini, ChatGPT, Claude, etc.) directly to your local engineering environment—and lets the AI forge, hot-load, and invoke new tools mid-conversation without restarting anything.

## At a Glance

| Dimension | Legacy Multi-Proxy Stack | **Anima** |
| --- | --- | --- |
| **Runtime Footprint** | Node.js proxy + multiple separate Node/Python MCP servers | **Single ~6.8 MB static Rust binary** (`anima`) with millisecond cold start |
| **Hot-Reload UX** | Restart proxy, refresh browser tab, manually tick new tools | **Zero-restart**: `notify` 150ms debounce &rarr; `notifications/tools/list_changed` &rarr; auto-checked in sidebar |
| **File Editing & Deletion** | Full-file overwrites burning tokens; raw `unlink` or read-only | **Atomic `.tmp` + `sync_all` + `rename`**, Unified Diff (`dry_run`), and **OS Trash by default** |
| **Tool Extensibility** | Write, bundle, register, and restart external MCP servers | **In-chat `forge_tool`**: AI writes `python3`/`bash`/`sh` + `.toml` and calls it on the very next turn |
| **Transport Reliability** | Fragile SSE drops across tabs; head-of-line blocking | **Full-duplex WebSocket (`mcp-v1`)** primary + non-blocking **`202` async SSE** compatibility |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["1. Browser Control Layer — Anima Bridge (Chrome Extension)"]
        DOM["Web AI DOM Adapter\nGemini / AI Studio / ChatGPT / Claude"]
        Store["Shadow DOM Sidebar\nZero-Flicker Auto-Enablement"]
        Client["Native WS & SSE Clients\nlist_changed Auto-Sync"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. Loopback Protocol Gateway — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\nsubprotocol: mcp-v1 + 20s Ping"]
        SSE["SSE (/sse + POST /message)\n202 Accepted Async Dispatch"]
        Guard["Security Guard\nOrigin Whitelist + Bearer / ?token="]
    end

    subgraph Daemon["3. Native Execution Layer — anima (Single Rust Binary)"]
        RPC["McpDispatcher\nJSON-RPC 2.0 Lifecycle"]
        Registry["Hot-Reload Registry (RwLock)\n+ notify Watcher (150ms Debounce)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (Regex Blacklist)"]
        Tools["Built-in P0 Tools\nAtomic FS + OS Trash + exec_command"]
        Forge["Tool Forge Runtime\n~/.anima/tools/*.toml + stdin/stdout"]

        RPC --> Registry
        RPC --> Tools
        RPC --> Forge
        Tools --> Sandbox
        Forge -->|atomic rename| Registry
        Registry -->|broadcast ToolsChanged| WS
        Registry -->|broadcast ToolsChanged| SSE
    end

    Client <-->|Primary Full-Duplex| WS
    Client <-->|Legacy Compatible| SSE
    WS --> Guard --> RPC
    SSE --> Guard
```

### Layer-by-Layer Design

| Layer | Component | Core Responsibilities |
| --- | --- | --- |
| **Frontend Control** | `Anima Bridge` (`extension/`) | Web DOM automation, `browser_*` native tools, Compact instruction pruning, silent `notifications/tools/list_changed` refresh, and immediate enablement of unseen forged tools without UI flicker |
| **Loopback Gateway** | `ws://127.0.0.1:3006/ws` & `http://127.0.0.1:3006/sse` | Bidirectional MCP JSON-RPC 2.0 (`initialize`, `ping`, `tools/list`, `tools/call`), `mcp-v1` subprotocol negotiation, non-blocking `202 Accepted` dispatch, and `GET /health` diagnostics |
| **Native Daemon** | `anima` (`daemon/`) | Canonicalized path sandbox, command regex guard, atomic FS + Unified Diff (`similar`) + OS trash (`trash`), Unix process-group timeout runner, and `forge_tool` persistence with rollback-safe validation |

> [!NOTE]
> **Why Anima keeps the core laser-focused (P0 vs. P2):**
> Anima intentionally avoids embedding **Rhai** (unfamiliar DSL syntax causes frequent LLM errors), **Wasmtime** (adds 15–25 MB binary bloat and prevents instant mid-chat compilation), and hardcoded **sysinfo** telemetry (trivial to generate in 5 lines via `forge_tool`). Standard `python3` / `bash` / `sh` scripts over `stdin`/`stdout` give LLMs near-100% first-try reliability with zero compile latency.

---

## Built-in Tools

All 10 built-in P0 tools are strictly bounded by `PathSandbox` and `CommandGuard`.

### Atomic Filesystem & OS Trash

| Tool | Purpose | Key Safety & Ergonomic Features |
| --- | --- | --- |
| `read_file` | Read UTF-8 text files | 1-based `start_line` / `end_line` slicing, `max_bytes` bounding, binary rejection |
| `write_file` | Create or overwrite files | Sibling `.anima.tmp.<uuid>` + `sync_all()` + atomic `rename()` |
| `edit_file` | Surgical incremental edits | Exact `old_text` match or 1-based line range; returns Unified Diff; `dry_run` preview |
| `list_dir` | Explore workspace trees | `max_depth` (1–6), `sort_by` (`name` \| `size` \| `modified`), symlink-escape filtering |
| `move_file` | Move or rename entries | Both `source` and `destination` sandboxed; `overwrite` guard |
| `delete_file` | Safe deletion | **OS Trash by default**; `permanent: true` requires `allow_permanent_delete = true`; root deletion blocked |

### Stateless Command Runner & Tool Forge

| Tool | Purpose | Key Safety & Ergonomic Features |
| --- | --- | --- |
| `exec_command` | Run bounded commands | Sandboxed `cwd`, regex blacklist, Unix `setpgid` + `kill(-pid, SIGKILL)` on timeout, 60/40 UTF-8 truncation |
| `forge_tool` | Create / update dynamic tools | Writes executable script + `.toml` atomically, reloads registry, broadcasts `notifications/tools/list_changed` |
| `unforge_tool` | Remove forged tools | Deletes manifest + script inside `~/.anima/tools/` and pushes `list_changed` |
| `list_forged_tools` | Inspect active forged tools | Returns runtime, schema, entrypoint, and optional source (`include_code: true`) |

---

## Quickstart

### 1. Build & Start the Rust Daemon (`anima`)

Requires Rust (`rustc` + `cargo`) and `python3` / `bash` / `sh`.

```bash
cd anima/daemon
cargo build --release

# Initialize ~/.anima/config.toml and ~/.anima/tools/ with one or more workspace roots
./target/release/anima init --root /path/to/your/workspace

# Start the daemon (default: 127.0.0.1:3006)
./target/release/anima start

# Inspect environment health and active tools
./target/release/anima doctor
./target/release/anima tools list
```

> [!TIP]
> Override the home directory, port, or roots per invocation with:
> `anima start --home /custom/home --port 3006 --root /path/a --root /path/b` (or `ANIMA_HOME=/custom/home`).

### 2. Build & Load `Anima Bridge` (Chrome Extension)

Requires Node.js `>= 22.13` and `pnpm`.

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and select `anima/extension/dist`.
3. Open Gemini, Google AI Studio, ChatGPT, or Claude, open the **MCP** sidebar, and click **Connect**.
   - **WebSocket** (`ws://127.0.0.1:3006/ws`) is pre-configured as the default transport.
   - **SSE** (`http://127.0.0.1:3006/sse`) is also supported out of the box.

---

## Tool Forge

When the AI needs a specialized capability mid-conversation (e.g., querying SQLite, parsing ASTs, or inspecting system metrics), it invokes `forge_tool`:

```json
{
  "name": "word_count",
  "description": "Count words and lines in input text",
  "runtime": "python3",
  "input_schema": {
    "type": "object",
    "properties": { "text": { "type": "string" } },
    "required": ["text"]
  },
  "code": "import json, sys\ndata = json.load(sys.stdin)\ntext = data['text']\nprint(json.dumps({'words': len(text.split()), 'lines': len(text.splitlines())}))"
}
```

1. **Atomic Persistence**: `anima` writes `~/.anima/tools/word_count.py` (`0755`) and `~/.anima/tools/word_count.toml` via `.anima.tmp.<uuid>` + `rename`.
2. **Rollback-Safe Registry**: If a manually edited `.toml` file fails validation, the registry logs a warning and **preserves the previous valid version** so live sessions never break.
3. **Instant Sync**: `anima` pushes `notifications/tools/list_changed` over WebSocket & SSE; `Anima Bridge` silently refreshes `tools/list` and auto-enables `word_count` without flashing or overwriting your existing tool toggles.
4. **Runtime Contract**: Arguments JSON is piped to `stdin` (no shell escaping issues) with `ANIMA_TOOL_NAME` and `ANIMA_TOOLS_DIR` set; `stdout` is returned as the MCP result.

---

## Security Model

> [!IMPORTANT]
> Anima is engineered for safe local autonomy on developer machines:

1. **Loopback-Only Binding**: Binds `127.0.0.1` by default, isolating all ports from LAN or external networks.
2. **Origin & Token Guards**: Permits only no-`Origin` CLI/native clients, `chrome-extension://`, `moz-extension://`, `localhost`, `127.0.0.1`, and `allowed_origins` (`403 Forbidden` otherwise). Optional `auth_token` enforces `Authorization: Bearer <token>` or `?token=<token>` (`401 Unauthorized`).
3. **Canonicalized Path Sandbox**: Every read resolves symlinks via `fs::canonicalize()`. Every write resolves its deepest existing ancestor, rejects `..` in non-existent segments, and verifies containment inside `allowed_roots`.
4. **Trash-First Deletion & Root Protection**: `delete_file` routes to OS trash by default and always refuses deleting configured `allowed_roots`.
5. **Process-Group Isolation**: `exec_command` and forged scripts run in dedicated Unix process groups; timeouts kill the entire group (`SIGKILL`) to eliminate orphan processes.

---

## Configuration & Repository Layout

<details>
<summary><strong>Expand default <code>~/.anima/config.toml</code> reference</strong></summary>

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # When non-empty, requires Bearer <token> or ?token=<token>
allowed_origins = []         # Extra origins beyond extension/localhost loopback

[security]
allowed_roots = ["/path/to/your/workspace"]
allow_permanent_delete = false
blocked_command_patterns = [
    "(?i)\\brm\\s+(-[a-z]*[rf][a-z]*\\s+)+(/|~/?)(\\s|$|\\*)",
    "(?i)\\bmkfs(\\.[a-z0-9]+)?\\b",
    "(?i)\\bdd\\b.*\\bof=/dev/",
    ":\\(\\)\\s*\\{\\s*:\\|:&\\s*\\};:",
    "(?i)\\b(shutdown|reboot|halt|poweroff)\\b",
    ">\\s*/dev/(sd[a-z]|nvme[0-9]+|disk[0-9]+)",
]

[exec]
default_timeout_ms = 30000
max_timeout_ms = 120000
max_output_bytes = 65536

[forge]
default_timeout_ms = 30000
max_timeout_ms = 120000
allowed_runtimes = ["python3", "bash", "sh"]
```

</details>

<details>
<summary><strong>Expand repository directory layout</strong></summary>

```text
anima/
├── assets/
│   └── anima-banner.jpg      # Project hero banner
├── README.md                 # English documentation (default)
├── README.zh-HK.md           # Traditional Chinese documentation
├── README.es.md              # Spanish documentation
├── daemon/                   # Single-binary Rust MCP daemon (crate: anima)
│   ├── Cargo.toml
│   ├── src/
│   │   ├── config.rs         # ~/.anima/config.toml & home resolution
│   │   ├── sandbox.rs        # PathSandbox & CommandGuard
│   │   ├── registry/         # RwLock ToolRegistry, schema validation, 150ms notify watcher
│   │   ├── tools/            # Atomic FS + OS trash, exec_command, forge_tool runtime
│   │   ├── mcp/              # JSON-RPC 2.0 dispatcher & Axum WS/SSE gateway
│   │   ├── util/             # Atomic write-sync-rename & UTF-8 head/tail truncation
│   │   ├── lib.rs
│   │   └── main.rs           # CLI: start | init | doctor | tools list
│   └── tests/
│       └── integration.rs    # Sandbox, FS, exec, forge, WS & SSE live push tests
├── extension/                # Anima Bridge Chrome extension
└── scripts/
    └── verify-e2e.mjs        # Cross-stack E2E verification (WS + SSE SDK + forge_tool)
```

</details>

---

## Verification

```bash
# 1. Rust unit & integration tests + release binary
cd anima/daemon
cargo test
cargo build --release

# 2. Extension type-check, unit tests, and production bundle
cd ../extension
pnpm type-check
pnpm test
pnpm build

# 3. Cross-stack live E2E verification (WS + SSE + forge_tool + list_changed)
cd ..
node scripts/verify-e2e.mjs
```

---

## License & Acknowledgments

- **Daemon & Scripts** (`anima/daemon`, `anima/scripts`): Licensed under the **MIT License**.
- **Anima Bridge (`anima/extension`)**: 100% original MIT-licensed Chrome MV3 extension; UX inspired by [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) and [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G).
