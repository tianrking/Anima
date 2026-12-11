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

## At a Glance

| Dimension | Legacy Multi-Proxy Stack | **Anima v0.2** |
| --- | --- | --- |
| **Runtime Footprint** | Node.js proxy + separate filesystem/shell servers | **Single static Rust binary** (`anima`) with millisecond cold start & zero runtime deps |
| **Browser Extension** | Heavy forked MV3 bundle with legacy bloat | **100% original Shadow-DOM React MV3 extension** (`Anima Bridge`), zero vulnerabilities |
| **Hot-Reload UX** | Restart proxy, refresh tab, manually tick tools | **`notify` 150ms debounce** &rarr; WS/SSE `list_changed` &rarr; **zero-flicker auto-enable + toast** |
| **External MCP & Search** | Requires separate proxy & system `rg` | Built-in **`.gitignore`-aware `search_code` / `find_files`**, **Stdio Multiplexer**, & **BM25 Router** |
| **Safety & Risk Gate** | Full-file overwrites & unguarded execution | **Atomic FS + Unified Diff + OS Trash**, **Process-Group `SIGKILL`**, & **UI Risk Approval Gate** |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["1. Browser Control Layer — Anima Bridge (100% MIT, Shadow DOM)"]
        DOM["Site Adapters\nGemini · AI Studio · ChatGPT · Claude"]
        UI["Shadow DOM Sidebar\nForged / Upstream / Built-in · Source Preview · Risk Gate"]
        Clients["Native WS (mcp-v1) & SSE Clients\nAuto-Enable Unseen Tools on list_changed"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. Loopback Gateway — 127.0.0.1:3006"]
        WS["WS /ws, /message\nFull-Duplex mcp-v1"]
        SSE["SSE /sse + POST /message\nAsync 202 Dispatch"]
        API["HTTP APIs\nGET /api/tools · POST /api/route-tools · GET /health"]
        Guard["Security Guard\nOrigin Whitelist + Bearer / ?token="]
    end

    subgraph Daemon["3. Native Execution Layer — anima (Single Rust Binary)"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["3-Tier Registry (RwLock)\nBuilt-in · Forged · Upstream + 150ms Watcher"]
        Router["BM25 Intent Router\nASCII + CJK Tokenizer"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + Regex Blacklist"]
        Core["12 P0 Tools\nAtomic FS · OS Trash · search_code · exec_command"]
        Forge["Tool Forge Runtime\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["Upstream Stdio Multiplexer\n[[upstreams]] Child MCPs"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Forge -->|atomic rename| Registry
        Upstreams -->|namespaced & list_changed| Registry
        Registry --> Router
        Registry -->|broadcast ToolsChanged| WS
        Registry -->|broadcast ToolsChanged| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

---

## Built-in Tools

All 12 built-in P0 tools are strictly bounded by `PathSandbox` and `CommandGuard`.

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

---

## Quickstart

### 1. Install / Build the Rust Daemon (`anima`)

**One-line installer (macOS / Linux):**

```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

**Or build from source:**

```bash
cd anima/daemon
cargo build --release

# Initialize ~/.anima/config.toml and ~/.anima/tools/
./target/release/anima init --root /path/to/your/workspace

# Optional: Install background autostart service (launchd on macOS / systemd --user on Linux)
./target/release/anima service install --root /path/to/your/workspace

# Or run directly in foreground (default: 127.0.0.1:3006)
./target/release/anima start

# Diagnostics & status
./target/release/anima doctor
./target/release/anima service status
```

### 2. Build & Load `Anima Bridge` (Chrome Extension)

```bash
cd anima/extension
pnpm install
pnpm build
```

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and select `anima/extension/dist`.
3. Open **Gemini**, **Google AI Studio**, **ChatGPT**, or **Claude**, click the floating **Anima** pill, and click **Insert Tools** (default connection: `ws://127.0.0.1:3006/ws`).
   - High-risk calls (`exec_command`, `delete_file`) pause for 1-click **Approve & Run / Deny** in the **Activity** tab by default.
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
5. **Process-Group Isolation & UI Risk Gate**: Subprocesses run in isolated Unix process groups (`SIGKILL` on timeout), and `Anima Bridge` gates `exec_command` / `delete_file` for interactive approval by default.

---

## Verification

```bash
# 1. Rust unit & integration tests + release build
cd anima/daemon
cargo test
cargo build --release

# 2. Extension security audit, type-check, unit tests, and production bundle
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. Cross-stack live E2E verification (WS + SSE + Upstream + BM25 + Tool Forge + Starter Pack)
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
