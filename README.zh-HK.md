<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>為網頁端 AI 賦予觸碰本機工程的雙手，以及對話中途現場鍛造工具的生命力。</h3>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" /></a>
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="License" />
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
  <a href="#tool-forge-動態工具鍛造">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#安全模型">安全模型</a> &nbsp;&bull;&nbsp;
  <a href="#驗證與測試">驗證與測試</a>
</p>

</div>

---

**Anima** 是一個本機優先、高效能的獨立 MCP（Model Context Protocol）系統，由單一靜態編譯的 Rust 守護行程（**`anima`**）與熱同步瀏覽器擴充功能（**`Anima Bridge`**）組成。它徹底取代笨重的 `Node Proxy + server-filesystem + desktop-commander` 多行程組合，將網頁端 AI（Google AI Studio、Gemini、ChatGPT、Claude 等）直接安全地接上你的本機開發環境，並允許 AI 在對話中途現場編寫、熱掛載並立即調用新工具，無需重啟行程或重新整理網頁。

## 一覽對比

| 維度 | 傳統多代理架構 | **Anima** |
| --- | --- | --- |
| **執行期體積與啟動** | Node.js 代理 + 多個獨立檔案／終端機 MCP 服務 | **約 6.8 MB 單一靜態 Rust 二進位**（`anima`），毫秒級冷啟動 |
| **熱重載體驗** | 修改設定需重啟代理、重新整理網頁、人工勾選新工具 | **零重啟閉環**：`notify` 150ms 防抖 &rarr; `notifications/tools/list_changed` &rarr; 側欄自動啟用 |
| **檔案讀寫與刪除** | 整檔覆寫消耗大量 Token；缺乏保護或僅能唯讀 | **`.tmp` + `sync_all` + `rename` 原子寫入**、Unified Diff（`dry_run`）與**預設原生資源回收桶** |
| **工具擴展能力** | 需手動撰寫、打包並掛載新的外部 MCP 伺服器 | **對話內 `forge_tool`**：AI 現場寫好 `python3`/`bash`/`sh` + `.toml`，下一輪立即可用 |
| **傳輸穩定性** | 切換分頁 SSE 易斷線；請求容易互相阻塞 | **全雙工 WebSocket（`mcp-v1`）為主** + **`202 Accepted` 非同步 SSE** 向下相容 |

---

## 系統架構

```mermaid
flowchart LR
    subgraph Browser["1. 前端控制層 — Anima Bridge（Chrome 擴充功能）"]
        DOM["網頁 AI DOM 適配層\nGemini / AI Studio / ChatGPT / Claude"]
        Store["Shadow DOM 側邊欄\n未知熱工具零閃爍自動啟用"]
        Client["原生 WS 與 SSE 用戶端\nlist_changed Auto-Sync"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. 本機迴環通訊層 — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\n協商 mcp-v1 子協定 + 20 秒 Ping 保活"]
        SSE["SSE (/sse + POST /message)\n202 Accepted 非同步並發派發"]
        Guard["安全守衛\nOrigin 白名單 + Bearer / ?token="]
    end

    subgraph Daemon["3. 本機執行層 — anima（單一 Rust 二進位）"]
        RPC["McpDispatcher\nJSON-RPC 2.0 生命週期"]
        Registry["熱重載註冊表 (RwLock)\n+ notify 監聽器 (150ms 防抖)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (危險指令正則攔截)"]
        Tools["P0 內建工具集\n原子 FS + 原生資源回收桶 + exec_command"]
        Forge["Tool Forge 動態執行期\n~/.anima/tools/*.toml + stdin/stdout"]

        RPC --> Registry
        RPC --> Tools
        RPC --> Forge
        Tools --> Sandbox
        Forge -->|原子 rename| Registry
        Registry -->|廣播 ToolsChanged| WS
        Registry -->|廣播 ToolsChanged| SSE
    end

    Client <-->|預設全雙工長連線| WS
    Client <-->|向下相容| SSE
    WS --> Guard --> RPC
    SSE --> Guard
```

### 三層架構職責

| 層級 | 組件形態 | 核心職責 |
| --- | --- | --- |
| **前端控制層** | `Anima Bridge`（`extension/`） | 網頁 DOM 自動化、`browser_*` 原生工具、Compact 精簡指令注入、監聽 `notifications/tools/list_changed` 靜默重整，並在無閃爍的前提下自動啟用新鍛造工具 |
| **本機通訊層** | `ws://127.0.0.1:3006/ws` 與 `http://127.0.0.1:3006/sse` | 雙向 JSON-RPC 2.0（`initialize`、`ping`、`tools/list`、`tools/call`）、`mcp-v1` 子協定協商、`202 Accepted` 非同步並發派發與 `GET /health` 健康檢查 |
| **本機執行層** | `anima`（`daemon/`） | 符號連結解析沙箱、危險指令黑名單、原子寫檔與 Unified Diff（`similar`）+ 原生資源回收桶（`trash`）、Unix 行程群組超時強殺，以及回退保護的動態工具熱重載引擎 |

> [!NOTE]
> **工程優先級裁決（為何聚焦精簡 P0 核心）：**
> Anima 刻意捨棄內嵌 **Rhai**（小眾 DSL 會大幅拉高大模型語法錯誤率）、**Wasmtime**（二進位膨脹 15–25 MB 且模型無法於對話中途秒級編譯 `.wasm`）以及寫死的 **sysinfo** 遙測工具（透過 `forge_tool` 5 行 Python 即可現場生成）。以標準 `python3` / `bash` / `sh` 配合 `stdin`/`stdout` 傳輸 JSON，能讓模型達成最高的一次寫對率與零編譯延遲。

---

## 內建核心工具

以下 10 個 P0 內建工具皆受 `PathSandbox` 與 `CommandGuard` 嚴格保護。

### 原子檔案與資源回收桶引擎

| 工具 | 用途 | 核心安全與體驗設計 |
| --- | --- | --- |
| `read_file` | 讀取 UTF-8 文字檔 | 支援 1-based `start_line` / `end_line` 行切片與 `max_bytes` 限制，自動拒絕二進位檔案 |
| `write_file` | 建立或覆寫檔案 | 同目錄 `.anima.tmp.<uuid>` + `sync_all()` + 原子 `rename()`，杜絕半截損毀 |
| `edit_file` | 局部精準修補 | 精確 `old_text` 替換或行號區間替換；回傳 Unified Diff；支援 `dry_run` 預覽 |
| `list_dir` | 探索目錄結構 | `max_depth`（1–6）、依 `name` \| `size` \| `modified` 排序，過濾越界符號連結 |
| `move_file` | 搬移或重新命名 | 來源與目的端雙重沙箱校驗；提供 `overwrite` 防覆寫保護 |
| `delete_file` | 安全刪除 | **預設移入原生資源回收桶**；`permanent: true` 須設定檔雙重放行；永遠拒絕刪除根目錄 |

### 無狀態指令執行器與 Tool Forge

| 工具 | 用途 | 核心安全與體驗設計 |
| --- | --- | --- |
| `exec_command` | 執行受控一次性指令 | 沙箱 `cwd`、危險指令正則攔截、Unix `setpgid` + 超時 `kill(-pid, SIGKILL)`、60/40 UTF-8 截斷 |
| `forge_tool` | 建立／更新動態工具 | 先原子寫入可執行腳本再寫 `.toml` 清單，隨即重載並推送 `notifications/tools/list_changed` |
| `unforge_tool` | 卸載動態工具 | 移除 `~/.anima/tools/` 下的清單與腳本並同步通知用戶端 |
| `list_forged_tools` | 檢視目前動態工具 | 列出執行期、Schema、進入點與可選原始碼（`include_code: true`） |

---

## 快速上手

### 1. 編譯並啟動 Rust 守護行程（`anima`）

前置需求：Rust 工具鏈（`rustc` + `cargo`）以及 `python3` / `bash` / `sh`。

```bash
cd anima/daemon
cargo build --release

# 初始化 ~/.anima/config.toml 與 ~/.anima/tools/（可指定多個允許的專案根目錄）
./target/release/anima init --root /path/to/your/workspace

# 啟動守護行程（預設監聽 127.0.0.1:3006）
./target/release/anima start

# 環境健檢與工具清單檢視
./target/release/anima doctor
./target/release/anima tools list
```

> [!TIP]
> 可透過指令旗標靈活覆蓋路徑與連接埠：
> `anima start --home /custom/home --port 3006 --root /path/a --root /path/b`（或設定 `ANIMA_HOME=/custom/home`）。

### 2. 編譯並載入瀏覽器擴充功能（`Anima Bridge`）

前置需求：Node.js `>= 22.13` 與 `pnpm`。

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. 在 Chrome 開啟 `chrome://extensions/`，打開右上角 **開發人員模式**。
2. 點擊 **載入未封裝項目**，選擇 `anima/extension/dist` 目錄。
3. 開啟 Gemini、Google AI Studio、ChatGPT 或 Claude，打開 **MCP** 側邊欄點擊 **Connect**。
   - 預設傳輸協定為 **WebSocket**（`ws://127.0.0.1:3006/ws`）。
   - 亦可隨時切換為 **SSE**（`http://127.0.0.1:3006/sse`）。

---

## Tool Forge 動態工具鍛造

當 AI 在對話途中需要新能力（如查詢 SQLite、解析 AST 或收集系統指標）時，只需呼叫 `forge_tool`：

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

1. **原子落盤**：`anima` 會先以 `.anima.tmp.<uuid>` + `rename` 寫入 `~/.anima/tools/word_count.py`（`0755`），再寫入 `~/.anima/tools/word_count.toml`。
2. **異常回退保護**：若手工編輯 `.toml` 導致語法或 Schema 錯誤，註冊表僅記錄警告並**保留前一版有效工具**，守護行程絕不崩潰。
3. **即時熱同步**：`anima` 透過 WebSocket 與 SSE 推送 `notifications/tools/list_changed`；`Anima Bridge` 靜默刷新 `tools/list` 並自動勾選 `word_count`，下一輪對話即可直接呼叫。
4. **腳本執行約定**：參數 JSON 透過 `stdin` 傳入（徹底規避引號與空白轉義問題），並注入 `ANIMA_TOOL_NAME` 與 `ANIMA_TOOLS_DIR` 環境變數；`stdout` 直接作為 MCP 回傳內容。

---

## 安全模型

> [!IMPORTANT]
> Anima 專為開發者本機安全自治而設計：

1. **僅綁定本機迴環位址**：預設監聽 `127.0.0.1`，完全隔離區域網路與外部連線。
2. **Origin 與 Token 雙重守衛**：僅放行無 `Origin` 的 CLI／原生用戶端、`chrome-extension://`、`moz-extension://`、`localhost`、`127.0.0.1` 與自訂 `allowed_origins`（否則回傳 `403 Forbidden`）；設定 `auth_token` 時強制校驗 `Authorization: Bearer <token>` 或 `?token=<token>`（`401 Unauthorized`）。
3. **符號連結規範化路徑沙箱**：讀取皆經 `fs::canonicalize()`；寫入則對最深層已存在父目錄進行規範化並拒絕未存在路徑段中的 `..`，全面防堵符號連結與目錄穿越逃逸。
4. **預設資源回收桶與根目錄保護**：`delete_file` 預設送往系統資源回收桶，且永遠禁止刪除 `allowed_roots`。
5. **行程群組隔離**：`exec_command` 與動態腳本皆運行於獨立 Unix 行程群組，超時即以 `SIGKILL` 清理整組，杜絕孤兒行程。

---

## 設定檔與專案結構

<details>
<summary><strong>展開檢視預設 <code>~/.anima/config.toml</code> 完整參考</strong></summary>

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # 非空時要求 Bearer <token> 或 ?token=<token>
allowed_origins = []         # 擴充允許的額外 Origin 白名單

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
<summary><strong>展開檢視專案目錄結構</strong></summary>

```text
anima/
├── assets/
│   └── anima-banner.jpg      # 專案主視覺橫幅
├── README.md                 # 英文預設文件
├── README.zh-HK.md           # 繁體中文文件
├── README.es.md              # 西班牙語文件
├── daemon/                   # 單一二進位 Rust MCP 守護行程 (crate: anima)
│   ├── Cargo.toml
│   ├── src/
│   │   ├── config.rs         # ~/.anima/config.toml 與路徑解析
│   │   ├── sandbox.rs        # PathSandbox 與 CommandGuard
│   │   ├── registry/         # RwLock ToolRegistry、Schema 驗證、150ms notify 監聽器
│   │   ├── tools/            # 原子 FS + 資源回收桶、exec_command、forge_tool 執行期
│   │   ├── mcp/              # JSON-RPC 2.0 分派器與 Axum WS/SSE 網關
│   │   ├── util/             # 原子寫檔與 UTF-8 頭尾截斷
│   │   ├── lib.rs
│   │   └── main.rs           # CLI: start | init | doctor | tools list
│   └── tests/
│       └── integration.rs    # 沙箱、FS、exec、forge、WS 與 SSE 即時推送整合測試
├── extension/                # Anima Bridge Chrome 擴充功能
└── scripts/
    └── verify-e2e.mjs        # 跨端全鏈路 E2E 驗證腳本 (WS + SSE SDK + forge_tool)
```

</details>

---

## 驗證與測試

```bash
# 1. Rust 單元測試、整合測試與 Release 建置
cd anima/daemon
cargo test
cargo build --release

# 2. 瀏覽器擴充功能型別檢查、單元測試與正式打包
cd ../extension
pnpm type-check
pnpm test
pnpm build

# 3. 跨端全鏈路 E2E 驗證（WS + SSE + forge_tool + list_changed 即時推送）
cd ..
node scripts/verify-e2e.mjs
```

---

## 授權與致謝

- **守護行程與驗證腳本**（`anima/daemon`、`anima/scripts`）：採用 **MIT License** 釋出。
- **Anima Bridge（`anima/extension`）**：100% 原創 MIT 授權 Chrome MV3 擴充功能；互動體驗受 [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) 與 [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G) 啟發。
