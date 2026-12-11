<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>Dando manos locales, ecosistemas MCP externos y herramientas vivas auto-forjadas a la IA en la web.</h3>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" /></a>
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="MIT License" />
</p>

<p>
  <a href="README.md">English</a> &nbsp;&bull;&nbsp;
  <a href="README.zh-HK.md">繁體中文</a> &nbsp;&bull;&nbsp;
  <strong>Español</strong>
</p>

<p>
  <a href="#arquitectura-del-sistema">Arquitectura</a> &nbsp;&bull;&nbsp;
  <a href="#herramientas-integradas">Herramientas</a> &nbsp;&bull;&nbsp;
  <a href="#inicio-rápido">Inicio Rápido</a> &nbsp;&bull;&nbsp;
  <a href="#mcp-externos-y-enrutamiento-bm25">Upstreams &amp; BM25</a> &nbsp;&bull;&nbsp;
  <a href="#tool-forge">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#modelo-de-seguridad">Seguridad</a> &nbsp;&bull;&nbsp;
  <a href="#verificación">Verificación</a>
</p>

</div>

---

**Anima** es una plataforma MCP (Model Context Protocol) **100% original, bajo licencia MIT** y local-first, compuesta por un demonio Rust en un único binario (**`anima`**) y una extensión de Chrome ligera con Shadow DOM (**`Anima Bridge`**). Reemplaza la pesada pila `Node Proxy + server-filesystem + desktop-commander` por un entorno nativo unificado que conecta las interfaces web de IA (Gemini, Google AI Studio, ChatGPT, Claude) con tu espacio de trabajo local, multiplexa servidores MCP `stdio` externos, enruta catálogos grandes mediante BM25 y permite que la IA cree y cargue herramientas en caliente en mitad de la conversación.

## Comparativa Rápida — Matriz de Capacidades

| Dimensión | `MCP-SuperAssistant` | `MCP-SuperAssistant-G` | **Anima (`v0.2`)** |
| --- | --- | --- | --- |
| **Entorno de Ejecución Local** | Proxy Node.js + servidores MCP separados | Depende de proxy Node.js + servidores MCP externos | **Binario Rust estático único** (`anima`), arranque en milisegundos y cero dependencias |
| **Extensión Chrome** | Puente MV3 original | Fork MV3 mejorado para Gemini / AI Studio | **Extensión MV3 React + Shadow DOM 100% original** (`Anima Bridge`), 25 paquetes npm, 0 vulnerabilidades |
| **Transporte y Persistencia** | Puente local SSE / WebSocket | SSE / WS + instrucciones compactadas | **WS (`mcp-v1`) primario + SSE respaldo + HTTP sidecar + `chrome.alarms` keepalive** |
| **Motor de Herramientas Local** | Delegado a MCP externos | Delegado a MCP externos | **13 herramientas P0 integradas**: FS atómico, lectura por líneas, `edit_file` con `dry_run`, papelera OS, búsqueda `.gitignore`, `exec_command` (`SIGKILL` por grupo), Tool Forge y `propose_capability` |
| **Recarga y Autoforja** | Reinicio / recarga manual | Auto-activación de herramientas nuevas | **Watcher `notify` 150ms + Tool Forge (`python3`/`bash`/`sh`) + auto-activación instantánea vía `list_changed`** |
| **Expansión Autorizada en Chat** | No soportado | No soportado | **Flujo bifásico `propose_capability`**: la IA propone `add_root`, `mount_upstream`, `unmount_upstream` o `forge_tool` y el usuario pulsa **Authorize & Activate** sin reiniciar |
| **MCP Externos y Enrutamiento** | Agregación en proxy externo | Agregación en proxy externo | **Multiplexor Stdio en Rust (`[[upstreams]]`) + Enrutador BM25 Top-K (`POST /api/route-tools`)** |
| **Ergonomía Web y Auditoría** | Parseo e inserción individual | Subida de adjuntos y multiturno | **Registro desacoplado de 14 sitios (Gemini y AI Studio prioritarios)**, **Chip Shadow-DOM en barra de entrada**, **adjunto `.txt` automático en salidas largas**, lotes concurrentes en `<anima_result>`, anti-replay SPA, **puerta de aprobación de 3 modos (Manual / Countdown cancelable / Instant) y JSONL** |

---

## Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Browser["1. Capa de Control — Anima Bridge (100% MIT, Shadow DOM)"]
        DOM["Registro Desacoplado (14 Sitios)\nPrincipal: Gemini · AI Studio (Chat + /apps)\nMódulos: ChatGPT · Claude · DeepSeek · Grok · Kimi · Qwen +6"]
        UI["Sidebar Shadow DOM + Chip Integrado\nTools · Tarjetas Auth · Adjunto .txt · Guardia Riesgo"]
        Clients["Clientes Nativos WS (mcp-v1) y SSE\nAuto-activación ante list_changed · MV3 Alarms"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. Pasarela Loopback — 127.0.0.1:3006"]
        WS["WS /ws, /message\nFull-Duplex mcp-v1"]
        SSE["SSE /sse + POST /message\nDespacho Asíncrono 202"]
        API["APIs HTTP Sidecar\n/api/tools · /api/route-tools · /api/grants/* · /api/audit · /api/config"]
        Guard["Guardia de Seguridad\nLista blanca Origin + Bearer / ?token="]
    end

    subgraph Daemon["3. Capa Nativa — anima (Binario Rust Único)"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["Registro 3 Niveles (RwLock)\nBuilt-in · Forged · Upstream + Watcher 150ms"]
        Router["Enrutador BM25\nTokenizador ASCII + CJK"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + Lista Negra Regex"]
        GrantsAudit["GrantManager + AuditLogger\nAutorización Bifásica + logs/audit.jsonl"]
        Core["13 Herramientas P0\nFS Atómico · Papelera · search_code · exec_command · propose_capability"]
        Forge["Entorno Tool Forge\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["Multiplexor Stdio\n[[upstreams]] Subprocesos MCP"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Core --> GrantsAudit
        Forge -->|rename atómico| Registry
        Upstreams -->|namespace & list_changed| Registry
        GrantsAudit -->|add_root / mount / forge en vivo| Registry
        Registry --> Router
        Registry -->|difusión ToolsChanged| WS
        Registry -->|difusión ToolsChanged| SSE
        GrantsAudit -->|difusión GrantEvent| WS
        GrantsAudit -->|difusión GrantEvent| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

### Protocolo de Acoplamiento Daemon ↔ Extensión

| Canal | Dirección y Propósito | Contrato Real |
| --- | --- | --- |
| **`WS /ws` (`mcp-v1`) y `SSE /sse`** | JSON-RPC 2.0 bidireccional y push en vivo | Gestiona `initialize` (`listChanged: true`), `tools/list`, `tools/call`, `ping`, además de notificaciones `notifications/tools/list_changed`, `notifications/anima/grant_requested` y `notifications/anima/grant_resolved` |
| **HTTP Sidecar (`127.0.0.1:3006`)** | Estado, enrutamiento, permisos y auditoría | `GET /api/tools`, `POST /api/route-tools`, `GET /api/grants`, `POST /api/grants/{id}/approve`, `POST /api/grants/{id}/deny`, `GET /api/audit`, `GET /api/config` |
| **Bus Interno MV3** | Service Worker ↔ Content Script (`Sidebar`) | `ANIMA_GET_STATE`, `ANIMA_CALL_TOOL`, `ANIMA_APPROVE_GRANT`, `ANIMA_DENY_GRANT`, `ANIMA_GET_AUDIT`, `ANIMA_ROUTE_TOOLS` y difusiones `ANIMA_STATE_UPDATED` / `ANIMA_GRANT_EVENT` |

### Autorización Bifásica de Capacidades desde el Chat

```mermaid
sequenceDiagram
    autonumber
    participant LLM as "IA en Web Chat (Gemini / ChatGPT / Claude)"
    participant Ext as "Anima Bridge (Content + Background)"
    participant User as "Usuario Humano (Tarjeta en Sidebar)"
    participant Daemon as "Demonio Rust Anima (:3006)"

    LLM->>Ext: Emite "<anima_call name='propose_capability'>" (add_root / mount_upstream / forge_tool)
    Ext->>Daemon: JSON-RPC tools/call "propose_capability"
    Daemon->>Daemon: Valida y registra PendingGrant (TTL 10 min)
    Daemon-->>Ext: Push "notifications/anima/grant_requested" (WS / SSE)
    Ext-->>User: Muestra insignia pulsante "Auth" + Tarjeta de Autorización
    User->>Ext: Pulsa "Authorize & Activate"
    Ext->>Daemon: "POST /api/grants/{id}/approve" (Origin + Bearer Token validados)
    Daemon->>Daemon: Persiste config.toml / tools/*, amplía sandbox/upstreams, escribe audit.jsonl
    Daemon-->>Ext: Push "notifications/tools/list_changed" + GrantApprovalResult
    Ext->>Ext: Activa nuevas herramientas en silencio y compone "<anima_result>"
    Ext-->>LLM: Inserta "<anima_result>" con rutas desbloqueadas y nuevos esquemas
    LLM->>Ext: En el siguiente turno invoca la nueva capacidad sin reinicios
```

---

## Herramientas Integradas

Las 13 herramientas P0 integradas están estrictamente protegidas por `PathSandbox` y `CommandGuard`.

### Archivos Atómicos, Búsqueda de Código y Papelera

| Herramienta | Propósito | Características de Seguridad y Ergonomía |
| --- | --- | --- |
| `read_file` | Leer texto UTF-8 | Rangos `start_line` / `end_line` (1-based), límite `max_bytes`, rechazo de binarios |
| `write_file` | Crear o sobrescribir | Archivo temporal `.anima.tmp.<uuid>` + `sync_all()` + `rename()` atómico |
| `edit_file` | Parches incrementales | Coincidencia exacta `old_text` o rango de líneas; devuelve Unified Diff; soporta `dry_run` |
| `list_dir` | Listar directorios | `max_depth` (1–6), orden por `name` \| `size` \| `modified`, filtro de enlaces simbólicos |
| `move_file` | Mover o renombrar | Validación sandbox en origen y destino; guarda `overwrite` |
| `delete_file` | Borrado seguro | **Papelera OS por defecto**; `permanent: true` exige `allow_permanent_delete = true`; protege raíces |
| `search_code` | Búsqueda `.gitignore` | Motor `ignore` + `regex`; literal/regex, filtro glob, líneas de contexto, seguro ante symlinks |
| `find_files` | Localizador de archivos | Coincidencia por subcadena o glob `*`/`?` respetando `.gitignore` y límites |

### Ejecutor de Comandos y Tool Forge

| Herramienta | Propósito | Características de Seguridad y Ergonomía |
| --- | --- | --- |
| `exec_command` | Ejecutar comandos | `cwd` en sandbox, filtro regex, Unix `setpgid` + `kill(-pid, SIGKILL)` por timeout, truncado 60/40 UTF-8 |
| `forge_tool` | Crear / actualizar herramientas | Escribe script ejecutable + `.toml` atómicamente, recarga y difunde `notifications/tools/list_changed` |
| `unforge_tool` | Eliminar herramientas | Borra manifiesto y script de `~/.anima/tools/` y notifica `list_changed` |
| `list_forged_tools` | Listar herramientas dinámicas | Devuelve entorno, esquema, punto de entrada y código opcional (`include_code: true`) |
| `propose_capability` | Solicitar expansión en vivo | Propone `add_root`, `mount_upstream`, `unmount_upstream` o `forge_tool` para autorización humana en `Anima Bridge` sin reiniciar |

---

## Inicio Rápido

### Opción A — Instalación en 1 Clic desde GitHub Releases (Sin Rust / Sin Node.js)

Descarga ejecutables listos para tu sistema operativo y el ZIP directo de la extensión Chrome desde **[GitHub Releases](https://github.com/tianrking/Anima/releases/latest)**:

**1. Instalar el demonio `anima` (verificado con `SHA256SUMS.txt`):**

macOS (Apple Silicon / Intel) y Linux (`x86_64` / `ARM64`):
```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

Windows (`x86_64` / `ARM64` PowerShell — instala en `%LOCALAPPDATA%\Anima\bin` y lo agrega al `PATH` del usuario):
```powershell
irm https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.ps1 | iex
```

**2. Cargar la extensión `Anima Bridge` (Chrome / Firefox sin compilar):**

- **Chrome / Edge / Brave / Arc**: Descarga **`anima-bridge-chrome.zip`** desde **[Releases](https://github.com/tianrking/Anima/releases/latest)**, descomprímelo, abre `chrome://extensions/`, activa **Modo de desarrollador** y haz clic en **Cargar descomprimida**.
- **Firefox (121+ MV3)**: Descarga **`anima-bridge-firefox.xpi`** desde **[Releases](https://github.com/tianrking/Anima/releases/latest)**, abre `about:debugging#/runtime/this-firefox` &rarr; **Cargar complemento temporal** y selecciona `.xpi` (o instálalo directamente en Firefox Developer Edition / Nightly).

---

### Opción B — Compilar desde el Código Fuente

```bash
# 1. Compilar demonio
cd anima/daemon
cargo build --release --locked
# Binario: ./target/release/anima (Windows: .\target\release\anima.exe)

# 2. Compilar extensiones Chrome y Firefox
cd ../extension
pnpm install --frozen-lockfile
pnpm build
# Chrome/Edge/Brave: anima/extension/dist
# Firefox:           anima/extension/dist-firefox
```

---

### Guía Completa de Comandos CLI y Arranque del Demonio

| Comando / Subcomando | Propósito y Flags Principales |
| --- | --- |
| `anima init` | Inicializa `~/.anima/config.toml` y `~/.anima/tools/` (`--root <DIR>` repetible, `--home <DIR>`, `--force`) |
| `anima start` | Arranca la pasarela HTTP/WS/SSE en primer plano (`--port 3006`, `--root <DIR>` repetible, `--home <DIR>`) |
| `anima service install` | Registra y arranca el servicio automático del sistema (`launchd` / `systemd --user` / Programador de Tareas Windows; acepta `--port`, `--root`, `--home`, `--dry-run`) |
| `anima service status` | Muestra el archivo de definición, puerto escuchado y estado del servicio (`--home <DIR>`) |
| `anima service uninstall` | Detiene y elimina el servicio automático del sistema (`--dry-run`) |
| `anima doctor` | Diagnostica `config.toml`, `allowed_roots`, intérpretes disponibles (`python3`/`pwsh`), MCP externos y herramientas activas |
| `anima tools list` | Lista todas las herramientas integradas (`13`), forjadas y activas (`--home <DIR>`) |
| `anima logs` | Consulta el historial JSONL de auditoría (`~/.anima/logs/audit.jsonl`; `--limit 30`, `--home <DIR>`) |

**Variables de Entorno**: `ANIMA_HOME` (sobreescribe `~/.anima`), `ANIMA_INSTALL_DIR` / `ANIMA_VERSION` (ajustes de instalador), `RUST_LOG=debug` (logs detallados).

**Ejemplos Listos para Copiar:**

```bash
# 1. macOS / Linux — Uno o varios proyectos permitidos + arranque normal
anima init --root ~/Projects/app-a --root ~/Projects/app-b
anima start

# 2. Puerto personalizado + modo debug
RUST_LOG=debug anima start --port 3007 --root ~/Projects/sandbox

# 3. Previsualizar o instalar arranque automático en segundo plano (launchd / systemd)
anima service install --dry-run --root ~/Projects/app-a
anima service install --root ~/Projects/app-a
anima service status
```

```powershell
# Windows (PowerShell) — Inicializar espacio de trabajo, iniciar o registrar en Programador de Tareas
anima init --root C:\Users\you\Projects\my-repo
anima start
# O registrar tarea automática al iniciar sesión ("AnimaDaemon"):
anima service install --root C:\Users\you\Projects\my-repo
```

### Conectar Chrome y Empezar a Usar

1. Comprueba que el demonio esté activo (`anima doctor` o `http://127.0.0.1:3006/health`).
2. Abre **Google Gemini** (`gemini.google.com`) o **Google AI Studio** (`aistudio.google.com`, modo Chat y Build `/apps`), o cualquiera de los 12 sitios adicionales desacoplados (**ChatGPT**, **Claude**, **DeepSeek**, **Grok**, **Kimi**, **Qwen**, **Perplexity**, **Mistral**, **OpenRouter**, **T3 Chat**, **GitHub Copilot**, **Z.ai**). Pulsa el chip **⚡ MCP** en el compositor o el botón flotante **Anima** y haz clic en **Insert Tools** (`ws://127.0.0.1:3006/ws`).
   - Los adaptadores de Gemini y AI Studio usan detección agnóstica de idioma mediante iconos Material, filtran bloques de pensamiento (`thought`), protegen el editor Monaco en `/apps` y preservan el seguimiento al migrar la URL del primer turno (`/app` &rarr; `/app/<id>`, `/prompts/new_chat` &rarr; `/prompts/<id>`).
   - Las respuestas extensas (`>= 12,000` caracteres por defecto) se adjuntan automáticamente como archivo `.txt` vía `DataTransfer`, dejando solo un puntero compacto `<anima_result_attachment>` en el cuadro de texto.
   - El **modo de aprobación** (en Settings) decide cómo llegan a ejecutarse las llamadas detectadas: **Manual** (por defecto, pulsa **Approve & Run** en cada llamada), **Countdown** (se ejecuta sola tras un retardo cancelable) o **Instant** (se ejecuta de inmediato, sin vuelta atrás).
   - El modo **Countdown** es una escalera de riesgo, no un retardo uniforme: las herramientas de solo lectura (`read_file`, `list_dir`, `search_code`, `find_files`, `list_forged_tools`) se ejecutan al instante, las que modifican esperan `countdownMs` (por defecto `3000`) y las de alto riesgo esperan `highRiskCountdownMs` (por defecto `10000`). Un lote siempre espera a su miembro más lento y sigue ejecutándose una sola vez en un único `<anima_result>`.
   - El aviso de cuenta atrás flota sobre la página con **Cancel** / **Run now** esté o no abierto el panel, y el chip en línea muestra una insignia `⏱` en vivo. **Se pausa mientras la pestaña está en segundo plano**, de modo que la ventana de cancelación nunca se consume donde nadie puede verla, y se descarta al cambiar de conversación. Cancelar se le comunica al modelo, así que no reintenta en silencio.
   - Las llamadas de alto riesgo (`exec_command`, `delete_file`, `forge_tool`, `unforge_tool`) siguen esperando confirmación **Approve & Run / Deny** en la pestaña **Activity** por defecto: la guardia de alto riesgo prevalece sobre el modo de aprobación en todas las direcciones, así que pasar a Countdown o Instant nunca puede debilitarla en silencio.
   - Las herramientas forjadas muestran su código fuente en **Tools** con un botón **Unforge Tool**.

---

## MCP Externos y Enrutamiento BM25

### Multiplexor MCP Stdio Externo (`[[upstreams]]`)

Agrega cualquier servidor MCP `stdio` de terceros (GitHub, Playwright, Postgres, Context7, etc.) en la misma pasarela `127.0.0.1:3006` mediante `~/.anima/config.toml`. Sus herramientas reciben el prefijo `<name>.<tool>` y propagan automáticamente `notifications/tools/list_changed`:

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

### Enrutamiento de Intención BM25 (`POST /api/route-tools`)

Cuando tu catálogo supere las 30 herramientas entre integradas, forjadas y externas, activa **BM25 intent routing** en **Anima Bridge → Settings** (o consulta `POST /api/route-tools`). Antes de insertar las instrucciones, Anima puntúa nombres, descripciones y parámetros frente a tu borrador actual e inyecta solo el Top-K más relevante junto a las herramientas fijadas.

---

## Tool Forge

La IA puede invocar `forge_tool` en plena conversación, o puedes copiar las herramientas del [Starter Forge Pack](examples/tools/README.md) a `~/.anima/tools/`:

```bash
cp examples/tools/*.toml examples/tools/*.py ~/.anima/tools/
chmod +x ~/.anima/tools/*.py
```

- **Starter Forge Pack** incluye: `git_brief`, `sqlite_query` (solo lectura), `http_fetch_json`, `port_check` y `sys_info`.
- **Contrato de Ejecución**: Los argumentos JSON llegan por `stdin` con `ANIMA_TOOL_NAME` y `ANIMA_TOOLS_DIR` definidos; `stdout` se devuelve como resultado MCP. Si un `.toml` editado a mano es inválido, el registro **conserva la versión válida anterior**.

---

## Modelo de Seguridad

> [!IMPORTANT]
> Anima está diseñado para ofrecer autonomía local segura en estaciones de desarrollo:

1. **Enlace exclusivo a loopback**: Escucha únicamente en `127.0.0.1`, aislado de la red local o externa.
2. **Guardias de Origin y Token**: Solo admite clientes CLI sin `Origin`, `chrome-extension://`, `moz-extension://`, `localhost`, `127.0.0.1` y `allowed_origins` (`403 Forbidden` en otro caso). Con `auth_token` exige `Authorization: Bearer <token>` o `?token=<token>`.
3. **Sandbox de Rutas Canonizado**: Resuelve enlaces simbólicos mediante `fs::canonicalize()` en lecturas y valida el ancestro existente más profundo rechazando `..` en escrituras.
4. **Papelera por Defecto y Protección de Raíces**: `delete_file` envía a la papelera por defecto y bloquea siempre el borrado de `allowed_roots`.
5. **Aislamiento de Árbol de Procesos y Guardia en UI**: Los subprocesos con timeout limpian todo su árbol de procesos en cualquier SO (`setpgid` + `kill(-pid, SIGKILL)` en Unix; `taskkill /T /F` en Windows) y `Anima Bridge` solicita aprobación interactiva para `exec_command` / `delete_file` / `forge_tool` / `unforge_tool`.
6. **Concesiones Bifásicas y Registro JSONL de Auditoría**: Las solicitudes propuestas desde el chat (`add_root`, `mount_upstream`, `unmount_upstream`, `forge_tool`) permanecen inactivas (TTL de 10 min) hasta aprobarse en la barra lateral; cada llamada y concesión se registra en `~/.anima/logs/audit.jsonl` (consultable vía `GET /api/audit` o `anima logs`).

---

## Verificación

Cada commit se valida en GitHub Actions sobre **Ubuntu · macOS · Windows** (`cargo fmt --check`, `cargo clippy -D warnings`, pruebas Rust, auditoría/pruebas/build de extensión y E2E multiplataforma):

```bash
# 1. Formato, Clippy, pruebas unitarias y de integración en Rust (14 pruebas) + release
cd anima/daemon
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --offline
cargo build --release --offline

# 2. Auditoría de seguridad, tipos, pruebas unitarias (18 pruebas) y build de la extensión
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. Verificación E2E completa multiplataforma (macOS / Linux / Windows)
cd ..
node scripts/verify-e2e.mjs
```

---

## Inspiración y Agradecimientos

Aunque tanto el demonio Rust `anima` como la extensión `Anima Bridge` están implementados 100% desde cero bajo licencia MIT, el diseño y las ideas de flujo de trabajo de Anima se inspiraron en dos proyectos pioneros de código abierto:

- **[MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant)** (por `srbhptl39`) — Pionero en el modelo de puente entre extensiones de navegador y servidores MCP locales, así como en las convenciones de transporte loopback `SSE` / `WebSocket` (`mcp-v1`).
- **[MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G)** (por `andrewngcanton-gif`) — Inspiró la ergonomía práctica para conversaciones multiturno en Web AI, la compresión compacta de instrucciones de herramientas, la auto-activación por defecto de herramientas recién descubiertas y los flujos optimizados para Gemini / Google AI Studio.

---

## Licencia

Publicado bajo **[MIT License](LICENSE)** &copy; 2026 [tianrking](mailto:tian.r.king@gmail.com).
