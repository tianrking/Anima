use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use std::net::SocketAddr;
use std::path::PathBuf;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use anima::audit::AuditLogger;
use anima::build_runtime;
use anima::config::{
    config_file_path, init_home, load_or_init, logs_dir_path, resolve_home, tools_dir_path,
};
use anima::registry::ToolRegistry;
use anima::sandbox::PathSandbox;
use anima::service::{install_service, status_service, uninstall_service};
use anima::tools::builtin_definitions;

const LONG_ABOUT: &str = "\
Anima is a local-first Model Context Protocol (MCP) daemon. It opens your
workspace to web-based AI chats over a loopback gateway, aggregates external
stdio MCP servers behind that same gateway, and lets new tools be forged and
hot-loaded mid-conversation without a restart.

The daemon is one half of the system. The other half is the Anima Bridge
browser extension, which inserts the tool instructions into the chat page,
executes the calls the model emits, and feeds results back to it.

WHAT IT SERVES
  Built-in (13)  atomic filesystem edits with unified diffs, .gitignore-aware
                 code and file search, a bounded command runner, the tool
                 forge, and the chat-driven capability request
  Forged         your own scripts under <home>/tools/*.toml, reloaded about
                 150ms after they change on disk
  Upstream       any stdio MCP server listed under [[upstreams]], namespaced
                 as <name>.<tool> and merged into the same catalogue

HOW IT STAYS SAFE
  Binds 127.0.0.1 only, so nothing on the LAN can reach it. Requests must
  carry an allowed Origin, and an optional server.auth_token is enforced on
  every endpoint. All file and command work is confined to the canonicalised
  security.allowed_roots, with symlink escapes rejected. Deletes go to the OS
  trash unless permanent=true AND security.allow_permanent_delete are both
  set, and an allowed root itself can never be deleted. Capability requests
  raised from chat stay inert until a human approves them. Every tool call
  and grant transition is appended to <home>/logs/audit.jsonl.";

const AFTER_LONG_HELP: &str = "\
ENDPOINTS (default http://127.0.0.1:3006)
  GET  /health                     status, uptime, and tool counts
  GET  /ws                         WebSocket JSON-RPC 2.0, subprotocol mcp-v1
  GET  /sse  +  POST /message      SSE transport with async 202 dispatch
  GET  /api/tools                  full catalogue (?include_code=true)
  POST /api/route-tools            BM25 Top-K intent routing
  GET  /api/grants                 pending capability requests
  POST /api/grants/{id}/approve    approve one, activating it live
  POST /api/grants/{id}/deny       reject one
  GET  /api/audit                  recent audit entries (?limit=N)
  GET  /api/config                 effective configuration

FILES
  <home>/config.toml               configuration, written by `anima init`
  <home>/tools/                    forged manifests (.toml) and scripts
  <home>/logs/audit.jsonl          append-only audit log

ENVIRONMENT
  ANIMA_HOME                       overrides the default ~/.anima
  RUST_LOG                         tracing filter, e.g. RUST_LOG=debug

FIRST RUN
  anima init --root ~/Projects/my-repo    create config and tools directory
  anima doctor                            verify roots, runtimes, upstreams
  anima start                             serve on 127.0.0.1:3006

Then load the Anima Bridge extension, open a supported chat, and press
Insert Tools. Run `anima <command> --help` for per-command detail.";

#[derive(Parser)]
#[command(
    name = "anima",
    version,
    about = "Anima — local-first Rust MCP daemon: local hands for web AI, upstream MCP multiplexing, BM25 routing, and hot-reloaded self-forging tools",
    long_about = LONG_ABOUT,
    after_long_help = AFTER_LONG_HELP
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Serve the HTTP, WebSocket, and SSE gateway in the foreground
    #[command(
        long_about = "\
Serve the gateway in the foreground until interrupted.

Binds 127.0.0.1 on the configured port and exposes the WebSocket, SSE, and
HTTP sidecar endpoints together. On start it loads every forged tool under
<home>/tools/, connects each enabled [[upstreams]] entry, and begins watching
the tools directory so edits land within about 150ms without a restart.

Overrides given here apply to this run only; config.toml is not rewritten.
Use `anima service install` instead to run it in the background at login.",
        after_help = "\
EXAMPLES
  anima start
  anima start --port 3007 --root ~/Projects/sandbox
  RUST_LOG=debug anima start"
    )]
    Start {
        /// Anima home directory, overriding $ANIMA_HOME and the ~/.anima default
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        /// Listening port, overriding server.port from config.toml (default 3006)
        #[arg(long, value_name = "PORT")]
        port: Option<u16>,
        /// Workspace root the tools may touch; repeat for several. Replaces
        /// security.allowed_roots for this run
        #[arg(long = "root", value_name = "DIR")]
        roots: Vec<PathBuf>,
    },

    /// Create the Anima home directory, config.toml, and tools directory
    #[command(
        long_about = "\
Create <home>/config.toml and <home>/tools/ with safe defaults.

The roots you pass become security.allowed_roots: the only directories the
filesystem tools may read or write, and the only working directories the
command runner will accept. With no --root the current directory is used,
so run this from the project you mean to expose, or name it explicitly.

Existing configuration is kept as-is unless --force is given.",
        after_help = "\
EXAMPLES
  anima init --root ~/Projects/app-a --root ~/Projects/app-b
  anima init --home /tmp/anima-test --root /tmp/scratch
  anima init --force --root ~/Projects/app-a"
    )]
    Init {
        /// Anima home directory to create (default: $ANIMA_HOME or ~/.anima)
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        /// Workspace root to allow; repeat for several (default: current directory)
        #[arg(long = "root", value_name = "DIR")]
        roots: Vec<PathBuf>,
        /// Overwrite an existing config.toml instead of leaving it untouched
        #[arg(long)]
        force: bool,
    },

    /// Diagnose configuration, roots, script runtimes, upstreams, and tools
    #[command(
        long_about = "\
Print what the daemon would actually use, without starting it.

Reports the resolved home and config path, the listen address, whether an
auth token is set, which allowed_roots survived canonicalisation (an entry
that does not exist is dropped with a warning), which forge runtimes are
genuinely present, how many upstreams are configured, and how many built-in
and forged tools are loaded.

Run this first whenever the extension cannot connect or a tool reports that
a path escapes the sandbox.",
        after_help = "\
EXAMPLES
  anima doctor
  anima doctor --home /tmp/anima-test"
    )]
    Doctor {
        /// Anima home directory to inspect (default: $ANIMA_HOME or ~/.anima)
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
    },

    /// Inspect the tool catalogue
    Tools {
        #[command(subcommand)]
        action: ToolsCommands,
    },

    /// Install, inspect, or remove the background autostart service
    #[command(long_about = "\
Manage the OS service that starts the daemon at login.

Uses launchd on macOS, systemd --user on Linux, and Task Scheduler on
Windows. The service runs as your own user with the same allowed_roots you
pass here, so it is bounded exactly like a foreground `anima start`.")]
    Service {
        #[command(subcommand)]
        action: ServiceCommands,
    },

    /// Print recent entries from the JSONL audit log
    #[command(
        long_about = "\
Print the tail of <home>/logs/audit.jsonl.

Every tool invocation and every capability grant transition is appended
there as one JSON object per line, recording the tool name, its origin
(built-in, forged, or upstream), duration, and whether it failed. The same
data is available over HTTP at GET /api/audit.",
        after_help = "\
EXAMPLES
  anima logs
  anima logs --limit 100"
    )]
    Logs {
        /// Anima home directory to read from (default: $ANIMA_HOME or ~/.anima)
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        /// Number of most recent entries to print
        #[arg(long, value_name = "N", default_value_t = 30)]
        limit: usize,
    },
}

#[derive(Subcommand)]
enum ToolsCommands {
    /// List built-in, forged, and currently registered tools
    #[command(long_about = "\
List the tools the daemon would serve, grouped by origin.

Reads the catalogue straight from disk rather than from a running daemon,
so it works whether or not one is listening. Upstream tools are not shown
here because they only exist once their child MCP process is connected; use
`GET /api/tools` against a running daemon to see those.")]
    List {
        /// Anima home directory to read from (default: $ANIMA_HOME or ~/.anima)
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum ServiceCommands {
    /// Register the service and start it immediately
    #[command(after_help = "\
EXAMPLES
  anima service install --dry-run --root ~/Projects/app-a
  anima service install --root ~/Projects/app-a
  anima service install --port 3007 --root ~/Projects/app-a")]
    Install {
        /// Anima home directory the service should use
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
        /// Port the service should listen on (default 3006)
        #[arg(long, value_name = "PORT")]
        port: Option<u16>,
        /// Workspace root the service may touch; repeat for several
        #[arg(long = "root", value_name = "DIR")]
        roots: Vec<PathBuf>,
        /// Print the service definition that would be written, then exit
        #[arg(long)]
        dry_run: bool,
    },

    /// Stop the service and remove its definition
    Uninstall {
        /// Print what would be removed, then exit without touching anything
        #[arg(long)]
        dry_run: bool,
    },

    /// Show the installed service definition and whether it is running
    Status {
        /// Anima home directory to inspect (default: $ANIMA_HOME or ~/.anima)
        #[arg(long, value_name = "DIR")]
        home: Option<PathBuf>,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .with_target(false)
        .init();

    let cli = Cli::parse();

    match cli.command {
        Commands::Init { home, roots, force } => {
            let home_dir = resolve_home(home.as_deref())?;
            let cfg = init_home(&home_dir, &roots, force)?;
            println!("Initialized Anima home at: {}", home_dir.display());
            println!("  config.toml : {}", config_file_path(&home_dir).display());
            println!("  tools dir   : {}", tools_dir_path(&home_dir).display());
            println!("  allowed_roots: {:?}", cfg.security.allowed_roots);
            println!("  listen      : {}:{}", cfg.server.host, cfg.server.port);
        }
        Commands::Start { home, port, roots } => {
            let home_dir = resolve_home(home.as_deref())?;
            let mut cfg = load_or_init(&home_dir, &roots)?;
            if let Some(p) = port {
                cfg.server.port = p;
            }

            let addr_str = format!("{}:{}", cfg.server.host, cfg.server.port);
            let addr: SocketAddr = addr_str
                .parse()
                .with_context(|| format!("invalid bind address: {addr_str}"))?;

            let runtime = build_runtime(&home_dir, cfg.clone(), true)?;

            if !cfg.upstreams.is_empty() {
                let mgr = runtime.upstream_manager.clone();
                let reg = runtime.registry.clone();
                let upstreams = cfg.upstreams.clone();
                tokio::spawn(async move {
                    mgr.connect_all(&upstreams, &reg).await;
                });
            }

            let (builtin_cnt, dynamic_cnt, upstream_cnt) = runtime.registry.counts_detailed();

            let listener = TcpListener::bind(addr)
                .await
                .with_context(|| format!("failed to bind {addr}"))?;
            let bound = listener.local_addr()?;

            tracing::info!(
                "Anima daemon v{} listening on {}",
                env!("CARGO_PKG_VERSION"),
                bound
            );
            tracing::info!("  WebSocket : ws://{}/ws", bound);
            tracing::info!("  SSE       : http://{}/sse", bound);
            tracing::info!(
                "  API       : http://{}/api/tools  |  POST /api/route-tools",
                bound
            );
            tracing::info!("  Health    : http://{}/health", bound);
            tracing::info!("  Tools dir : {}", tools_dir_path(&home_dir).display());
            tracing::info!(
                "  Tools     : {} built-in + {} forged + {} upstream",
                builtin_cnt,
                dynamic_cnt,
                upstream_cnt
            );

            axum::serve(listener, runtime.router)
                .with_graceful_shutdown(shutdown_signal())
                .await?;

            runtime.watcher_handle.abort();
            runtime.upstream_manager.shutdown_all().await;
            tracing::info!("Anima daemon stopped cleanly");
        }
        Commands::Doctor { home } => {
            let home_dir = resolve_home(home.as_deref())?;
            println!("Anima Doctor");
            println!("  home       : {}", home_dir.display());
            let cfg_path = config_file_path(&home_dir);
            if !cfg_path.exists() {
                println!("  config     : MISSING (run `anima init`)");
                return Ok(());
            }
            let cfg = load_or_init(&home_dir, &[])?;
            println!("  config     : OK ({})", cfg_path.display());
            println!("  listen     : {}:{}", cfg.server.host, cfg.server.port);
            println!(
                "  auth_token : {}",
                if cfg.server.auth_token.is_empty() {
                    "disabled"
                } else {
                    "enabled"
                }
            );

            let sandbox = PathSandbox::new(&cfg.security.allowed_roots)?;
            println!("  allowed_roots ({} valid):", sandbox.roots().len());
            for r in sandbox.roots() {
                println!("    - {}", r.display());
            }

            println!("  runtimes:");
            for rt in &cfg.forge.allowed_runtimes {
                let ok = anima::tools::forge::probe_runtime(rt);
                println!(
                    "    - {:<10} {}",
                    rt,
                    if ok { "OK" } else { "NOT FOUND / FAILED" }
                );
            }

            println!("  upstreams  : {} configured", cfg.upstreams.len());
            for up in &cfg.upstreams {
                println!(
                    "    - {:<14} [{}] {}",
                    up.name,
                    if up.enabled { "enabled" } else { "disabled" },
                    up.command
                );
            }

            let reg = ToolRegistry::new(builtin_definitions());
            let summary =
                reg.reload_from_dir(&tools_dir_path(&home_dir), &cfg.forge.allowed_runtimes);
            let (b, d, _) = reg.counts_detailed();
            println!("  tools      : {b} built-in, {d} forged");
            for err in summary.errors {
                println!("  [WARN]     : {err}");
            }
        }
        Commands::Tools { action } => match action {
            ToolsCommands::List { home } => {
                let home_dir = resolve_home(home.as_deref())?;
                let cfg = load_or_init(&home_dir, &[])?;
                let reg = ToolRegistry::new(builtin_definitions());
                let summary =
                    reg.reload_from_dir(&tools_dir_path(&home_dir), &cfg.forge.allowed_runtimes);
                println!("Built-in tools:");
                for def in reg.list_definitions() {
                    if reg.is_builtin(&def.name) {
                        println!("  - {:<20} {}", def.name, def.description);
                    }
                }
                println!("\nForged dynamic tools ({}):", summary.loaded);
                for dyn_tool in reg.list_dynamic() {
                    println!(
                        "  - {:<20} [{}] {}",
                        dyn_tool.definition.name, dyn_tool.runtime, dyn_tool.definition.description
                    );
                }
                if !summary.errors.is_empty() {
                    println!("\nWarnings:");
                    for err in summary.errors {
                        println!("  ! {err}");
                    }
                }
            }
        },
        Commands::Service { action } => match action {
            ServiceCommands::Install {
                home,
                port,
                roots,
                dry_run,
            } => {
                let home_dir = resolve_home(home.as_deref())?;
                install_service(&home_dir, port, &roots, dry_run)?;
            }
            ServiceCommands::Uninstall { dry_run } => {
                uninstall_service(dry_run)?;
            }
            ServiceCommands::Status { home } => {
                let home_dir = resolve_home(home.as_deref())?;
                status_service(&home_dir)?;
            }
        },
        Commands::Logs { home, limit } => {
            let home_dir = resolve_home(home.as_deref())?;
            let audit = AuditLogger::new(&logs_dir_path(&home_dir));
            let entries = audit.recent(limit);
            if entries.is_empty() {
                println!(
                    "No audit log entries found in {}",
                    logs_dir_path(&home_dir).display()
                );
            } else {
                for e in entries {
                    println!(
                        "[{}] {:<16} target={:<22} origin={:<8} err={:<5} {}ms {}",
                        e.timestamp_ms,
                        e.event,
                        e.target,
                        e.origin.as_deref().unwrap_or("-"),
                        e.is_error
                            .map(|b| b.to_string())
                            .unwrap_or_else(|| "-".into()),
                        e.duration_ms
                            .map(|d| d.to_string())
                            .unwrap_or_else(|| "-".into()),
                        e.detail.as_deref().unwrap_or("")
                    );
                }
            }
        }
    }

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut sig) = signal(SignalKind::terminate()) {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
