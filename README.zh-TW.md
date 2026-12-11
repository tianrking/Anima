# Anima

> **為網頁端 AI 賦予觸碰本機工程的雙手，以及對話中途現場鍛造工具的生命力。**

<p align="left">
  <a href="README.md">English</a> &bull;
  <strong>繁體中文</strong> &bull;
  <a href="README.es.md">Español</a>
</p>

**Anima** 是一個本機優先、高效能的獨立 MCP（Model Context Protocol）系統，由單一靜態編譯的 Rust 守護行程（**`anima`**）與熱同步瀏覽器擴充功能（**`Anima Bridge`**）組成。它徹底取代笨重的 `Node Proxy + server-filesystem + desktop-commander` 多行程組合，將網頁端 AI（Google AI Studio、Gemini、ChatGPT、Claude 等）直接安全地接上你的本機開發環境，並允許 AI 在對話中途現場編寫、熱掛載並立即調用新工具，無需重啟行程或重新整理網頁。

---

## 為什麼選擇 Anima？

網頁端大模型天然受限於瀏覽器沙箱，而傳統的本機橋接方案長期存在三個痛點：

1. **多行程臃腫、啟動與維護成本高**：同時運行 Node.js 代理與多個獨立的檔案／終端機 MCP 服務，記憶體佔用高、設定繁瑣且容易斷線。
2. **缺乏真正無感的熱更新閉環**：新增工具後往往必須重啟代理、重新整理網頁，或在擴充功能側欄手動勾選新工具，中斷多輪思考流程。
3. **檔案讀寫與刪除不夠安全省流**：傳統檔案工具常整份覆寫浪費 Token、缺乏作業系統資源回收桶保護，或在符號連結檢查上存在路徑穿越風險。

**Anima** 以精簡的三層架構一次解決上述問題。

---

## 系統架構

```mermaid
flowchart LR
    subgraph Browser["1. 前端控制層 — Anima Bridge（Chrome 擴充功能）"]
        DOM["網頁 AI DOM 適配層\n(Gemini / AI Studio / ChatGPT / Claude)"]
        Store["Zustand 工具狀態庫\n(未知熱工具零閃爍自動啟用)"]
        Client["McpClient 核心\n(監聽 notifications/tools/list_changed)"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. 本機迴環通訊層 — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\n協商 mcp-v1 子協定 + 20 秒 Ping 保活"]
        SSE["SSE (/sse + POST /message)\n202 Accepted 非同步並發派發"]
        Guard["安全守衛\nOrigin 白名單 + Bearer / ?token="]
    end

    subgraph Daemon["3. 本機執行層 — anima（單一 Rust 二進位）"]
        RPC["McpDispatcher\n(JSON-RPC 2.0 生命週期)"]
        Registry["熱重載註冊表 (RwLock)\n+ notify 監聽器 (150ms 防抖)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (危險指令正則攔截)"]
        Tools["P0 內建工具集\n原子 FS + 原生資源回收桶 + exec_command"]
        Forge["Tool Forge 動態執行期\n~/.anima/tools/*.toml + stdin/stdout 腳本"]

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

### 三層架構職責與解決的痛點

| 層級 | 組件形態 | 核心職責 | 解決的原有痛點 |
| --- | --- | --- | --- |
| **前端控制層** | `Anima Bridge`（`extension/`） | 網頁 DOM 自動化、`browser_*` 原生工具、Compact 精簡指令注入、監聽 `notifications/tools/list_changed` 靜默重整並自動勾選新工具 | 解決 SSE 切換分頁斷線、熱新增工具需人工打勾、全量工具表撐爆上下文 Token |
| **本機通訊層** | `ws://127.0.0.1:3006/ws` 與 `http://127.0.0.1:3006/sse` | 雙向 JSON-RPC 2.0（`initialize`、`ping`、`tools/list`、`tools/call`）、`mcp-v1` 子協定協商、`POST /message` 立即回傳 `202 Accepted`、`GET /health` | 解決並發呼叫互相阻塞與網頁跨站惡意呼叫本機連接埠的風險 |
| **本機執行層** | `anima` 單一 Rust 守護行程（`daemon/`） | 符號連結解析沙箱、危險指令黑名單、原子寫檔與 Unified Diff 修補、原生資源回收桶、Unix 行程群組超時強殺、`forge_tool` 熱鍛造與 150ms 防抖熱重載 | 毫秒級冷啟動（約 6.8 MB 靜態二進位）、零重啟擴展 AI 工具能力、異常清單自動回退保留舊版 |

### 工程優先級裁決（為何聚焦 P0 核心）

- **納入 P0 底座**：單機雙協定兼容網關（WebSocket 為主 + SSE 相容）、`RwLock` 熱重載註冊表與 150ms 防抖檔案監聽器、原子檔案與 `similar` Unified Diff + 原生資源回收桶（`trash`）、無狀態 `tokio::process::Command`（Unix `setpgid` + `SIGKILL` 整組回收）、基於 `python3` / `bash` / `sh` 與 `stdin`/`stdout` 的 `forge_tool`、`~/.anima/` 本地設定目錄、擴充功能熱同步自動勾選補丁。
- **刻意捨棄的重型依賴**：不內嵌 Rhai（小眾 DSL 會導致模型高頻寫錯）、不內嵌 Wasmtime（二進位暴增 15–25 MB 且模型無法對話中途秒級編譯 `.wasm`）、不寫死硬體遙測工具（透過 `forge_tool` 幾行 Python 即可現場掛載）。

---

## 內建核心工具（10 個 P0 工具）

### 原子檔案與資源回收桶引擎
- **`read_file`**：受 `allowed_roots` 約束讀取 UTF-8 文字檔，支援 1-based `start_line` / `end_line` 行切片與 `max_bytes` 限制，自動偵測並拒絕二進位檔案。
- **`write_file`**：透過同目錄 `.anima.tmp.<uuid>` 暫存檔 + `sync_all()` + `rename()` 原子寫入，徹底杜絕寫入半截毀損。
- **`edit_file`**：支援精確片段 `old_text` 替換（多重匹配預設報錯，除非 `replace_all=true`）或行號區間替換（`start_line..=end_line`），回傳 Unified Diff，支援 `dry_run: true` 預覽。
- **`list_dir`**：受深度限制（`max_depth` 1–6，最多 1000 筆）的目錄列舉，支援依 `name` / `size` / `modified` 排序並過濾越界符號連結。
- **`move_file`**：沙箱校驗後的檔案與目錄搬移／重新命名（支援 `overwrite` 保護）。
- **`delete_file`**：預設透過作業系統原生資源回收桶安全刪除；僅當**同時**傳入 `permanent: true` 且 `config.toml` 開啟 `allow_permanent_delete = true` 時才物理刪除；永遠拒絕刪除 `allowed_roots` 根目錄本身。

### 無狀態指令執行器
- **`exec_command`**：在受沙箱約束的 `cwd` 下執行一次性指令（支援 `args` 繞過 shell、傳入 `env` 與 `timeout_ms`）。
  - 執行前經 `security.blocked_command_patterns` 正則檢查。
  - Unix 環境下為子行程建立獨立行程群組（`setpgid(0, 0)`），超時時對整組發送 `SIGKILL` 防止孤兒行程殘留。
  - 分別捕獲 `stdout`、`stderr` 與 `exit_code`，超長輸出採用 UTF-8 安全的 60% 頭部 / 40% 尾部截斷。

### 工具自生成與熱重載（Tool Forge）
- **`forge_tool`**：於運行期間建立或更新動態工具（`name`、`description`、`input_schema`、`runtime`: `python3` / `bash` / `sh`、`code`、可選 `timeout_ms`）。先原子寫入可執行腳本再寫入 `.toml` 清單至 `~/.anima/tools/`，隨即觸發重載並向所有在線用戶端推送 `notifications/tools/list_changed`。
- **`unforge_tool`**：移除指定動態工具的 `.toml` 清單與腳本並同步通知用戶端。
- **`list_forged_tools`**：列出目前所有已掛載的動態工具（可選 `include_code: true` 查看原始碼）。

---

## 快速上手

### 1. 編譯並啟動 Rust 守護行程（`anima`）

前置需求：Rust 工具鏈（`rustc` + `cargo`），以及用於動態工具的 `python3` / `bash` / `sh`。

```bash
cd anima/daemon
cargo build --release

# 初始化 ~/.anima/config.toml 與 ~/.anima/tools/（可指定多個允許的專案根目錄）
./target/release/anima init --root /path/to/your/workspace

# 啟動守護行程（預設監聽 127.0.0.1:3006）
./target/release/anima start

# 環境健檢與工具清單查看
./target/release/anima doctor
./target/release/anima tools list
```

常用參數：
- `anima start --home /custom/home --port 3006 --root /path/a --root /path/b`
- 或設定環境變數 `ANIMA_HOME=/custom/home`。

### 2. 編譯並載入瀏覽器擴充功能（`Anima Bridge`）

前置需求：Node.js `>= 22.13`、`pnpm`。

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. 在 Chrome 開啟 `chrome://extensions/`，打開右上角 **開發人員模式**。
2. 點擊 **載入未封裝項目**，選擇 `anima/extension/dist` 目錄。
3. 開啟 Gemini、Google AI Studio、ChatGPT 或 Claude，打開側邊欄點擊 **Connect**。
   - 預設連線協定為 **WebSocket**（`ws://127.0.0.1:3006/ws`）。
   - 亦可隨時切換為 **SSE**（`http://127.0.0.1:3006/sse`）。

---

## 設定檔與動態工具規範

### `~/.anima/config.toml`

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # 非空時要求 Authorization: Bearer <token> 或 ?token=<token>
allowed_origins = []         # 預設僅放行無 Origin、chrome-extension://、moz-extension://、localhost 與 127.0.0.1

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

### `~/.anima/tools/<name>.toml` 與腳本呼叫約定

- 當動態工具被 `tools/call` 觸發時，`anima` 會在主工作目錄下啟動 `<runtime> <script_path>`，並注入 `ANIMA_TOOL_NAME` 與 `ANIMA_TOOLS_DIR` 環境變數。
- 模型傳入的 JSON 參數會透過 **`stdin`** 餵給腳本（徹底避開命令列引號與空白字元轉義問題），腳本只需將結果輸出至 **`stdout`**。
- 清單同時支援 `[input_schema]`（TOML 表格）與 `input_schema_json`（JSON 字串，完整相容含 `null` 的 Schema）。
- 若手動編輯 `.toml` 導致語法或 Schema 驗證失敗，註冊表僅記錄警告並**保留前一版有效工具**，絕不影響線上會話或造成崩潰。

範例 `~/.anima/tools/word_count.toml`：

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

## 安全模型

1. **僅綁定本機迴環位址**：預設只監聽 `127.0.0.1`，不對區域網路或外網暴露連接埠。
2. **Origin 與 Token 雙重守衛**：拒絕未經授權的網頁 Origin（`403 Forbidden`），並支援選用的 Bearer / `?token=` 權杖驗證（`401 Unauthorized`）。
3. **符號連結規範化路徑沙箱**：對所有讀寫路徑執行 `fs::canonicalize()`（不存在目標則回溯至最深層已存在目錄並拒絕 `..`），全面阻斷目錄穿越與符號連結逃逸。
4. **預設資源回收桶與根目錄保護**：`delete_file` 預設進入資源回收桶，且永遠禁止刪除 `allowed_roots` 本身。
5. **行程群組超時隔離**：危險指令經正則預先攔截，任何超時指令或動態腳本均以行程群組 `SIGKILL` 徹底清理。

---

## 驗證與測試指令

```bash
# 1. Rust 單元測試、整合測試與 Release 建置
cd anima/daemon
cargo test
cargo build --release

# 2. 瀏覽器擴充功能型別檢查、單元測試與建置
cd ../extension
pnpm type-check
pnpm test:unit
pnpm build

# 3. 跨端全鏈路 E2E 驗證（WS + SSE + forge_tool + list_changed 實時推送）
cd ..
node scripts/verify-e2e.mjs
```

---

## 授權與致謝

- Rust 守護行程（`anima/daemon`）與驗證腳本（`anima/scripts`）採用 **MIT License** 釋出。
- 瀏覽器擴充功能（`anima/extension`）衍生自 [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G)（GPL-3.0-or-later）與上游 [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant)（MIT），並完整保留其授權宣告於 `anima/extension/` 內。
