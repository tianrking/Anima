# Anima

> **Dando manos locales y herramientas vivas auto-forjadas a la IA en la web.**

<p align="left">
  <a href="README.md">English</a> &bull;
  <a href="README.zh-TW.md">繁體中文</a> &bull;
  <strong>Español</strong>
</p>

**Anima** es un sistema MCP (Model Context Protocol) local-first de alto rendimiento compuesto por un demonio Rust en un único binario (**`anima`**) y una extensión de Chrome con sincronización en caliente (**`Anima Bridge`**). Reemplaza la pesada pila `Node Proxy + server-filesystem + desktop-commander` por un entorno nativo ligero que conecta las interfaces web de IA (Google AI Studio, Gemini, ChatGPT, Claude, etc.) directamente con tu entorno local de ingeniería—y permite que la IA cree, cargue en caliente e invoque nuevas herramientas en mitad de la conversación sin reiniciar nada.

---

## ¿Por qué Anima?

Los modelos web viven aislados dentro del navegador, mientras que los puentes locales tradicionales arrastran tres problemas crónicos:

1. **Exceso de procesos y arranque lento**: Ejecutar un proxy Node.js junto con servidores MCP separados para archivos y terminal consume cientos de megabytes y se rompe con facilidad.
2. **Recarga en caliente incompleta**: Añadir una nueva herramienta obliga a reiniciar el demonio, recargar la pestaña o marcar casillas manualmente en la barra lateral antes de poder usarla.
3. **E/S de archivos insegura o costosa en tokens**: Los servidores heredados suelen reescribir archivos completos, carecen de eliminación segura hacia la papelera del sistema o son vulnerables a escapes mediante enlaces simbólicos.

**Anima** resuelve los tres problemas con una arquitectura limpia en tres capas.

---

## Arquitectura del Sistema

```mermaid
flowchart LR
    subgraph Browser["1. Capa de Control del Navegador — Anima Bridge (Extensión Chrome)"]
        DOM["Adaptador DOM Web AI\n(Gemini / AI Studio / ChatGPT / Claude)"]
        Store["Almacén Zustand\n(Auto-activación sin parpadeos de nuevas herramientas)"]
        Client["Núcleo McpClient\n(Escucha notifications/tools/list_changed)"]
        DOM <--> Store
        Store <--> Client
    end

    subgraph Transport["2. Pasarela de Protocolo Local — 127.0.0.1:3006"]
        WS["WebSocket (/ws, /message)\nSubprotocolo mcp-v1 + Ping cada 20s"]
        SSE["SSE (/sse + POST /message)\nDespacho asíncrono 202 Accepted"]
        Guard["Guardia de Seguridad\nLista blanca Origin + Bearer / ?token="]
    end

    subgraph Daemon["3. Capa de Ejecución Nativa — anima (Binario Rust Único)"]
        RPC["McpDispatcher\n(Ciclo de vida JSON-RPC 2.0)"]
        Registry["Registro Hot-Reload (RwLock)\n+ Watcher notify (Debounce 150ms)"]
        Sandbox["PathSandbox (canonicalize)\n+ CommandGuard (Lista negra Regex)"]
        Tools["Herramientas P0 Integradas\nFS Atómico + Papelera OS + exec_command"]
        Forge["Entorno Tool Forge\n~/.anima/tools/*.toml + Scripts stdin/stdout"]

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

### Responsabilidades por Capa

| Capa | Componente | Responsabilidades Principales | Problemas Resueltos |
| --- | --- | --- | --- |
| **Control en Navegador** | `Anima Bridge` (`extension/`) | Automatización DOM web, herramientas `browser_*`, inyección Compacta de instrucciones, escucha de `notifications/tools/list_changed` y activación automática sin parpadeos | Elimina desconexiones SSE al cambiar de pestaña, activación manual de nuevas herramientas y exceso de tokens |
| **Protocolo Loopback** | `ws://127.0.0.1:3006/ws` y `http://127.0.0.1:3006/sse` | JSON-RPC 2.0 bidireccional (`initialize`, `ping`, `tools/list`, `tools/call`), negociación `mcp-v1`, despacho no bloqueante `202 Accepted` en `POST /message`, `GET /health` | Evita bloqueos entre llamadas concurrentes y bloquea peticiones cross-origin no autorizadas |
| **Ejecución Nativa** | Binario único Rust `anima` (`daemon/`) | Sandbox de rutas con `canonicalize`, filtro de comandos peligrosos, FS atómico + Unified Diff + papelera nativa, ejecución con grupo de procesos y timeout, `forge_tool` + watcher con debounce de 150ms | Arranque en milisegundos (~6.8 MB), creación dinámica de herramientas sin reinicios y validación segura con respaldo de versión previa |

### Decisiones de Ingeniería (Núcleo P0)

- **Incluido en P0**: Pasarela loopback dual (WebSocket principal + compatibilidad SSE), registro en memoria `RwLock` con vigilancia OS `notify` (debounce de 150ms), motor de archivos atómico con Unified Diff (`similar`) y papelera del sistema (`trash`), ejecutor sin estado `tokio::process::Command` con `SIGKILL` al grupo de procesos en timeouts, `forge_tool` sobre `python3` / `bash` / `sh` vía `stdin`/`stdout`, persistencia en `~/.anima/` y parche de auto-sincronización en la extensión.
- **Excluido deliberadamente del núcleo**: DSL Rhai en proceso (alta tasa de errores de sintaxis en LLMs), Wasmtime embebido (añade 15–25 MB al binario e impide generar scripts al vuelo en segundos) y telemetría hardware fija (fácil de generar bajo demanda mediante `forge_tool`).

---

## Referencia de Herramientas Integradas (10 Herramientas P0)

### Motor Atómico de Archivos y Papelera
- **`read_file`**: Lee archivos UTF-8 dentro de `allowed_roots` con soporte para rango de líneas (`start_line`, `end_line`) y límite `max_bytes`; detecta y rechaza archivos binarios.
- **`write_file`**: Escribe de forma atómica usando archivo temporal `.anima.tmp.<uuid>` + `sync_all()` + `rename()`.
- **`edit_file`**: Edita archivos mediante coincidencia exacta `old_text` (falla ante ambigüedad salvo `replace_all=true`) o rango de líneas 1-based (`start_line..=end_line`), devolviendo un Unified Diff; soporta vista previa `dry_run: true`.
- **`list_dir`**: Lista directorios con límite de profundidad (`max_depth` 1–6, hasta 1000 entradas), ordenación por `name`, `size` o `modified`, y filtrado de enlaces simbólicos fuera del sandbox.
- **`move_file`**: Mueve o renombra archivos/directorios dentro de `allowed_roots` (con guarda `overwrite`).
- **`delete_file`**: Envía archivos o carpetas a la papelera nativa del sistema operativo por defecto. El borrado físico exige **ambos**: `permanent: true` y `security.allow_permanent_delete = true` en `config.toml`. Nunca permite eliminar un directorio raíz en `allowed_roots`.

### Ejecutor de Comandos Sin Estado
- **`exec_command`**: Ejecuta comandos con `cwd` validado por el sandbox, `args` opcionales (sin `/bin/sh`), variables `env` y límite `timeout_ms`.
  - Valida el comando contra `security.blocked_command_patterns` antes de lanzarlo.
  - En Unix aísla cada proceso hijo en su propio grupo (`setpgid(0, 0)`) y mata el grupo completo (`kill(-pid, SIGKILL)`) al expirar el timeout.
  - Captura `stdout`, `stderr` y `exit_code`, aplicando truncado seguro UTF-8 (60% inicio / 40% final).

### Forja de Herramientas y Entorno de Scripts
- **`forge_tool`**: Crea o actualiza una herramienta MCP dinámica (`name`, `description`, `input_schema`, `runtime`: `python3` / `bash` / `sh`, `code`, `timeout_ms` opcional). Escribe atómicamente el script ejecutable y el manifiesto `.toml` en `~/.anima/tools/`, recarga el registro al instante y envía `notifications/tools/list_changed` a todos los clientes conectados.
- **`unforge_tool`**: Desinstala una herramienta forjada eliminando su manifiesto y script de `~/.anima/tools/` y notifica el cambio.
- **`list_forged_tools`**: Lista todas las herramientas dinámicas activas (con `include_code: true` opcional).

---

## Inicio Rápido

### 1. Compilar y Ejecutar el Demonio Rust (`anima`)

Requisitos: Toolchain de Rust (`rustc` + `cargo`), `python3` / `bash` / `sh` para herramientas forjadas.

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

Opciones útiles:
- `anima start --home /ruta/custom --port 3006 --root /ruta/a --root /ruta/b`
- O define la variable de entorno `ANIMA_HOME=/ruta/custom`.

### 2. Compilar y Cargar `Anima Bridge` (Extensión de Chrome)

Requisitos: Node.js `>= 22.13`, `pnpm`.

```bash
cd anima/extension
pnpm install --frozen-lockfile
pnpm build
```

1. Abre `chrome://extensions/` en Chrome y activa el **Modo de desarrollador**.
2. Haz clic en **Cargar descomprimida** y selecciona `anima/extension/dist`.
3. Abre Gemini, Google AI Studio, ChatGPT o Claude, abre la barra lateral MCP y haz clic en **Connect**.
   - El transporte predeterminado es **WebSocket** (`ws://127.0.0.1:3006/ws`).
   - También es totalmente compatible con **SSE** (`http://127.0.0.1:3006/sse`).

---

## Configuración y Formato de Herramientas Forjadas

### `~/.anima/config.toml`

```toml
[server]
host = "127.0.0.1"
port = 3006
auth_token = ""              # Si no está vacío, exige Authorization: Bearer <token> o ?token=<token>
allowed_origins = []         # Por defecto permite sin Origin, chrome-extension://, moz-extension://, localhost y 127.0.0.1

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

### Contrato de Ejecución en `~/.anima/tools/<name>.toml`

- Al invocar una herramienta dinámica vía `tools/call`, `anima` ejecuta `<runtime> <script_path>` dentro del directorio raíz principal con `ANIMA_TOOL_NAME` y `ANIMA_TOOLS_DIR` definidos.
- Los argumentos JSON se envían por **`stdin`** (evitando problemas de comillas o espacios) y el script devuelve su resultado por **`stdout`**.
- Se admite tanto `[input_schema]` (tabla TOML) como `input_schema_json` (cadena JSON sin pérdida para esquemas con `null`).
- Si un `.toml` editado manualmente es inválido, el registro registra una advertencia y **conserva la versión válida anterior** sin interrumpir la sesión ni colapsar el servicio.

Ejemplo `~/.anima/tools/word_count.toml`:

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

## Modelo de Seguridad

1. **Enlace exclusivo a loopback**: Escucha solo en `127.0.0.1`, aislado de la red local o externa.
2. **Guardias de Origin y Token**: Rechaza orígenes web no autorizados (`403 Forbidden`) y soporta autenticación Bearer / `?token=` (`401 Unauthorized`).
3. **Sandbox de Rutas Canonizado**: Resuelve enlaces simbólicos mediante `fs::canonicalize()` en lecturas y valida el ancestro existente más profundo rechazando `..` en escrituras.
4. **Papelera por Defecto y Protección de Raíces**: Envía borrados a la papelera del sistema y bloquea el borrado de `allowed_roots`.
5. **Aislamiento por Grupo de Procesos**: Bloquea comandos destructivos por regex y termina todo el árbol de procesos ante timeouts.

---

## Verificación y Pruebas

```bash
# 1. Pruebas unitarias y de integración en Rust + compilación release
cd anima/daemon
cargo test
cargo build --release

# 2. Verificación de tipos, pruebas unitarias y build de la extensión
cd ../extension
pnpm type-check
pnpm test:unit
pnpm build

# 3. Verificación E2E completa (WS + SSE + forge_tool + list_changed en vivo)
cd ..
node scripts/verify-e2e.mjs
```

---

## Licencia y Agradecimientos

- El demonio Rust (`anima/daemon`) y los scripts de verificación (`anima/scripts`) se publican bajo **MIT License**.
- La extensión del navegador (`anima/extension`) deriva de [MCP-SuperAssistant-G](https://github.com/andrewngcanton-gif/MCP-SuperAssistant-G) (GPL-3.0-or-later) y [MCP-SuperAssistant](https://github.com/srbhptl39/MCP-SuperAssistant) (MIT), conservando íntegros sus avisos de licencia en `anima/extension/`.
