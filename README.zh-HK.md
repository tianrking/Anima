<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>為網頁端 AI 賦予本機雙手、外部 MCP 聚合生態與即時鍛造工具的生命力。</h3>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" /></a>
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="MIT License" />
</p>

<p>
  <a href="README.md">English</a> &nbsp;&bull;&nbsp;
  <strong>繁體中文</strong> &nbsp;&bull;&nbsp;
  <a href="README.es.md">Español</a>
</p>

<p>
  <a href="#系統架構">系統架構</a> &nbsp;&bull;&nbsp;
  <a href="#內建核心工具">內建工具</a> &nbsp;&bull;&nbsp;
  <a href="#快速上手">快速上手</a> &nbsp;&bull;&nbsp;
  <a href="#外部-mcp-聚合與-bm25-路由">外部 MCP 與 BM25</a> &nbsp;&bull;&nbsp;
  <a href="#tool-forge-動態工具鍛造">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#安全模型">安全模型</a> &nbsp;&bull;&nbsp;
  <a href="#驗證與測試">驗證與測試</a>
</p>

</div>

---

**Anima** 是一個 **100% 原創、全倉庫 MIT 授權**、本機優先的高效能 MCP（Model Context Protocol）平台，由單一靜態 Rust 守護行程（**`anima`**）與極簡 Shadow-DOM 瀏覽器擴充功能（**`Anima Bridge`**）組成。它徹底取代笨重的 `Node Proxy + server-filesystem + desktop-commander` 組合，將網頁端 AI（Gemini、Google AI Studio、ChatGPT、Claude）直接安全地接上你的本機工作區，支援聚合任意外部 `stdio` MCP 伺服器、透過 BM25 精準路由大量工具，並讓 AI 在對話中途現場鍛造與熱掛載新工具。

## 一覽對比矩陣

| 維度 | `MCP-SuperAssistant` | `MCP-SuperAssistant-G` | **Anima (`v0.2`)** |
| --- | --- | --- | --- |
| **本機執行架構** | Node.js 代理 + 多個獨立檔案／終端機 MCP 服務 | 依賴 Node.js 本機代理與外部 MCP 服務 | **單一靜態 Rust 二進位**（`anima`），毫秒級冷啟動、零執行期依賴 |
| **瀏覽器擴充功能** | 原版 MV3 擴充橋接 | 強化多輪對話體驗的 MV3 分支（優化 Gemini / AI Studio） | **100% 原創 Shadow-DOM React MV3 擴充功能**（`Anima Bridge`），僅 25 個 npm 依賴、0 漏洞 |
| **傳輸協定與保活** | SSE / WebSocket 本機橋接 | SSE / WS + 精簡指令壓縮 | **WS (`mcp-v1`) 主通道 + SSE 備援 + HTTP Sidecar + MV3 `chrome.alarms` 心跳保活** |
| **內建本機工具引擎** | 仰賴外部 MCP 伺服器 | 仰賴外部 MCP 伺服器 | **內建 13 個 P0 工具**：原子 FS、行切片讀取、`dry_run` Diff 修補、原生回收桶、`.gitignore` 搜碼/尋檔、`SIGKILL` 指令隔離、Tool Forge、`propose_capability` |
| **熱重載與自生成** | 需重啟代理或手動重整 | 自動勾選新發現的工具 | **`notify` 150ms 防抖 + Tool Forge（`python3`/`bash`/`sh`）+ 推送 `list_changed` 無感自動啟用** |
| **對話內授權擴展能力** | 不支援 | 不支援 | **兩階段 `propose_capability`**：AI 於對話中提議 `add_root` / `mount_upstream` / `unmount_upstream` / `forge_tool`，使用者點擊側邊欄 **Authorize & Activate** 即刻生效免重啟 |
| **外部 MCP 與意圖路由** | 依賴外部代理聚合 | 依賴外部代理聚合 | **Rust 守護行程內建 Stdio 多路複用器（`[[upstreams]]`）+ BM25 Top-K 路由器（`POST /api/route-tools`）** |
| **執行體驗與風控審計** | 單次解析與插入 | 支援大輸出轉附件與多輪單塊 | **14 站點完全解耦註冊架構（Gemini 與 AI Studio 為主戰場）**、**Shadow-DOM 輸入框內嵌 Chip**、**超長結果自動轉 `.txt` 附件上傳**、多呼叫並行合併 `<anima_result>`、提示詞回顯過濾、SPA 防重播、草稿保護、**三段式審批閘門（Manual／可取消 Countdown／Instant）+ JSONL 審計日誌** |

---

## 系統架構

```mermaid
flowchart LR
    subgraph Browser["1. 前端控制層 — Anima Bridge（100% MIT, Shadow DOM）"]
        DOM["解耦站點註冊表（14 站點）\n核心：Gemini · AI Studio (Chat + /apps)\n獨立模組：ChatGPT · Claude · DeepSeek · Grok · Kimi · Qwen 等"]
        UI["Shadow DOM 側邊欄 + 輸入框 Chip\nTools · 能力授權卡 · 超長 .txt 自動附件 · 高危審批"]
        Clients["原生 WS (mcp-v1) 與 SSE 用戶端\n自動啟用未知新工具 · MV3 Alarms 保活"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. 本機迴環通訊層 — 127.0.0.1:3006"]
        WS["WS /ws, /message\n全雙工 mcp-v1"]
        SSE["SSE /sse + POST /message\n202 Accepted 非同步派發"]
        API["HTTP Sidecar 介面\n/api/tools · /api/route-tools · /api/grants/* · /api/audit · /api/config"]
        Guard["安全守衛\nOrigin 白名單 + Bearer / ?token="]
    end

    subgraph Daemon["3. 本機執行層 — anima（單一 Rust 二進位）"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["三層註冊表 (RwLock)\nBuilt-in · Forged · Upstream + 150ms 監聽器"]
        Router["BM25 意圖路由器\nASCII + 中日韓文分詞器"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + 正則黑名單"]
        GrantsAudit["GrantManager + AuditLogger\n兩階段授權 + logs/audit.jsonl"]
        Core["13 個 P0 工具\n原子 FS · 回收桶 · search_code · exec_command · propose_capability"]
        Forge["Tool Forge 執行期\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["外部 Stdio 多路複用器\n[[upstreams]] 子行程聚合"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Core --> GrantsAudit
        Forge -->|原子 rename| Registry
        Upstreams -->|命名空間 & list_changed| Registry
        GrantsAudit -->|動態 add_root / mount / forge| Registry
        Registry --> Router
        Registry -->|廣播 ToolsChanged| WS
        Registry -->|廣播 ToolsChanged| SSE
        GrantsAudit -->|廣播 GrantEvent| WS
        GrantsAudit -->|廣播 GrantEvent| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

### Daemon ↔ Extension 對接協議規範

| 通訊層 | 方向與用途 | 實際協定與介面 |
| --- | --- | --- |
| **`WS /ws`（`mcp-v1`）與 `SSE /sse`** | 雙向 JSON-RPC 2.0 與即時推播 | 處理 `initialize`（`listChanged: true`）、`tools/list`、`tools/call`、`ping`，以及伺服端主動推播 `notifications/tools/list_changed`、`notifications/anima/grant_requested`、`notifications/anima/grant_resolved` |
| **HTTP Sidecar（`127.0.0.1:3006`）** | 快照、BM25 路由、授權與審計 | `GET /api/tools`、`POST /api/route-tools`、`GET /api/grants`、`POST /api/grants/{id}/approve`、`POST /api/grants/{id}/deny`、`GET /api/audit`、`GET /api/config` |
| **MV3 擴充內部訊息匯流排** | Background ↔ Content Script (`Sidebar`) | `ANIMA_GET_STATE`、`ANIMA_CALL_TOOL`、`ANIMA_APPROVE_GRANT`、`ANIMA_DENY_GRANT`、`ANIMA_GET_AUDIT`、`ANIMA_ROUTE_TOOLS`，搭配推播 `ANIMA_STATE_UPDATED` 與 `ANIMA_GRANT_EVENT` |

### 對話驅動兩階段能力授權流程

```mermaid
sequenceDiagram
    autonumber
    participant LLM as "網頁 AI (Gemini / ChatGPT / Claude)"
    participant Ext as "Anima Bridge (Content + Background)"
    participant User as "開發者使用者 (側邊欄授權卡)"
    participant Daemon as "Anima Rust 守護行程 (:3006)"

    LLM->>Ext: 輸出 "<anima_call name='propose_capability'>" (add_root / mount_upstream / forge_tool)
    Ext->>Daemon: JSON-RPC tools/call "propose_capability"
    Daemon->>Daemon: 校驗並建立 PendingGrant (10 分鐘 TTL)
    Daemon-->>Ext: 推播 "notifications/anima/grant_requested" (WS / SSE)
    Ext-->>User: 浮動按鈕閃爍 "Auth" 徽章並展示授權卡片
    User->>Ext: 點擊 "Authorize & Activate"
    Ext->>Daemon: "POST /api/grants/{id}/approve" (經 Origin + Bearer Token 校驗)
    Daemon->>Daemon: 寫入 config.toml / tools/*、即時擴充沙箱或掛載 Upstream、寫入 audit.jsonl
    Daemon-->>Ext: 推播 "notifications/tools/list_changed" + 回傳 GrantApprovalResult
    Ext->>Ext: 靜默自動勾選新工具並格式化 "<anima_result>"
    Ext-->>LLM: 回填解鎖後的目錄路徑與新工具 Schema
    LLM->>Ext: 下一輪對話即可直接呼叫新能力，全程免重啟
```

---

## 內建核心工具

以下 13 個 P0 內建工具皆受 `PathSandbox` 與 `CommandGuard` 嚴格保護。

### 原子檔案、程式碼檢索與資源回收桶

| 工具 | 用途 | 核心安全與體驗設計 |
| --- | --- | --- |
| `read_file` | 讀取 UTF-8 文字檔 | 支援 1-based `start_line` / `end_line` 行切片與 `max_bytes` 限制，自動拒絕二進位檔案 |
| `write_file` | 建立或覆寫檔案 | 同目錄 `.anima.tmp.<uuid>` + `sync_all()` + 原子 `rename()`，杜絕半截損毀 |
| `edit_file` | 局部精準修補 | 精確 `old_text` 替換或行號區間替換；回傳 Unified Diff；支援 `dry_run` 預覽 |
| `list_dir` | 探索目錄結構 | `max_depth`（1–6）、依 `name` \| `size` \| `modified` 排序，過濾越界符號連結 |
| `move_file` | 搬移或重新命名 | 來源與目的端雙重沙箱校驗；提供 `overwrite` 防覆寫保護 |
| `delete_file` | 安全刪除 | **預設移入原生資源回收桶**；`permanent: true` 須設定檔雙重放行；永遠拒絕刪除根目錄 |
| `search_code` | 高速 `.gitignore` 搜碼 | 基於 `ignore` + `regex`；支援字面/正則、glob 過濾、上下文行數與防符號連結逃逸 |
| `find_files` | 高速 `.gitignore` 尋檔 | 支援子字串或 `*`/`?` 萬用字元比對，受深度與筆數上限約束 |

### 無狀態指令執行器與 Tool Forge

| 工具 | 用途 | 核心安全與體驗設計 |
| --- | --- | --- |
| `exec_command` | 執行受控一次性指令 | 沙箱 `cwd`、危險指令正則攔截、Unix `setpgid` + 超時 `kill(-pid, SIGKILL)`、60/40 UTF-8 截斷 |
| `forge_tool` | 建立／更新動態工具 | 先原子寫入可執行腳本再寫 `.toml` 清單，隨即重載並推送 `notifications/tools/list_changed` |
| `unforge_tool` | 卸載動態工具 | 移除 `~/.anima/tools/` 下的清單與腳本並同步通知用戶端 |
| `list_forged_tools` | 檢視目前動態工具 | 列出執行期、Schema、進入點與可選原始碼（`include_code: true`） |
| `propose_capability` | 申請動態擴展能力 | 提議 `add_root`、`mount_upstream`、`unmount_upstream` 或 `forge_tool`，於 `Anima Bridge` 等待使用者一鍵授權後即時啟用 |

---

## 快速上手

### 方案 A — GitHub Releases 一鍵開箱安裝（免 Rust / 免 Node.js 環境）

直接從 **[GitHub Releases](https://github.com/tianrking/Anima/releases/latest)** 取得跨平台預編譯二進位與即裝即用版 Chrome 擴充壓縮包：

**1. 一鍵安裝 `anima` 守護行程（自動校驗 `SHA256SUMS.txt`）：**

macOS（Apple Silicon / Intel）與 Linux（`x86_64` / `ARM64`）：
```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

Windows（`x86_64` / `ARM64` PowerShell — 自動安裝至 `%LOCALAPPDATA%\Anima\bin` 並寫入使用者 `PATH`）：
```powershell
irm https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.ps1 | iex
```

**2. 一鍵匯入 `Anima Bridge` 瀏覽器擴充套件（Chrome / Firefox 免編譯）：**

- **Chrome / Edge / Brave / Arc**：從 **[Releases 頁面](https://github.com/tianrking/Anima/releases/latest)** 下載 **`anima-bridge-chrome.zip`** 並解壓，開啟 `chrome://extensions/`、打開 **開發人員模式**、點擊 **載入未封裝項目** 選擇解壓目錄。
- **Firefox（121+ MV3）**：從 **[Releases 頁面](https://github.com/tianrking/Anima/releases/latest)** 下載 **`anima-bridge-firefox.xpi`**，開啟 `about:debugging#/runtime/this-firefox` 點擊 **載入暫時附加元件** 選擇 `.xpi`（或於 Firefox Developer Edition / Nightly 直接匯入安裝）。

---

### 方案 B — 從原始碼編譯（適合開發與二次擴展）

```bash
# 1. 編譯守護行程
cd anima/daemon
cargo build --release --locked
# 產物路徑：./target/release/anima（Windows 為 .\target\release\anima.exe）

# 2. 編譯 Chrome 與 Firefox 擴充套件
cd ../extension
pnpm install --frozen-lockfile
pnpm build
# Chrome/Edge/Brave：anima/extension/dist
# Firefox：          anima/extension/dist-firefox
```

---

### Daemon 完整 CLI 與啟動指令手冊

| 指令與子命令 | 用途與常用參數 |
| --- | --- |
| `anima init` | 初始化 `~/.anima/config.toml` 與 `~/.anima/tools/`（`--root <目錄>` 可重複指定多個、`--home <目錄>`、`--force` 覆寫） |
| `anima start` | 於前景啟動 HTTP/WS/SSE 閘道（`--port 3006`、`--root <目錄>` 臨時指定工作區、`--home <目錄>`） |
| `anima service install` | 註冊並啟動作業系統開機自啟服務（macOS `launchd` / Linux `systemd --user` / Windows 工作排程器；支援 `--port`、`--root`、`--home`、`--dry-run`） |
| `anima service status` | 檢查背景服務設定檔路徑、監聽埠與目前運行狀態（`--home <目錄>`） |
| `anima service uninstall` | 停止並移除系統開機自啟背景服務（支援 `--dry-run`） |
| `anima doctor` | 診斷 `config.toml`、`allowed_roots`、可用腳本直譯器（`python3`/`pwsh`）、外部 MCP 連線與已載入工具 |
| `anima tools list` | 列出目前所有內建（`13` 個）、動態鍛造與外部工具（`--home <目錄>`） |
| `anima logs` | 檢視 `~/.anima/logs/audit.jsonl` 最近審計紀錄（`--limit 30`、`--home <目錄>`） |

**環境變數說明**：`ANIMA_HOME`（自訂狀態目錄，預設 `~/.anima`）、`ANIMA_INSTALL_DIR` / `ANIMA_VERSION`（安裝腳本自訂目錄與指定版本）、`RUST_LOG=debug`（輸出詳細除錯日誌）。

**高頻啟動範例（直接複製貼上使用）：**

```bash
# 1. macOS / Linux — 授權單個或多個專案目錄並前景啟動
anima init --root ~/Projects/app-a --root ~/Projects/app-b
anima start

# 2. 指定埠號 + 開啟 Debug 日誌（適合除錯與多實例）
RUST_LOG=debug anima start --port 3007 --root ~/Projects/sandbox

# 3. 預覽或安裝系統開機常駐背景服務（免開終端機視窗，重開機自動運行）
anima service install --dry-run --root ~/Projects/app-a
anima service install --root ~/Projects/app-a
anima service status
```

```powershell
# Windows (PowerShell) — 初始化工作區、前景啟動或註冊工作排程器常駐服務
anima init --root C:\Users\you\Projects\my-repo
anima start
# 或安裝為開機自動執行的背景排程任務（AnimaDaemon）：
anima service install --root C:\Users\you\Projects\my-repo
```

### 連接瀏覽器並開始對話

1. 確認守護行程已就緒（執行 `anima doctor` 或開啟 `http://127.0.0.1:3006/health`）。
2. 開啟 **Google Gemini**（`gemini.google.com`）或 **Google AI Studio**（`aistudio.google.com`，同時支援對話模式與 `/apps` Build 模式），亦支援其餘 12 個獨立解耦站點（**ChatGPT**、**Claude**、**DeepSeek**、**Grok**、**Kimi**、**Qwen**、**Perplexity**、**Mistral**、**OpenRouter**、**T3 Chat**、**GitHub Copilot**、**Z.ai**）。點擊輸入框內的 **⚡ MCP** 快捷徽章或右下角 **Anima** 懸浮鈕，點擊 **Insert Tools**（預設連線 `ws://127.0.0.1:3006/ws`）。
   - Gemini 與 AI Studio 適配層內建跨語系 Material 圖示識別、思考區塊（Thinking / Thought）過濾、`/apps` 右側 Monaco 編輯器防誤寫保護，以及首輪 URL 遷移（`/app` &rarr; `/app/<id>`、`/prompts/new_chat` &rarr; `/prompts/<id>`）對話狀態無縫延續。
   - 超長輸出（預設 `>= 12,000` 字元）會透過 `DataTransfer` / 拖放區自動轉為 `.txt` 檔案附件上傳，並只在輸入框寫入精簡的 `<anima_result_attachment>` 指標標籤。
   - **Approval mode**（Settings 內）決定偵測到的呼叫如何進入執行：**Manual**（預設，每個呼叫都要按 **Approve & Run**）、**Countdown**（倒數後自動執行，期間可取消）或 **Instant**（立即執行，沒有反悔餘地）。
   - **Countdown** 模式是一道風險階梯，而非一刀切的延遲：唯讀工具（`read_file`、`list_dir`、`search_code`、`find_files`、`list_forged_tools`）直接執行；寫入類工具等候 `countdownMs`（預設 `3000`）；高危工具等候 `highRiskCountdownMs`（預設 `10000`）。同一批次一律以最慢成員為準，並且仍然只執行一次、只產生一個 `<anima_result>`。
   - 倒數橫幅會浮在頁面上並提供 **Cancel** / **Run now**，無論抽屜是否開啟都看得見，inline chip 亦帶有即時 `⏱` 徽章。**分頁切到背景時倒數會暫停**，確保反悔視窗不會在無人注視時被耗盡；切換對話亦會直接取消。取消會回報給模型，因此模型不會默默重試。
   - 高危指令（`exec_command`、`delete_file`、`forge_tool`、`unforge_tool`）預設仍然在 **Activity** 分頁暫停等待 **Approve & Run / Deny** 人工審批——高危閘門在任何方向上都凌駕於 approval mode 之上，所以切換到 Countdown 或 Instant 都無法悄悄削弱它。
   - 動態鍛造工具支援在 **Tools** 分頁直接展開腳本原始碼並一鍵 **Unforge Tool**。

---

## 外部 MCP 聚合與 BM25 路由

### 外部 Stdio MCP 多路複用器（`[[upstreams]]`）

在 `~/.anima/config.toml` 中掛載任意第三方 `stdio` MCP（如 GitHub、Playwright、Postgres、Context7），全部匯聚到 `127.0.0.1:3006` 同一通道並自動加上 `<name>.<tool>` 命名空間前綴，且支援轉發上游 `notifications/tools/list_changed`：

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

### BM25 意圖路由（`POST /api/route-tools`）

當工具總數超過 30 個以上時，可在 **Anima Bridge → Settings** 開啟 **BM25 intent routing**（或直接呼叫 `POST /api/route-tools`）。插入工具說明前，Anima 會針對目前草稿內容（同時支援英文詞幹與中文分詞）進行毫秒級 BM25 打分排序，僅注入最相關的 Top-K 工具與核心釘選工具，大幅節省上下文 Token。

---

## Tool Forge 動態工具鍛造

AI 可於對話中途呼叫 `forge_tool` 即時生成工具，你亦可將內附的 [Starter Forge Pack](examples/tools/README.md) 直接複製到 `~/.anima/tools/` 開箱即用：

```bash
cp examples/tools/*.toml examples/tools/*.py ~/.anima/tools/
chmod +x ~/.anima/tools/*.py
```

- **Starter Forge Pack** 內含：`git_brief`、`sqlite_query`（唯讀保護）、`http_fetch_json`、`port_check`、`sys_info`。
- **執行約定**：參數 JSON 透過 `stdin` 傳入並注入 `ANIMA_TOOL_NAME` 與 `ANIMA_TOOLS_DIR` 環境變數；`stdout` 作為工具結果回傳。若手工編輯 `.toml` 失敗，註冊表僅記錄警告並**保留前一版有效工具**。

---

## 安全模型

> [!IMPORTANT]
> Anima 專為開發者工作站的安全本機自治而設計：

1. **僅綁定迴環位址**：預設監聽 `127.0.0.1`，完全隔離區網與外網。
2. **Origin 與 Token 守衛**：僅放行無 `Origin` 的 CLI 用戶端、`chrome-extension://`、`moz-extension://`、`localhost`、`127.0.0.1` 與自訂 `allowed_origins`（否則回傳 `403`）；可選設定 `auth_token` 強制 Bearer / `?token=` 驗證。
3. **符號連結規範化沙箱**：讀取皆經 `fs::canonicalize()`，寫入回溯至最深層已存在父目錄並拒絕 `..`。
4. **預設資源回收桶與根目錄保護**：`delete_file` 預設送至原生資源回收桶，並永遠禁止刪除 `allowed_roots`。
5. **跨平台行程樹隔離與 UI 風控閘門**：超時子行程跨平台清理完整行程樹（Unix `setpgid` + `kill(-pid, SIGKILL)`；Windows `taskkill /T /F`），且擴充功能預設攔截 `exec_command` / `delete_file` / `forge_tool` / `unforge_tool` 等待確認。
6. **兩階段能力授權與 JSONL 審計日誌**：對話中提出的擴展請求（`add_root`、`mount_upstream`、`unmount_upstream`、`forge_tool`）在獲得側邊欄授權前不會生效（10 分鐘逾時）；所有工具呼叫與授權異動皆寫入 `~/.anima/logs/audit.jsonl`（可經 `GET /api/audit` 或 `anima logs` 檢視）。

---

## 驗證與測試

每次提交皆於 GitHub Actions **Ubuntu · macOS · Windows** 三系統矩陣自動化驗證（涵蓋 `cargo fmt --check`、`cargo clippy -D warnings`、Rust 測試、擴充功能審計／測試／建置與全鏈路 E2E）：

```bash
# 1. Rust 格式、Clippy 嚴格檢查、單元與整合測試（14 項測試）+ Release 建置
cd anima/daemon
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --offline
cargo build --release --offline

# 2. 瀏覽器擴充功能安全審計、型別檢查、單元測試（18 項測試）與建置
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. 跨平台全鏈路 E2E 驗證（macOS / Linux / Windows）
cd ..
node scripts/verify-e2e.mjs
```

---

## 靈感與致謝

雖然 `anima` Rust 守護行程與 `Anima Bridge` 擴充功能皆為從零獨立編寫（全倉庫 MIT 授權），但 Anima 的整體架構與互動思路深深借鏡並受啟發於以下兩個優秀的開源專案：

- **[MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant)**（作者 `srbhptl39`）—— 開創了以瀏覽器擴充功能橋接本機 MCP 服務的範式，並確立了本機迴環 `SSE` / `WebSocket`（`mcp-v1`）傳輸協議與網頁 AI 串接的實作思路。
- **[MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G)**（作者 `andrewngcanton-gif`）—— 啟發了多輪網頁 AI 對話的實戰體驗設計、精簡指令（Compact）壓縮策略、新發現工具預設自動啟用邏輯，以及針對 Gemini / Google AI Studio 的穩定工作流打磨。

---

## 授權

本專案採用 **[MIT License](LICENSE)** 釋出 &copy; 2026 [tianrking](mailto:tian.r.king@gmail.com)。
