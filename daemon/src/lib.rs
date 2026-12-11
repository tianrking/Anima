pub mod config;
pub mod mcp;
pub mod registry;
pub mod sandbox;
pub mod service;
pub mod tools;
pub mod upstream;
pub mod util;

use anyhow::Result;
use std::path::Path;
use std::sync::Arc;
use tokio::task::JoinHandle;

use config::{tools_dir_path, AnimaConfig};
use mcp::{build_router, GatewayState, McpDispatcher};
use registry::{spawn_tools_watcher, ToolRegistry};
use sandbox::{CommandGuard, PathSandbox};
use tools::{builtin_definitions, ToolContext};
use upstream::UpstreamManager;

pub struct DaemonRuntime {
    pub config: Arc<AnimaConfig>,
    pub registry: ToolRegistry,
    pub state: GatewayState,
    pub router: axum::Router,
    pub watcher_handle: JoinHandle<()>,
    pub upstream_manager: Arc<UpstreamManager>,
}

pub fn build_runtime(home: &Path, config: AnimaConfig, watch_tools: bool) -> Result<DaemonRuntime> {
    let tools_dir = tools_dir_path(home);
    std::fs::create_dir_all(&tools_dir)?;

    let config = Arc::new(config);
    let sandbox = Arc::new(PathSandbox::new(&config.security.allowed_roots)?);
    let command_guard = Arc::new(CommandGuard::new(&config.security.blocked_command_patterns)?);
    let registry = ToolRegistry::new(builtin_definitions());
    let upstream_manager = Arc::new(UpstreamManager::new());

    let summary = registry.reload_from_dir(&tools_dir, &config.forge.allowed_runtimes);
    if !summary.errors.is_empty() {
        for err in &summary.errors {
            tracing::warn!("tool load warning: {err}");
        }
    }

    let watcher_handle = if watch_tools {
        spawn_tools_watcher(
            tools_dir.clone(),
            config.forge.allowed_runtimes.clone(),
            registry.clone(),
        )?
    } else {
        tokio::spawn(async {})
    };

    let ctx = ToolContext {
        config: config.clone(),
        sandbox,
        command_guard,
        registry: registry.clone(),
        tools_dir,
        upstream_manager: upstream_manager.clone(),
    };

    let dispatcher = McpDispatcher::new(ctx);
    let state = GatewayState::new(config.clone(), dispatcher, registry.clone());
    let router = build_router(state.clone());

    Ok(DaemonRuntime {
        config,
        registry,
        state,
        router,
        watcher_handle,
        upstream_manager,
    })
}
