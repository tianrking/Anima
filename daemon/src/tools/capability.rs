use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

use crate::grants::GrantKind;
use crate::registry::ToolDefinition;
use crate::tools::{ToolContext, ToolOutput};

pub fn definitions() -> Vec<ToolDefinition> {
    vec![ToolDefinition {
        name: "propose_capability".to_string(),
        description: "Propose a new capability expansion (add_root, mount_upstream, unmount_upstream, or forge_tool) for interactive human authorization in Anima Bridge. Activates live without restarting.".to_string(),
        input_schema: json!({
            "type": "object",
            "properties": {
                "kind": {
                    "type": "string",
                    "enum": ["add_root", "mount_upstream", "unmount_upstream", "forge_tool"],
                    "description": "Type of capability expansion to request."
                },
                "reason": {
                    "type": "string",
                    "description": "Clear user-facing explanation of why this capability is needed."
                },
                "path": { "type": "string", "description": "Directory path for kind='add_root'." },
                "name": { "type": "string", "description": "Upstream namespace or forged tool name." },
                "command": { "type": "string", "description": "Executable command for kind='mount_upstream'." },
                "args": { "type": "array", "items": { "type": "string" }, "description": "Command arguments for kind='mount_upstream'." },
                "env": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Optional environment variables for kind='mount_upstream'." },
                "description": { "type": "string", "description": "Tool description for kind='forge_tool'." },
                "runtime": { "type": "string", "enum": ["python3", "python", "bash", "sh", "pwsh", "powershell"], "description": "Script runtime for kind='forge_tool'." },
                "input_schema": { "type": "object", "description": "JSON Schema object for kind='forge_tool'." },
                "code": { "type": "string", "description": "Script source code for kind='forge_tool'." },
                "timeout_ms": { "type": "integer", "minimum": 100, "description": "Optional timeout in ms." }
            },
            "required": ["kind", "reason"],
            "additionalProperties": false
        }),
    }]
}

#[derive(Deserialize)]
struct ProposeCapabilityArgs {
    kind: String,
    reason: String,
    path: Option<String>,
    name: Option<String>,
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: HashMap<String, String>,
    description: Option<String>,
    runtime: Option<String>,
    input_schema: Option<Value>,
    code: Option<String>,
    timeout_ms: Option<u64>,
}

pub async fn propose_capability(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: ProposeCapabilityArgs =
        serde_json::from_value(args).context("invalid propose_capability arguments")?;

    let action = match params.kind.as_str() {
        "add_root" => {
            let path = params
                .path
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='add_root') requires 'path'")?;
            GrantKind::AddRoot { path }
        }
        "mount_upstream" => {
            let name = params
                .name
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='mount_upstream') requires 'name'")?;
            let command = params
                .command
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='mount_upstream') requires 'command'")?;
            GrantKind::MountUpstream {
                name,
                command,
                args: params.args,
                env: params.env,
                timeout_ms: params.timeout_ms,
            }
        }
        "unmount_upstream" => {
            let name = params
                .name
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='unmount_upstream') requires 'name'")?;
            GrantKind::UnmountUpstream { name }
        }
        "forge_tool" => {
            let name = params
                .name
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='forge_tool') requires 'name'")?;
            let description = params
                .description
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='forge_tool') requires 'description'")?;
            let runtime = params
                .runtime
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='forge_tool') requires 'runtime'")?;
            let input_schema = params
                .input_schema
                .context("propose_capability(kind='forge_tool') requires 'input_schema'")?;
            let code = params
                .code
                .filter(|s| !s.trim().is_empty())
                .context("propose_capability(kind='forge_tool') requires 'code'")?;
            GrantKind::ForgeTool {
                name,
                description,
                runtime,
                input_schema,
                code,
                timeout_ms: params.timeout_ms,
            }
        }
        other => anyhow::bail!("unsupported capability kind: '{other}'"),
    };

    let grant = ctx.grants.create_grant(ctx, action, params.reason)?;
    let body = json!({
        "status": "awaiting_user_approval",
        "grant_id": grant.id,
        "expires_at_epoch_ms": grant.expires_at_epoch_ms,
        "message": "Authorization request sent to Anima Bridge. Wait for user approval before proceeding."
    });
    Ok(ToolOutput::ok(serde_json::to_string_pretty(&body)?))
}
