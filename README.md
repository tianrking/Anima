# Anima

> **Breathing local hands and living, self-forging tools into web-based AI.**

<p align="left">
  <strong>English</strong> &bull;
  <a href="README.zh-TW.md">繁體中文</a> &bull;
  <a href="README.es.md">Español</a>
</p>

**Anima** is a local-first, high-performance MCP (Model Context Protocol) system composed of a single-binary Rust daemon (**`anima`**) and a hot-sync Chrome extension (**`Anima Bridge`**). It replaces the heavyweight `Node Proxy + server-filesystem + desktop-commander` stack with a lightweight native runtime that connects web AI interfaces (Google AI Studio, Gemini, ChatGPT, Claude, etc.) directly to your local engineering environment—and lets the AI forge, hot-load, and invoke new tools mid-conversation without restarting anything.

---

## Why Anima?

Cloud web models live inside a browser sandbox: they cannot atomically patch local files, move items to the OS trash safely, run bounded commands, or grow new tools on demand. Existing bridges suffer from three chronic friction points:

1. **Multi-process bloat & slow startup**: Running a Node.js MCP proxy alongside separate filesystem and shell MCP servers consumes hundreds of megabytes of memory and breaks easily.
2. **Broken hot-reload UX**: Adding a new local tool forces a daemon restart, a page refresh, or manually checking boxes in the extension sidebar before the model can use it.
3. **Unsafe or token-wasteful file I/O**: Legacy filesystem servers often rewrite entire files (burning tokens), lack safe OS trash deletion, or leak path traversal across symlinks.

**Anima** solves all three in a clean three-tier architecture.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["1. Browser Control Layer — Anima Bridge (Chrome Extension)"]
        DOM["Web AI DOM Adapter\n(Gemini / AI Studio / ChatGPT / Claude)"]
        Store["Zustand Tool Store\n(Auto-Enable Unseen Forged Tools)"]
        Client["McpClient Core\n(ToolListChangedNotificationSchema Listener)"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. Loopback Protocol Gateway — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\nsubprotocol: mcp-v1 + 20s Ping"]
        SSE["SSE (/sse + POST /message)\n202 Accepted Async Dispatch"]
        Guard["Security Guard\nOrigin Whitelist + Bearer / ?token="]
    end

    subgraph Daemon["3. Native Execution Layer — anima (Single Rust Binary)"]
        RPC["McpDispatcher\n(JSON-RPC 2.0 Lifecycle)"]
        Registry["Hot-Reload Registry (RwLock)\n+ notify Watcher (150ms Debounce)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (Regex Blacklist)"]
        Tools["Built-in P0 Tools\nAtomic FS + OS Trash + exec_command"]
        Forge["Tool Forge Runtime\n~/.anima/tools/*.toml + stdin/stdout Scripts"]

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

### Three-Tier Responsibilities

| Layer | Component | Core Responsibilities | Pain Points Eliminated |
| --- | --- | --- | --- |
| **Frontend Control Layer** | `Anima Bridge` (`extension/`) | Web DOM automation, `browser_*` native tools, Compact instruction pruning, `notifications/tools/list_changed` silent refresh, zero-flicker auto-enablement for newly forged tools | Eliminates SSE tab-switch drops, manual checkbox clicking after hot-reload, and prompt bloat |
| **Loopback Protocol Layer** | `ws://127.0.0.1:3006/ws` & `http://127.0.0.1:3006/sse` | Bidirectional MCP JSON-RPC 2.0 (`initialize`, `ping`, `tools/list`, `tools/call`), `mcp-v1` subprotocol negotiation, `POST /message` `202 Accepted` non-blocking dispatch, `GET /health` | Prevents concurrent tool calls from blocking one another; blocks unauthorized cross-origin web pages |
| **Native Execution Layer** | `anima` single Rust binary (`daemon/`) | Canonicalized path sandbox, command regex guard, atomic FS + Unified Diff patching + OS trash, process-group timeout runner, `forge_tool` persistence + 150ms debounced watcher | Millisecond cold start (~6.8 MB binary), zero-restart dynamic tool creation, rollback-safe manifest validation |

### Engineering Priority Decisions (P0 Core)

Anima intentionally focuses on a rock-solid P0 kernel without bloated runtimes:

- **Included in P0**: Dual-compatible local loopback gateway (WebSocket primary + SSE compatibility), `RwLock` hot-reload registry with 150ms debounced OS file watcher, atomic file engine with Unified Diff (`similar`) & native OS trash (`trash`), stateless `tokio::process::Command` runner with Unix process-group `SIGKILL` timeout cleanup, `forge_tool` backed by standard `python3` / `bash` / `sh` over `stdin`/`stdout`, `~/.anima/` config/tools persistence, and the extension hot-sync patch.
- **Intentionally omitted from core**: In-process Rhai DSL (high LLM syntax error rate), embedded Wasmtime (adds ~15–25 MB binary bloat and prevents instant mid-chat script authoring), and hardcoded hardware telemetry (trivial to generate on demand via `forge_tool`).

---

## Built-in Tool Reference (10 P0 Tools)

### Atomic Filesystem & OS Trash Engine
- **`read_file`**: Read UTF-8 text files inside `allowed_roots` with 1-based `start_line`/`end_line` slicing and `max_bytes` head/tail bounding; automatically detects and rejects binary files.
- **`write_file`**: Atomically write files via a sibling `.anima.tmp.<uuid>` temp file + `sync_all()` + `rename()`, preventing partial writes.
- **`edit_file`**: Patch files via exact `old_text` match (fails on ambiguity unless `replace_all=true`) or 1-based line ranges (`start_line..=end_line`), returning a Unified Diff; supports `dry_run: true` preview.
- **`list_dir`**: Bounded directory listing (`max_depth` 1–6, `max_entries` up to 1000) with sorting by `name`, `size`, or `modified` timestamp and symlink-escape filtering.
- **`move_file`**: Sandbox-verified move/rename for files and directories (with `overwrite` guard).
- **`delete_file`**: Moves targets to the native OS trash by default. Physical deletion requires **both** `permanent: true` and `security.allow_permanent_delete = true` in `config.toml`. Deleting an `allowed_root` itself is always refused.

### Stateless Command Runner
- **`exec_command`**: Executes commands with sandboxed `cwd`, optional `args` (bypassing `/bin/sh`), custom `env`, and bounded `timeout_ms`.
  - Checks commands against `security.blocked_command_patterns` before spawning.
  - Places each Unix child process into its own process group (`setpgid(0, 0)`) and kills the entire group (`kill(-pid, SIGKILL)`) on timeout to prevent orphan processes.
  - Captures `stdout`, `stderr`, and `exit_code`, truncating oversized output with a UTF-8-safe 60% head / 40% tail strategy.

### Tool Forge & Script Runtime
- **`forge_tool`**: Creates or updates a dynamic MCP tool (`name`, `description`, `input_schema`, `runtime` in `python3` / `bash` / `sh`, `code`, optional `timeout_ms`). Atomically writes the executable script first, then the `.toml` manifest into `~/.anima/tools/`, immediately reloads the registry, and pushes `notifications/tools/list_changed` to all connected clients.
- **`unforge_tool`**: Removes a forged tool's manifest and script from `~/.anima/tools/` and pushes `notifications/tools/list_changed`.
- **`list_forged_tools`**: Lists all active dynamic tools (with optional `include_code: true`).

---

## Quickstart

### 1. Build & Run the Rust Daemon (`anima`)

Prerequisites: Rust toolchain (`rustc` + `cargo`), `python3` / `bash` / `sh` for forged tools.

```bash
cd anima/daemon
cargo build --release

# Initialize ~/.anima/config.toml and ~/.anima/tools/ with one or more workspace roots
./target/release/anima init --root /path/to/your/workspace

# Start the daemon (default: 127.0.0.1:3006)
./target/release/anima start

# Diagnostics & tool inspection
./target/release/anima doctor
./target/release/anima tools list
```

Useful CLI overrides:
- `anima start --home /custom/home --port 3006 --root /path/a --root /path/b`
- Or set `ANIMA_HOME=/custom/home`.

### 2. Build & Load `Anima Bridge` (Chrome Extension)

Prerequisites: Node.js `>= 22.13`, `pnpm`.

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. Open `chrome://extensions/` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `anima/extension/dist`.
3. Open Gemini, Google AI Studio, ChatGPT, or Claude, open the **MCP** sidebar, and click **Connect**.
   - Default transport is **WebSocket** (`ws://127.0.0.1:3006/ws`).
   - **SSE** (`http://127.0.0.1:3006/sse`) is also supported seamlessly.

---

## Configuration & Forged Tool Format

### `~/.anima/config.toml`

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # When non-empty, requires Authorization: Bearer <token> or ?token=<token>
allowed_origins = []         # Default permits no-Origin, chrome-extension://, moz-extension://, localhost, 127.0.0.1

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

### `~/.anima/tools/<name>.toml` & Script Runtime Contract

When a forged tool is invoked via `tools/call`:
- `anima` spawns `<runtime> <script_path>` inside `primary_root` with `ANIMA_TOOL_NAME` and `ANIMA_TOOLS_DIR` set.
- JSON `arguments` are piped into `stdin` (eliminating shell quoting/escaping bugs).
- Whatever the script writes to `stdout` is returned as the MCP tool response (`isError` reflects non-zero exit code or timeout).
- Both `[input_schema]` (TOML table) and `input_schema_json` (JSON string, lossless fallback for schemas containing `null`) are supported.
- If a manually edited `.toml` file is invalid, the watcher logs a warning and **preserves the previous valid version** so live sessions never break.

Example `~/.anima/tools/word_count.toml`:

```toml
name = "word_count"
description = "Count words in input text"
runtime = "python3"
entrypoint = "word_count.py"

[input_schema]
type = "object"
required = ["text"]

[input_schema.properties.text]
type = "string"
```

---

## Security Model

1. **Loopback-only binding**: Binds `127.0.0.1` by default, isolating the service from LAN/external interfaces.
2. **Origin & Token Guards**: Rejects unauthorized browser origins (`403 Forbidden`) and enforces optional Bearer / `?token=` authentication (`401 Unauthorized`).
3. **Canonicalized Path Sandbox**: Resolves symlinks via `fs::canonicalize()` for reads and deepest-existing-ancestor canonicalization + `..` rejection for writes, preventing traversal and symlink escapes.
4. **Trash-first Deletion & Root Protection**: Routes `delete_file` to the OS trash by default and blocks deleting configured `allowed_roots`.
5. **Process-Group Command Isolation**: Screens dangerous command patterns and kills the entire process group on timeout.

---

## Repository Layout & Verification

```text
anima/
├── README.md                 # English documentation (default)
├── README.zh-TW.md           # Traditional Chinese documentation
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

Run the full verification suite:

```bash
# 1. Rust unit & integration tests + release build
cd anima/daemon
cargo test
cargo build --release

# 2. Extension type-check, unit tests, and production bundle
cd ../extension
pnpm type-check
pnpm test:unit
pnpm build

# 3. Cross-stack live E2E verification (WS + SSE + forge_tool + list_changed)
cd ..
node scripts/verify-e2e.mjs
```

---

## License & Acknowledgments

- The Rust daemon (`anima/daemon`) and verification scripts (`anima/scripts`) are released under the **MIT License**.
- The browser extension (`anima/extension`) is derived from [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G) (GPL-3.0-or-later) and upstream [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) (MIT), retaining their respective license notices inside `anima/extension/`.
