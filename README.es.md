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

## Comparativa Rápida

| Dimensión | Pila Multi-Proxy Heredada | **Anima v0.2** |
| --- | --- | --- |
| **Huella y Arranque** | Proxy Node.js + múltiples servidores Node/Python | **Binario Rust estático único** (`anima`) con arranque en milisegundos y cero dependencias |
| **Extensión Chrome** | Fork pesado con telemetría y alertas de dependencias | **Extensión MV3 React + Shadow DOM 100% original** (`Anima Bridge`), cero vulnerabilidades |
| **Recarga en Caliente** | Reiniciar proxy, recargar pestaña, marcar casillas a mano | **Debounce `notify` 150ms** &rarr; WS/SSE `list_changed` &rarr; **auto-activación sin parpadeos** |
| **MCP Externo y Búsqueda** | Requiere proxy aparte y `rg` preinstalado | **`search_code` / `find_files` con `.gitignore`**, **Multiplexor Stdio** y **Enrutador BM25** |
| **Seguridad y Control** | Reescrituras completas y ejecución sin supervisión | **FS Atómico + Unified Diff + Papelera OS**, **`SIGKILL` por grupo** y **Aprobación en UI** |

---

## Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Browser["1. Capa de Control — Anima Bridge (100% MIT, Shadow DOM)"]
        DOM["Adaptadores Web\nGemini · AI Studio · ChatGPT · Claude"]
        UI["Barra Lateral Shadow DOM\nForged / Upstream / Built-in · Vista de Código · Guardia de Riesgo"]
        Clients["Clientes Nativos WS (mcp-v1) y SSE\nAuto-activación ante list_changed"]
        DOM <--> UI <--> Clients
    end

    subgraph Gateway["2. Pasarela Loopback — 127.0.0.1:3006"]
        WS["WS /ws, /message\nFull-Duplex mcp-v1"]
        SSE["SSE /sse + POST /message\nDespacho Asíncrono 202"]
        API["APIs HTTP\nGET /api/tools · POST /api/route-tools · GET /health"]
        Guard["Guardia de Seguridad\nLista blanca Origin + Bearer / ?token="]
    end

    subgraph Daemon["3. Capa Nativa — anima (Binario Rust Único)"]
        RPC["McpDispatcher\nJSON-RPC 2.0"]
        Registry["Registro 3 Niveles (RwLock)\nBuilt-in · Forged · Upstream + Watcher 150ms"]
        Router["Enrutador BM25\nTokenizador ASCII + CJK"]
        Sandbox["PathSandbox + CommandGuard\ncanonicalize + Lista Negra Regex"]
        Core["12 Herramientas P0\nFS Atómico · Papelera · search_code · exec_command"]
        Forge["Entorno Tool Forge\n~/.anima/tools/*.toml + stdin/stdout"]
        Upstreams["Multiplexor Stdio\n[[upstreams]] Subprocesos MCP"]

        RPC --> Registry
        RPC --> Core
        RPC --> Forge
        RPC --> Upstreams
        Core --> Sandbox
        Forge -->|rename atómico| Registry
        Upstreams -->|namespace & list_changed| Registry
        Registry --> Router
        Registry -->|difusión ToolsChanged| WS
        Registry -->|difusión ToolsChanged| SSE
    end

    Clients <--> WS
    Clients <--> SSE
    Clients --> API
    WS --> Guard --> RPC
    SSE --> Guard
    API --> Guard
```

---

## Herramientas Integradas

Las 12 herramientas P0 integradas están estrictamente protegidas por `PathSandbox` y `CommandGuard`.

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

---

## Inicio Rápido

### 1. Instalar o Compilar el Demonio Rust (`anima`)

**Instalador rápido (macOS / Linux):**

```bash
curl -fsSL https://raw.githubusercontent.com/tianrking/Anima/main/scripts/install.sh | bash
```

**O compilar desde el código fuente:**

```bash
cd anima/daemon
cargo build --release

# Inicializar ~/.anima/config.toml y ~/.anima/tools/
./target/release/anima init --root /ruta/a/tu/proyecto

# Opcional: instalar servicio de arranque automático (launchd en macOS / systemd --user en Linux)
./target/release/anima service install --root /ruta/a/tu/proyecto

# O ejecutar en primer plano (por defecto: 127.0.0.1:3006)
./target/release/anima start

# Diagnóstico y estado del servicio
./target/release/anima doctor
./target/release/anima service status
```

### 2. Compilar y Cargar `Anima Bridge` (Extensión Chrome)

```bash
cd anima/extension
pnpm install
pnpm build
```

1. Abre `chrome://extensions/` y activa el **Modo de desarrollador**.
2. Haz clic en **Cargar descomprimida** y selecciona `anima/extension/dist`.
3. Abre **Gemini**, **Google AI Studio**, **ChatGPT** o **Claude**, pulsa el botón flotante **Anima** y haz clic en **Insert Tools** (conexión predeterminada: `ws://127.0.0.1:3006/ws`).
   - Las llamadas de alto riesgo (`exec_command`, `delete_file`) esperan confirmación **Approve & Run / Deny** en la pestaña **Activity** por defecto.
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
5. **Aislamiento por Grupo de Procesos y Guardia en UI**: Los subprocesos corren en grupos Unix aislados (`SIGKILL` en timeouts) y `Anima Bridge` solicita aprobación interactiva para `exec_command` / `delete_file`.

---

## Verificación

```bash
# 1. Pruebas unitarias y de integración en Rust + binario release
cd anima/daemon
cargo test
cargo build --release

# 2. Auditoría de seguridad, tipos, pruebas unitarias y build de la extensión
cd ../extension
pnpm audit --audit-level=moderate
pnpm type-check
pnpm test
pnpm build

# 3. Verificación E2E completa (WS + SSE + Upstream + BM25 + Tool Forge + Starter Pack)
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
