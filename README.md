<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>Breathing local hands, upstream MCP ecosystems, and self-forging tools into web-based AI.</h3>

<p>
  <img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" />
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="MIT License" />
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
  <a href="#upstream-mcp--bm25-routing">Upstreams &amp; BM25</a> &nbsp;&bull;&nbsp;
  <a href="#tool-forge">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#security-model">Security</a> &nbsp;&bull;&nbsp;
  <a href="#verification">Verification</a>
</p>

</div>

---

**Anima** is a 100% original, MIT-licensed, local-first Model Context Protocol (MCP) platform composed of a single-binary Rust daemon (**`anima`**) and a lightweight Shadow-DOM Chrome extension (**`Anima Bridge`**). It replaces the heavyweight `Node Proxy + server-filesystem + desktop-commander` stack with a unified native runtime that connects web AI interfaces (Gemini, Google AI Studio, ChatGPT, Claude) directly to your local workspace, aggregates external `stdio` MCP servers, routes massive tool catalogs via BM25, and lets the AI forge and hot-load new tools mid-conversation.

## At a Glance — Comparison Matrix

| Dimension | `MCP-SuperAssistant` | `MCP-SuperAssistant-G` | **Anima (`v0.2`)** |
| --- | --- | --- | --- |
| **Local Runtime Stack** | Node.js proxy + separate filesystem/shell MCP servers | Relies on Node.js local proxy + external MCP servers | **Single static Rust binary** (`anima`), millisecond cold start & zero runtime deps |
| **Browser Extension** | Original MV3 extension bridge | Enhanced multi-turn MV3 fork (Gemini / AI Studio ergonomics) | **100% original Shadow-DOM React MV3 extension** (`Anima Bridge`), 25 npm deps, 0 vulnerabilities |
| **Transport & Keepalive** | SSE / WebSocket local bridge | SSE / WS + manual / compacted instructions | **WS (`mcp-v1`) primary + SSE fallback + HTTP sidecar + MV3 `chrome.alarms` keepalive** |
| **Built-in Local Engine** | Delegated to external MCPs | Delegated to external MCPs | **13 P0 tools built in**: Atomic FS, line-slice `read_file`, `dry_run` `edit_file`, OS Trash, `.gitignore`-aware `search_code`/`find_files`, `SIGKILL` process-group `exec_command`, Tool Forge, `propose_capability` |
| **Hot-Reload & Self-Forging** | Restart / manual refresh | Auto-enables newly seen tools | **`notify` 150ms debounce + Tool Forge (`python3`/`bash`/`sh`) + live `list_changed` auto-enable** |
| **Chat-Driven Capability Expansion** | Not supported | Not supported | **Two-phase `propose_capability`**: AI proposes `add_root`, `mount_upstream`, `unmount_upstream`, or `forge_tool`; user clicks **Authorize & Activate** in sidebar to unlock live without restarting |
| **Upstream MCP & Intent Routing** | External proxy aggregation | External proxy aggregation | **Built-in Rust Stdio Multiplexer (`[[upstreams]]`) + BM25 Top-K Router (`POST /api/route-tools`)** |
| **Execution UX & Safety** | Per-call parsing & insert | Large attachment upload + multi-turn UX | **14 decoupled site adapters (Gemini & AI Studio primary)**, **Shadow-DOM Inline Chip**, **auto `.txt` attachment for oversized outputs**, concurrent batch calls -> single `<anima_result>`, echo scrubbing, SPA anti-replay, draft-guard auto-send, **3-mode Approval Gate (Manual / cancellable Countdown / Instant) + JSONL Audit Log** |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["1. Browser Control Layer — Anima Bridge (100% MIT, Shadow DOM)"]
        DOM["Decoupled Site Registry (14 Sites)\nPrimary: Gemini · AI Studio (Chat + /apps)\nStandard: ChatGPT · Claude · DeepSeek · Grok · Kimi · Qwen +6"]
        UI["Shadow DOM Drawer + Inline Chip\nTools · Auth Cards · Auto .txt Attach · Risk Gate"]
        Clients["Native WS (mcp-v1) & SSE Clients\nAuto-Enable Unseen Tools · MV3 Alarms Keepalive"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. Loopback Gateway — 127.0.0.1:3006"]
        WS["WS /ws, /message\nFull-Duplex mcp-v1"]
        SSE["SSE /sse + POST /message\nAsync 202 Dispatch"]
        API["HTTP Sidecar APIs\n/api/tools · /api/route-tools · /api/grants/* · /api/audit · /api/config"]
        Guard["Security Guard\nOrigin Whitelist + Bearer / ?token="]
    end

    subgraph Daemon["3. Native Execution Layer — anima (Single Rust Binary)"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["3-Tier Registry (RwLock)\nBuilt-in · Forged · Upstream + 150ms Watcher"]
        Router["BM25 Intent Router\nASCII + CJK Tokenizer"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + Regex Blacklist"]
        GrantsAudit["GrantManager + AuditLogger\nTwo-Phase Approval + logs/audit.jsonl"]
        Core["13 P0 Tools\nAtomic FS · OS Trash · search_code · exec_command · propose_capability"]
        Forge["Tool Forge Runtime\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["Upstream Stdio Multiplexer\n[[upstreams]] Child MCPs"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Core --> GrantsAudit
        Forge -->|atomic rename| Registry
        Upstreams -->|namespaced & list_changed| Registry
        GrantsAudit -->|live add_root / mount / forge| Registry
        Registry --> Router
        Registry -->|broadcast ToolsChanged| WS
        Registry -->|broadcast ToolsChanged| SSE
        GrantsAudit -->|broadcast GrantEvent| WS
        GrantsAudit -->|broadcast GrantEvent| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

### Daemon ↔ Extension Docking Protocol

| Channel | Direction & Purpose | Concrete Contract |
| --- | --- | --- |
| **`WS /ws` (`mcp-v1`) & `SSE /sse`** | Bidirectional JSON-RPC 2.0 & live push | Handles `initialize` (`listChanged: true`), `tools/list`, `tools/call`, `ping`, plus server-pushed `notifications/tools/list_changed`, `notifications/anima/grant_requested`, and `notifications/anima/grant_resolved` |
| **HTTP Sidecar (`127.0.0.1:3006`)** | Snapshot, routing, grants, & audit | `GET /api/tools`, `POST /api/route-tools`, `GET /api/grants`, `POST /api/grants/{id}/approve`, `POST /api/grants/{id}/deny`, `GET /api/audit`, `GET /api/config` |
| **Extension MV3 Runtime Bus** | Service Worker ↔ Content Script (`Sidebar`) | `ANIMA_GET_STATE`, `ANIMA_CALL_TOOL`, `ANIMA_APPROVE_GRANT`, `ANIMA_DENY_GRANT`, `ANIMA_GET_AUDIT`, `ANIMA_ROUTE_TOOLS`, plus push broadcasts `ANIMA_STATE_UPDATED` & `ANIMA_GRANT_EVENT` |

### Two-Phase Chat-Driven Capability Authorization

```mermaid
sequenceDiagram
    autonumber
    participant LLM as "Web Chat AI (Gemini / ChatGPT / Claude)"
    participant Ext as "Anima Bridge (Content + Background)"
    participant User as "Human Developer (Sidebar Card)"
    participant Daemon as "Anima Rust Daemon (:3006)"

    LLM->>Ext: Emits "<anima_call name='propose_capability'>" (add_root / mount_upstream / forge_tool)
    Ext->>Daemon: JSON-RPC tools/call "propose_capability"
    Daemon->>Daemon: Validates & stores PendingGrant (10-min TTL)
    Daemon-->>Ext: Push "notifications/anima/grant_requested" (WS / SSE)
    Ext-->>User: Shows pulsing "Auth" badge + Authorization Card
    User->>Ext: Clicks "Authorize & Activate"
    Ext->>Daemon: "POST /api/grants/{id}/approve" (Origin + Bearer Token verified)
    Daemon->>Daemon: Persists config.toml / tools/*, updates PathSandbox or Upstream, logs audit.jsonl
    Daemon-->>Ext: Push "notifications/tools/list_changed" + HTTP GrantApprovalResult
    Ext->>Ext: Silently auto-enables new/upstream tools & composes "<anima_result>"
    Ext-->>LLM: Inserts "<anima_result>" listing unlocked root / active tool schemas
    LLM->>Ext: Next turn calls new capability immediately with zero restarts
```

---

## Built-in Tools

All 13 built-in P0 tools are strictly bounded by `PathSandbox` and `CommandGuard`.

### Atomic Filesystem, Code Search & OS Trash

| Tool | Purpose | Key Safety & Ergonomic Features |
| --- | --- | --- |
| `read_file` | Read UTF-8 text files | 1-based `start_line` / `end_line` slicing, `max_bytes` bounding, binary rejection |
| `write_file` | Create or overwrite files | Sibling `.anima.tmp.<uuid>` + `sync_all()` + atomic `rename()` |
| `edit_file` | Surgical incremental edits | Exact `old_text` match or 1-based line range; returns Unified Diff; `dry_run` preview |
| `list_dir` | Explore directory trees | `max_depth` (1–6), `sort_by` (`name` \| `size` \| `modified`), symlink-escape filtering |
| `move_file` | Move or rename entries | Both `source` and `destination` sandboxed; `overwrite` guard |
| `delete_file` | Safe deletion | **OS Trash by default**; `permanent: true` requires `allow_permanent_delete = true`; root deletion blocked |
| `search_code` | Fast `.gitignore`-aware search | Powered by `ignore` + `regex`; literal/regex, glob filter, context lines, symlink-escape safe |
| `find_files` | Fast `.gitignore`-aware file finder | Substring or `*`/`?` glob matching with depth/result bounds |

### Stateless Command Runner & Tool Forge

| Tool | Purpose | Key Safety & Ergonomic Features |
| --- | --- | --- |
| `exec_command` | Run bounded commands | Sandboxed `cwd`, regex blacklist, Unix `setpgid` + `kill(-pid, SIGKILL)` on timeout, 60/40 UTF-8 truncation |
| `forge_tool` | Create / update dynamic tools | Writes executable script + `.toml` atomically, reloads registry, broadcasts `notifications/tools/list_changed` |
| `unforge_tool` | Remove forged tools | Deletes manifest + script inside `~/.anima/tools/` and pushes `list_changed` |
| `list_forged_tools` | Inspect active forged tools | Returns runtime, schema, entrypoint, and optional source (`include_code: true`) |
| `propose_capability` | Request live capability expansion | Proposes `add_root`, `mount_upstream`, `unmount_upstream`, or `forge_tool` for one-click human authorization in `Anima Bridge` |

---

## Quickstart

### Option A — One-Click Install from GitHub Releases (Zero Rust / Zero Node.js)

Download prebuilt cross-platform binaries and the ready-to-load Chrome extension directly from **[GitHub Releases](https://github.com/tianrking/Anima/releases/latest)**:

**1. Install `anima` daemon (verified via `SHA256SUMS.txt`):**

macOS (Apple Silicon / Intel) & Linux (`x86_64` / `ARM64`):
```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

Windows (`x86_64` / `ARM64` PowerShell — installs to `%LOCALAPPDATA%\Anima\bin` and updates user `PATH`):
```powershell
irm https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.ps1 | iex
```

**2. Load `Anima Bridge` Browser Extension (zero build needed):**

- **Chrome / Edge / Brave / Arc**: Download **`anima-bridge-chrome.zip`** from **[Releases](https://github.com/tianrking/Anima/releases/latest)**, unzip it, open `chrome://extensions/`, enable **Developer mode**, and click **Load unpacked**.
- **Firefox (121+ MV3)**: Download **`anima-bridge-firefox.xpi`** from **[Releases](https://github.com/tianrking/Anima/releases/latest)**, open `about:debugging#/runtime/this-firefox` &rarr; **Load Temporary Add-on** (or install directly in Firefox Developer Edition / Nightly).

---

### Option B — Build from Source (For Developers)

```bash
# 1. Build daemon
cd anima/daemon
cargo build --release --locked
# Binary path: ./target/release/anima (Windows: .\target\release\anima.exe)

# 2. Build Chrome & Firefox extensions
cd ../extension
pnpm install --frozen-lockfile
pnpm build
# Chrome/Edge/Brave: anima/extension/dist
# Firefox:           anima/extension/dist-firefox
```

---

### Complete Daemon CLI & Startup Guide

| Command / Subcommand | Purpose & Key Flags |
| --- | --- |
| `anima init` | Initialize `~/.anima/config.toml` & `~/.anima/tools/` (`--root <DIR>` repeatable, `--home <DIR>`, `--force`) |
| `anima start` | Start HTTP/WS/SSE gateway in foreground (`--port 3006`, `--root <DIR>` repeatable, `--home <DIR>`) |
| `anima service install` | Register & start OS background autostart service (`launchd` / `systemd --user` / Windows Task Scheduler; supports `--port`, `--root`, `--home`, `--dry-run`) |
| `anima service status` | Show installed service definition, listen address, and active status (`--home <DIR>`) |
| `anima service uninstall` | Stop and remove the OS background autostart service (`--dry-run`) |
| `anima doctor` | Inspect `config.toml`, `allowed_roots`, script runtimes (`python3`/`pwsh`), upstream MCPs, and loaded tools |
| `anima tools list` | List all built-in (`13`), forged, and active registry tools (`--home <DIR>`) |
| `anima logs` | View recent structured JSONL audit entries (`~/.anima/logs/audit.jsonl`; `--limit 30`, `--home <DIR>`) |

**Environment Variables**: `ANIMA_HOME` (override `~/.anima`), `ANIMA_INSTALL_DIR` / `ANIMA_VERSION` (installer overrides), `RUST_LOG=debug` (verbose logs).

**Common Launch Recipes:**

```bash
# 1. macOS / Linux — Single or multiple workspace roots + foreground start
anima init --root ~/Projects/app-a --root ~/Projects/app-b
anima start

# 2. Custom port & debug logging (override config.toml temporarily)
RUST_LOG=debug anima start --port 3007 --root ~/Projects/sandbox

# 3. Preview or install OS autostart background service (launchd / systemd --user)
anima service install --dry-run --root ~/Projects/app-a
anima service install --root ~/Projects/app-a
anima service status
```

```powershell
# Windows (PowerShell) — Initialize workspace, start in foreground, or register Task Scheduler autostart
anima init --root C:\Users\you\Projects\my-repo
anima start
# Or install background logon task ("AnimaDaemon"):
anima service install --root C:\Users\you\Projects\my-repo
```

### Connect Chrome & Start Chatting

1. Verify the daemon is running (`anima doctor` or `curl http://127.0.0.1:3006/health`).
2. Open **Google Gemini** (`gemini.google.com`) or **Google AI Studio** (`aistudio.google.com`, both Chat & `/apps` Build mode), or any of the 12 additional decoupled Web AI sites (**ChatGPT**, **Claude**, **DeepSeek**, **Grok**, **Kimi**, **Qwen**, **Perplexity**, **Mistral**, **OpenRouter**, **T3 Chat**, **GitHub Copilot**, **Z.ai**). Click either the inline composer chip (**⚡ MCP**) or the floating **Anima** pill and click **Insert Tools** (default connection: `ws://127.0.0.1:3006/ws`).
   - Gemini & AI Studio adapters use locale-agnostic Material icon detection, strip collapsible thought/reasoning blocks, protect Monaco code editors on `/apps`, and keep active turn tracking across first-turn URL transitions (`/app` &rarr; `/app/<id>`, `/prompts/new_chat` &rarr; `/prompts/<id>`).
   - When upgrading from an older build, refresh chat tabs that were already open once. Subsequent extension reloads can restore the bridge on supported chat tabs without refreshing the conversation. If a browser does not notify the extension on reload, click **Reconnect** in the Anima toolbar popup.
   - Auto-send sends results from an empty composer and leaves existing drafts for review.
   - Oversized tool outputs (`>= 12,000` chars by default) automatically attach as `.txt` files via `DataTransfer` / drop-zone injection with a concise `<anima_result_attachment>` pointer in the chat box.
   - **Approval mode** (Settings) picks how detected calls reach execution: **Manual** (default, click **Approve & Run** for every call), **Countdown** (auto-run after a cancellable delay), or **Instant** (run immediately, no undo).
   - **Countdown** mode is a graduated risk ladder, not a flat delay: read-only tools (`read_file`, `list_dir`, `search_code`, `find_files`, `list_forged_tools`) run straight away, mutating tools wait `countdownMs` (default `3000`), and high-risk tools wait `highRiskCountdownMs` (default `10000`). A batch always waits for its slowest member and still executes once into a single `<anima_result>`.
   - The countdown banner floats over the page with **Cancel** / **Run now** whether or not the drawer is open, and the inline chip carries a live `⏱` badge. It **pauses while the tab is in the background**, so the undo window is never spent where nobody can see it, and it is dropped on conversation switch. Cancelling tells the model, so it will not silently retry.
   - High-risk calls (`exec_command`, `delete_file`, `forge_tool`, `unforge_tool`) still fall back to 1-click **Approve & Run / Deny** in the **Activity** tab by default — the high-risk guard outranks the approval mode in every direction, so switching to Countdown or Instant can never silently weaken it.
   - Forged tools show their live script source code in the **Tools** tab with a 1-click **Unforge Tool** action.

---

## Upstream MCP & BM25 Routing

### External Stdio MCP Multiplexer (`[[upstreams]]`)

Aggregate any third-party `stdio` MCP server (GitHub, Playwright, Postgres, Context7, etc.) into the same `127.0.0.1:3006` gateway via `~/.anima/config.toml`. Tools are cleanly namespaced as `<name>.<tool>` and forward upstream `notifications/tools/list_changed` events automatically:

```toml
[[upstreams]]
name = "github"
command = "npx"
args = ["-y", "@modelcontextprotocol/server-github"]
enabled = true
timeout_ms = 30000

[upstreams.env]
GITHUB_PERSONAL_ACCESS_TOKEN = "ghp_..."
```

### BM25 Intent Routing (`POST /api/route-tools`)

When your daemon hosts 30+ built-in, forged, and upstream tools, enable **BM25 intent routing** in **Anima Bridge → Settings** (or call `POST /api/route-tools` directly). Before inserting tool instructions, Anima scores tool names, descriptions, and schema parameters against your current prompt (supporting both English and CJK tokenization) and injects only the Top-K most relevant tools alongside pinned core tools.

---

## Tool Forge

When the AI needs a specialized capability mid-conversation, it calls `forge_tool` (or you can drop any pair from the [Starter Forge Pack](examples/tools/README.md) into `~/.anima/tools/`):

```bash
cp examples/tools/*.toml examples/tools/*.py ~/.anima/tools/
chmod +x ~/.anima/tools/*.py
```

- **Starter Forge Pack** includes: `git_brief`, `sqlite_query` (read-only), `http_fetch_json`, `port_check`, and `sys_info`.
- **Runtime Contract**: JSON arguments are piped to `stdin` with `ANIMA_TOOL_NAME` and `ANIMA_TOOLS_DIR` set; `stdout` is returned as the MCP result. Invalid manual `.toml` edits log a warning and **preserve the previous valid tool**.

---

## Security Model

> [!IMPORTANT]
> Anima is engineered for safe local autonomy on developer workstations:

1. **Loopback-Only Binding**: Binds `127.0.0.1` by default, isolating all ports from LAN or external networks.
2. **Origin & Token Guards**: Permits only no-`Origin` CLI clients, `chrome-extension://`, `moz-extension://`, `localhost`, `127.0.0.1`, and `allowed_origins` (`403 Forbidden` otherwise). Optional `auth_token` enforces `Authorization: Bearer <token>` or `?token=<token>`.
3. **Canonicalized Path Sandbox**: Resolves symlinks via `fs::canonicalize()` on reads and deepest-existing-ancestor canonicalization + `..` rejection on writes.
4. **Trash-First Deletion & Root Protection**: `delete_file` routes to OS trash by default and refuses deleting configured `allowed_roots`.
5. **Process-Tree Isolation & UI Risk Gate**: Timed-out subprocesses terminate cleanly across platforms (Unix `setpgid` + `kill(-pid, SIGKILL)`; Windows `taskkill /T /F`), and `Anima Bridge` gates `exec_command` / `delete_file` / `forge_tool` / `unforge_tool` for interactive approval by default.
6. **Two-Phase Capability Grants & JSONL Audit Log**: Chat-proposed expansions (`add_root`, `mount_upstream`, `unmount_upstream`, `forge_tool`) stay inert with a 10-minute TTL until approved in the sidebar UI; every tool invocation and grant transition is recorded to `~/.anima/logs/audit.jsonl` (queryable via `GET /api/audit` or `anima logs`).

---

## Verification

Every commit runs on a 3-OS GitHub Actions CI matrix (**Ubuntu · macOS · Windows** covering `cargo fmt --check`, `cargo clippy -D warnings`, Rust tests, extension audit/tests/build, and full cross-stack E2E):

```bash
# 1. Rust formatting, Clippy, unit & integration tests (14 tests) + release build
cd anima/daemon
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --offline
cargo build --release --offline

# 2. Extension security audit, type-check, unit tests (18 tests), and production bundle
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. Cross-stack live E2E verification (macOS / Linux / Windows)
cd ..
node scripts/verify-e2e.mjs
```

---

## Inspiration & Acknowledgments

While both the `anima` Rust daemon and `Anima Bridge` extension are implemented 100% from scratch under the MIT License, Anima's architecture and workflow ideas were deeply inspired by two pioneering open-source projects:

- **[MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant)** (by `srbhptl39`) — Pioneered the browser-extension-to-local-MCP bridge paradigm and local loopback `SSE` / `WebSocket` (`mcp-v1`) transport conventions for connecting Web AI interfaces to local tools.
- **[MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G)** (by `andrewngcanton-gif`) — Inspired practical multi-turn Web AI ergonomics, compact tool instruction pruning, default auto-enablement of newly discovered tools, and refined Gemini / Google AI Studio workflows.

---

## License

Licensed under the **[MIT License](LICENSE)** &copy; 2026 [tianrking](mailto:tian.r.king@gmail.com).
