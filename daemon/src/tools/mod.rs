pub mod exec;
pub mod forge;
pub mod fs;
pub mod search;

use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;

use crate::config::AnimaConfig;
use crate::registry::{ToolDefinition, ToolLookup, ToolRegistry};
use crate::sandbox::{CommandGuard, PathSandbox};
use crate::upstream::UpstreamManager;

#[derive(Debug, Clone)]
pub struct ToolOutput {
    pub text: String,
    pub is_error: bool,
}

impl ToolOutput {
    pub fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            is_error: false,
        }
    }

    pub fn err(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            is_error: true,
        }
    }
}

#[derive(Clone)]
pub struct ToolContext {
    pub config: Arc<AnimaConfig>,
    pub sandbox: Arc<PathSandbox>,
    pub command_guard: Arc<CommandGuard>,
    pub registry: ToolRegistry,
    pub tools_dir: PathBuf,
    pub upstream_manager: Arc<UpstreamManager>,
}

pub fn builtin_definitions() -> Vec<ToolDefinition> {
    let mut defs = Vec::new();
    defs.extend(fs::definitions());
    defs.extend(search::definitions());
    defs.extend(exec::definitions());
    defs.extend(forge::definitions());
    defs
}

pub async fn dispatch_tool_call(
    ctx: &ToolContext,
    name: &str,
    arguments: Value,
) -> anyhow::Result<ToolOutput> {
    let lookup = ctx
        .registry
        .lookup(name)
        .ok_or_else(|| anyhow::anyhow!("unknown tool: {name}"))?;

    match lookup {
        ToolLookup::Builtin(_) => match name {
            "read_file" => fs::read_file(ctx, arguments).await,
            "write_file" => fs::write_file(ctx, arguments).await,
            "edit_file" => fs::edit_file(ctx, arguments).await,
            "list_dir" => fs::list_dir(ctx, arguments).await,
            "move_file" => fs::move_file(ctx, arguments).await,
            "delete_file" => fs::delete_file(ctx, arguments).await,
            "search_code" => search::search_code(ctx, arguments).await,
            "find_files" => search::find_files(ctx, arguments).await,
            "exec_command" => exec::exec_command(ctx, arguments).await,
            "forge_tool" => forge::forge_tool(ctx, arguments).await,
            "unforge_tool" => forge::unforge_tool(ctx, arguments).await,
            "list_forged_tools" => forge::list_forged_tools(ctx, arguments).await,
            _ => anyhow::bail!("unhandled built-in tool: {name}"),
        },
        ToolLookup::Dynamic(tool) => forge::execute_dynamic_tool(ctx, &tool, arguments).await,
        ToolLookup::Upstream(u) => {
            ctx.upstream_manager
                .call_tool(&u.upstream_name, &u.original_name, arguments)
                .await
        }
    }
}
