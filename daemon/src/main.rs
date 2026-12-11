use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::Command as StdCommand;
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

#[derive(Parser)]
#[command(
    name = "anima",
    version,
    about = "Anima — Local-first Rust MCP daemon giving Web AI local hands, upstream MCP multiplexing, BM25 routing, and hot-reloaded self-forging tools"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the Anima HTTP/WebSocket/SSE daemon
    Start {
        /// Override Anima home directory (default: $ANIMA_HOME or ~/.anima)
        #[arg(long)]
        home: Option<PathBuf>,
        /// Override listening port (default: from config.toml, 3006)
        #[arg(long)]
        port: Option<u16>,
        /// Override allowed filesystem/exec root directories (repeatable)
        #[arg(long = "root")]
        roots: Vec<PathBuf>,
    },
    /// Initialize ~/.anima/config.toml and ~/.anima/tools/
    Init {
        #[arg(long)]
        home: Option<PathBuf>,
        #[arg(long = "root")]
        roots: Vec<PathBuf>,
        #[arg(long)]
        force: bool,
    },
    /// Check configuration, allowed_roots, script runtimes, upstreams, and loaded tools
    Doctor {
        #[arg(long)]
        home: Option<PathBuf>,
    },
    /// Manage or inspect tools
    Tools {
        #[command(subcommand)]
        action: ToolsCommands,
    },
    /// Manage background OS autostart service (launchd / systemd --user / Windows Task Scheduler)
    Service {
        #[command(subcommand)]
        action: ServiceCommands,
    },
    /// View recent tool call and capability authorization audit logs
    Logs {
        #[arg(long)]
        home: Option<PathBuf>,
        #[arg(long, default_value_t = 30)]
        limit: usize,
    },
}

#[derive(Subcommand)]
enum ToolsCommands {
    /// List all built-in and forged dynamic tools
    List {
        #[arg(long)]
        home: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum ServiceCommands {
    /// Install & activate user autostart service
    Install {
        #[arg(long)]
        home: Option<PathBuf>,
        #[arg(long)]
        port: Option<u16>,
        #[arg(long = "root")]
        roots: Vec<PathBuf>,
        #[arg(long)]
        dry_run: bool,
    },
    /// Uninstall user autostart service
    Uninstall {
        #[arg(long)]
        dry_run: bool,
    },
    /// Check user autostart service status
    Status {
        #[arg(long)]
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
                let ok = StdCommand::new(rt)
                    .arg("--version")
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false);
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
