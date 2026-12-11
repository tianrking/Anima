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

## 一覽對比

| 維度 | 傳統多代理架構 | **Anima v0.2** |
| --- | --- | --- |
| **執行期體積** | Node.js 代理 + 多個獨立檔案／終端機 MCP 服務 | **單一靜態 Rust 二進位**（`anima`），毫秒級冷啟動且零執行期依賴 |
| **瀏覽器擴充功能** | 龐大的第三方魔改包，含多餘遙測與相依漏洞 | **100% 原創 Shadow-DOM React MV3 擴充功能**（`Anima Bridge`），零依賴漏洞 |
| **熱重載體驗** | 重啟代理、重整網頁、人工勾選新工具 | **`notify` 150ms 防抖** &rarr; WS/SSE 推送 `list_changed` &rarr; **零閃爍自動啟用 + 提示** |
| **外部 MCP 與搜碼** | 需另搭 Proxy 與預裝系統 `rg` | 內建 **`.gitignore` 感知搜碼 (`search_code` / `find_files`)**、**Stdio 多路複用器**與 **BM25 路由** |
| **安全與風控** | 整檔覆寫浪費 Token、缺乏執行審批 | **原子 FS + Unified Diff + 原生資源回收桶**、**行程群組 `SIGKILL`** 與 **UI 高危審批閘門** |

---

## 系統架構

```mermaid
flowchart LR
    subgraph Browser["1. 前端控制層 — Anima Bridge（100% MIT, Shadow DOM）"]
        DOM["多站點適配層\nGemini · AI Studio · ChatGPT · Claude"]
        UI["Shadow DOM 側邊欄\nForged / Upstream / Built-in · 原始碼預覽 · 高危審批"]
        Clients["原生 WS (mcp-v1) 與 SSE 用戶端\n收到 list_changed 自動啟用未知新工具"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. 本機迴環通訊層 — 127.0.0.1:3006"]
        WS["WS /ws, /message\n全雙工 mcp-v1"]
        SSE["SSE /sse + POST /message\n202 Accepted 非同步派發"]
        API["HTTP 介面\nGET /api/tools · POST /api/route-tools · GET /health"]
        Guard["安全守衛\nOrigin 白名單 + Bearer / ?token="]
    end

    subgraph Daemon["3. 本機執行層 — anima（單一 Rust 二進位）"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["三層註冊表 (RwLock)\nBuilt-in · Forged · Upstream + 150ms 監聽器"]
        Router["BM25 意圖路由器\nASCII + 中日韓文分詞器"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + 正則黑名單"]
        Core["12 個 P0 工具\n原子 FS · 資源回收桶 · search_code · exec_command"]
        Forge["Tool Forge 執行期\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["外部 Stdio 多路複用器\n[[upstreams]] 子行程聚合"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Forge -->|原子 rename| Registry
        Upstreams -->|命名空間 & list_changed| Registry
        Registry --> Router
        Registry -->|廣播 ToolsChanged| WS
        Registry -->|廣播 ToolsChanged| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

---

## 內建核心工具

以下 12 個 P0 內建工具皆受 `PathSandbox` 與 `CommandGuard` 嚴格保護。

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

---

## 快速上手

### 1. 安裝或編譯 Rust 守護行程（`anima`）

**一鍵安裝腳本（macOS / Linux）：**

```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

**或從原始碼建置：**

```bash
cd anima/daemon
cargo build --release

# 初始化 ~/.anima/config.toml 與 ~/.anima/tools/
./target/release/anima init --root /path/to/your/workspace

# 可選：安裝系統開機常駐背景服務（macOS launchd / Linux systemd --user）
./target/release/anima service install --root /path/to/your/workspace

# 或於前景直接啟動（預設監聽 127.0.0.1:3006）
./target/release/anima start

# 健檢與服務狀態查看
./target/release/anima doctor
./target/release/anima service status
```

### 2. 編譯並載入瀏覽器擴充功能（`Anima Bridge`）

```bash
cd anima/extension
pnpm install
pnpm build
```

1. 在 Chrome 開啟 `chrome://extensions/` 並打開 **開發人員模式**。
2. 點擊 **載入未封裝項目**，選擇 `anima/extension/dist`。
3. 開啟 **Gemini**、**Google AI Studio**、**ChatGPT** 或 **Claude**，點擊右下角 **Anima** 懸浮鈕並點擊 **Insert Tools**（預設連線 `ws://127.0.0.1:3006/ws`）。
   - 高危指令（`exec_command`、`delete_file`）預設在 **Activity** 分頁暫停等待 **Approve & Run / Deny** 人工審批。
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
5. **行程群組隔離與 UI 風控閘門**：子行程運行於獨立 Unix 行程群組（超時以 `SIGKILL` 整組清理），且擴充功能預設攔截 `exec_command` / `delete_file` 等待確認。

---

## 驗證與測試

```bash
# 1. Rust 單元測試、整合測試與 Release 建置
cd anima/daemon
cargo test
cargo build --release

# 2. 瀏覽器擴充功能安全審計、型別檢查、單元測試與建置
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. 跨端全鏈路 E2E 驗證（WS + SSE + 外部 MCP + BM25 + Tool Forge + Starter Pack）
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
