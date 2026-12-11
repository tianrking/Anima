<div align="center">

<img src="assets/anima-banner.jpg" alt="Anima — Model Context Protocol Web Bridge & Daemon" width="760" />

<h3>Dando manos locales y herramientas vivas auto-forjadas a la IA en la web.</h3>

<p>
  <img src="https://img.shields.io/badge/Rust-1.88%2B-0f172a?style=flat-square&logo=rust&logoColor=06b6d4" alt="Rust 1.88+" />
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-0f172a?style=flat-square&color=06b6d4" alt="MCP JSON-RPC 2.0" />
  <img src="https://img.shields.io/badge/Transport-WebSocket%20%2B%20SSE-0f172a?style=flat-square&color=8b5cf6" alt="WebSocket + SSE" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square&color=10b981" alt="License" />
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
  <a href="#tool-forge">Tool Forge</a> &nbsp;&bull;&nbsp;
  <a href="#modelo-de-seguridad">Seguridad</a> &nbsp;&bull;&nbsp;
  <a href="#verificación">Verificación</a>
</p>

</div>

---

**Anima** es un sistema MCP (Model Context Protocol) local-first de alto rendimiento compuesto por un demonio Rust en un único binario (**`anima`**) y una extensión de Chrome con sincronización en caliente (**`Anima Bridge`**). Reemplaza la pesada pila `Node Proxy + server-filesystem + desktop-commander` por un entorno nativo ligero que conecta las interfaces web de IA (Google AI Studio, Gemini, ChatGPT, Claude, etc.) directamente con tu entorno local de ingeniería—y permite que la IA cree, cargue en caliente e invoque nuevas herramientas en mitad de la conversación sin reiniciar nada.

## Comparativa Rápida

| Dimensión | Pila Multi-Proxy Heredada | **Anima** |
| --- | --- | --- |
| **Huella y Arranque** | Proxy Node.js + múltiples servidores Node/Python | **Binario Rust estático único (~6.8 MB)** con arranque en milisegundos |
| **Recarga en Caliente** | Reiniciar proxy, recargar pestaña, marcar casillas a mano | **Cero reinicios**: debounce `notify` 150ms &rarr; `notifications/tools/list_changed` &rarr; auto-activación |
| **Edición y Borrado** | Reescrituras completas costosas en tokens; sin papelera | **`.tmp` + `sync_all` + `rename` atómico**, Unified Diff (`dry_run`) y **Papelera OS por defecto** |
| **Extensibilidad** | Programar, empaquetar y reiniciar servidores externos | **`forge_tool` en chat**: la IA escribe `python3`/`bash`/`sh` + `.toml` y lo usa al instante |
| **Fiabilidad de Red** | Cortes SSE al cambiar de pestaña; bloqueos secuenciales | **WebSocket full-duplex (`mcp-v1`)** principal + **SSE asíncrono `202 Accepted`** compatible |

---

## Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Browser["1. Capa de Control del Navegador — Anima Bridge (Extensión Chrome)"]
        DOM["Adaptador DOM Web AI\nGemini / AI Studio / ChatGPT / Claude"]
        Store["Barra Lateral Shadow DOM\nAuto-activación sin parpadeos"]
        Client["Clientes Nativos WS y SSE\nlist_changed Auto-Sync"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. Pasarela Loopback — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\nSubprotocolo mcp-v1 + Ping cada 20s"]
        SSE["SSE (/sse + POST /message)\nDespacho asíncrono 202 Accepted"]
        Guard["Guardia de Seguridad\nLista blanca Origin + Bearer / ?token="]
    end

    subgraph Daemon["3. Capa de Ejecución Nativa — anima (Binario Rust Único)"]
        RPC["McpDispatcher\nCiclo de vida JSON-RPC 2.0"]
        Registry["Registro Hot-Reload (RwLock)\n+ Watcher notify (Debounce 150ms)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (Lista negra Regex)"]
        Tools["Herramientas P0 Integradas\nFS Atómico + Papelera OS + exec_command"]
        Forge["Entorno Tool Forge\n~/.anima/tools/*.toml + stdin/stdout"]

        RPC --> Registry
        RPC --> Tools
        RPC --> Forge
        Tools --> Sandbox
        Forge -->|rename atómico| Registry
        Registry -->|difusión ToolsChanged| WS
        Registry -->|difusión ToolsChanged| SSE
    end

    Client <-->|Canal Principal Full-Duplex| WS
    Client <-->|Compatible Legacy| SSE
    WS --> Guard --> RPC
    SSE --> Guard
```

### Diseño por Capas

| Capa | Componente | Responsabilidades Clave |
| --- | --- | --- |
| **Control en Navegador** | `Anima Bridge` (`extension/`) | Automatización DOM web, herramientas `browser_*`, inyección Compacta de instrucciones, escucha de `notifications/tools/list_changed` y activación automática sin parpadeos |
| **Pasarela Loopback** | `ws://127.0.0.1:3006/ws` y `http://127.0.0.1:3006/sse` | JSON-RPC 2.0 bidireccional (`initialize`, `ping`, `tools/list`, `tools/call`), negociación `mcp-v1`, despacho no bloqueante `202 Accepted` y diagnóstico `GET /health` |
| **Ejecución Nativa** | `anima` (`daemon/`) | Sandbox de rutas canonizado, filtro de comandos peligrosos, FS atómico + Unified Diff (`similar`) + papelera (`trash`), ejecución por grupo de procesos y validación con respaldo seguro |

> [!NOTE]
> **Por qué Anima mantiene el núcleo enfocado en P0:**
> Se omiten deliberadamente **Rhai** (DSL poco común con alta tasa de errores en LLMs), **Wasmtime** (añade 15–25 MB al binario e impide compilar herramientas al vuelo en el chat) y telemetría fija tipo **sysinfo** (trivial de generar en 5 líneas con `forge_tool`). Scripts estándar en `python3` / `bash` / `sh` sobre `stdin`/`stdout` ofrecen máxima fiabilidad al primer intento y latencia de compilación cero.

---

## Herramientas Integradas

Las 10 herramientas P0 integradas están estrictamente protegidas por `PathSandbox` y `CommandGuard`.

### Motor Atómico de Archivos y Papelera

| Herramienta | Propósito | Características de Seguridad y Ergonomía |
| --- | --- | --- |
| `read_file` | Leer texto UTF-8 | Rangos `start_line` / `end_line` (1-based), límite `max_bytes`, rechazo de binarios |
| `write_file` | Crear o sobrescribir | Archivo temporal `.anima.tmp.<uuid>` + `sync_all()` + `rename()` atómico |
| `edit_file` | Parches incrementales | Coincidencia exacta `old_text` o rango de líneas; devuelve Unified Diff; soporta `dry_run` |
| `list_dir` | Listar directorios | `max_depth` (1–6), orden por `name` \| `size` \| `modified`, filtro de enlaces simbólicos |
| `move_file` | Mover o renombrar | Validación sandbox en origen y destino; guarda `overwrite` |
| `delete_file` | Borrado seguro | **Papelera OS por defecto**; `permanent: true` exige `allow_permanent_delete = true`; protege raíces |

### Ejecutor de Comandos y Tool Forge

| Herramienta | Propósito | Características de Seguridad y Ergonomía |
| --- | --- | --- |
| `exec_command` | Ejecutar comandos | `cwd` en sandbox, filtro regex, Unix `setpgid` + `kill(-pid, SIGKILL)` por timeout, truncado 60/40 UTF-8 |
| `forge_tool` | Crear / actualizar herramientas | Escribe script ejecutable + `.toml` atómicamente, recarga y difunde `notifications/tools/list_changed` |
| `unforge_tool` | Eliminar herramientas | Borra manifiesto y script de `~/.anima/tools/` y notifica `list_changed` |
| `list_forged_tools` | Listar herramientas dinámicas | Devuelve entorno, esquema, punto de entrada y código opcional (`include_code: true`) |

---

## Inicio Rápido

### 1. Compilar y Ejecutar el Demonio Rust (`anima`)

Requisitos: Toolchain de Rust (`rustc` + `cargo`) y `python3` / `bash` / `sh`.

```bash
cd anima/daemon
cargo build --release

# Inicializar ~/.anima/config.toml y ~/.anima/tools/ con tus directorios permitidos
./target/release/anima init --root /ruta/a/tu/proyecto

# Iniciar el demonio (escucha por defecto en 127.0.0.1:3006)
./target/release/anima start

# Diagnóstico e inspección de herramientas
./target/release/anima doctor
./target/release/anima tools list
```

> [!TIP]
> Puedes sobrescribir rutas y puerto en cualquier ejecución:
> `anima start --home /ruta/custom --port 3006 --root /ruta/a --root /ruta/b` (o definiendo `ANIMA_HOME=/ruta/custom`).

### 2. Compilar y Cargar `Anima Bridge` (Extensión Chrome)

Requisitos: Node.js `>= 22.13` y `pnpm`.

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. Abre `chrome://extensions/` y activa el **Modo de desarrollador**.
2. Haz clic en **Cargar descomprimida** y selecciona `anima/extension/dist`.
3. Abre Gemini, Google AI Studio, ChatGPT o Claude, abre la barra lateral **MCP** y pulsa **Connect**.
   - **WebSocket** (`ws://127.0.0.1:3006/ws`) viene preconfigurado por defecto.
   - **SSE** (`http://127.0.0.1:3006/sse`) también funciona de forma nativa.

---

## Tool Forge

Cuando la IA necesita una capacidad especializada durante la conversación, invoca `forge_tool`:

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

1. **Persistencia Atómica**: `anima` escribe `~/.anima/tools/word_count.py` (`0755`) y `~/.anima/tools/word_count.toml` mediante `.anima.tmp.<uuid>` + `rename`.
2. **Validación con Respaldo**: Si un `.toml` editado manualmente es inválido, el registro registra una advertencia y **conserva la versión válida anterior** sin colapsar nunca.
3. **Sincronización Instantánea**: `anima` difunde `notifications/tools/list_changed` por WebSocket y SSE; `Anima Bridge` actualiza `tools/list` en silencio y activa `word_count` automáticamente sin parpadeos.
4. **Contrato de Ejecución**: Los argumentos JSON llegan por `stdin` (sin problemas de escape) con `ANIMA_TOOL_NAME` y `ANIMA_TOOLS_DIR` definidos; `stdout` se devuelve como resultado MCP.

---

## Modelo de Seguridad

> [!IMPORTANT]
> Anima está diseñado para ofrecer autonomía local segura en estaciones de desarrollo:

1. **Enlace exclusivo a loopback**: Escucha únicamente en `127.0.0.1`, aislado de la red local o externa.
2. **Guardias de Origin y Token**: Solo admite clientes CLI sin `Origin`, `chrome-extension://`, `moz-extension://`, `localhost`, `127.0.0.1` y `allowed_origins` (`403 Forbidden` en otro caso). Con `auth_token` exige `Authorization: Bearer <token>` o `?token=<token>` (`401 Unauthorized`).
3. **Sandbox de Rutas Canonizado**: Cada lectura resuelve enlaces simbólicos con `fs::canonicalize()`; cada escritura valida el ancestro existente más profundo y rechaza `..` en segmentos inexistentes.
4. **Papelera por Defecto y Protección de Raíces**: `delete_file` envía a la papelera por defecto y bloquea siempre el borrado de `allowed_roots`.
5. **Aislamiento por Grupo de Procesos**: Tanto `exec_command` como las herramientas forjadas corren en su propio grupo de procesos Unix; al vencer el timeout se envía `SIGKILL` a todo el grupo.

---

## Configuración y Estructura del Repositorio

<details>
<summary><strong>Ver referencia completa de <code>~/.anima/config.toml</code></strong></summary>

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # Si no está vacío, exige Bearer <token> o ?token=<token>
allowed_origins = []         # Orígenes adicionales permitidos además de extension/localhost

[security]
allowed_roots = ["/ruta/a/tu/proyecto"]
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
<summary><strong>Ver estructura de directorios del proyecto</strong></summary>

```text
anima/
├── assets/
│   └── anima-banner.jpg      # Banner visual del proyecto
├── README.md                 # Documentación en inglés (predeterminada)
├── README.zh-HK.md           # Documentación en chino tradicional
├── README.es.md              # Documentación en español
├── daemon/                   # Demonio MCP en Rust (crate: anima)
│   ├── Cargo.toml
│   ├── src/
│   │   ├── config.rs         # ~/.anima/config.toml y resolución de rutas
│   │   ├── sandbox.rs        # PathSandbox y CommandGuard
│   │   ├── registry/         # ToolRegistry (RwLock), validación y watcher notify (150ms)
│   │   ├── tools/            # FS atómico + papelera OS, exec_command, forge_tool
│   │   ├── mcp/              # Despachador JSON-RPC 2.0 y pasarela Axum WS/SSE
│   │   ├── util/             # Escritura atómica y truncado UTF-8 cabeza/cola
│   │   ├── lib.rs
│   │   └── main.rs           # CLI: start | init | doctor | tools list
│   └── tests/
│       └── integration.rs    # Pruebas de sandbox, FS, exec, forge, WS y SSE
├── extension/                # Extensión Chrome Anima Bridge
└── scripts/
    └── verify-e2e.mjs        # Verificación E2E completa (WS + SSE SDK + forge_tool)
```

</details>

---

## Verificación

```bash
# 1. Pruebas unitarias y de integración en Rust + binario release
cd anima/daemon
cargo test
cargo build --release

# 2. Verificación de tipos, pruebas unitarias y build de la extensión
cd ../extension
pnpm type-check
pnpm test
pnpm build

# 3. Verificación E2E en vivo (WS + SSE + forge_tool + list_changed)
cd ..
node scripts/verify-e2e.mjs
```

---

## Licencia y Agradecimientos

- **Demonio y Scripts** (`anima/daemon`, `anima/scripts`): Publicados bajo **MIT License**.
- **Anima Bridge (`anima/extension`)**: Extensión Chrome MV3 100% original bajo licencia MIT; ergonomía inspirada en [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) y [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G).
