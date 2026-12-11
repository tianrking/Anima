use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::config::{save_config, UpstreamConfig};
use crate::registry::schema::{validate_json_schema, validate_tool_name};
use crate::registry::ToolDefinition;
use crate::tools::forge::forge_tool;
use crate::tools::ToolContext;

const DEFAULT_GRANT_TTL_MS: u64 = 10 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GrantKind {
    AddRoot {
        path: String,
    },
    MountUpstream {
        name: String,
        command: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        env: HashMap<String, String>,
        #[serde(default)]
        timeout_ms: Option<u64>,
    },
    UnmountUpstream {
        name: String,
    },
    ForgeTool {
        name: String,
        description: String,
        runtime: String,
        input_schema: Value,
        code: String,
        #[serde(default)]
        timeout_ms: Option<u64>,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GrantStatus {
    Pending,
    Approved,
    Denied,
    Expired,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingGrant {
    pub id: String,
    pub created_at_epoch_ms: u64,
    pub expires_at_epoch_ms: u64,
    pub reason: String,
    pub action: GrantKind,
    pub status: GrantStatus,
}

#[derive(Debug, Clone)]
pub enum GrantEvent {
    Requested(PendingGrant),
    Resolved(PendingGrant),
}

#[derive(Debug, Clone, Serialize)]
pub struct GrantResolution {
    pub grant: PendingGrant,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added_root: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub activated_tools: Vec<ToolDefinition>,
    pub message: String,
}

#[derive(Clone)]
pub struct GrantManager {
    grants: Arc<RwLock<HashMap<String, PendingGrant>>>,
    tx: broadcast::Sender<GrantEvent>,
}

impl Default for GrantManager {
    fn default() -> Self {
        Self::new()
    }
}

impl GrantManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            grants: Arc::new(RwLock::new(HashMap::new())),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<GrantEvent> {
        self.tx.subscribe()
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn prune_expired_locked(map: &mut HashMap<String, PendingGrant>, now: u64) {
        for grant in map.values_mut() {
            if grant.status == GrantStatus::Pending && now > grant.expires_at_epoch_ms {
                grant.status = GrantStatus::Expired;
            }
        }
    }

    pub fn create_grant(
        &self,
        ctx: &ToolContext,
        action: GrantKind,
        reason: String,
    ) -> Result<PendingGrant> {
        if reason.trim().is_empty() {
            bail!("reason must not be empty when proposing a capability");
        }

        // Validate proposal upfront before queuing authorization
        match &action {
            GrantKind::AddRoot { path } => {
                let trimmed = path.trim();
                if trimmed.is_empty() || trimmed.contains('\0') {
                    bail!("invalid root path");
                }
                let expanded = crate::config::expand_tilde(std::path::Path::new(trimmed));
                let canon = std::fs::canonicalize(&expanded).map_err(|e| {
                    anyhow::anyhow!(
                        "proposed root '{}' does not exist or is inaccessible: {}",
                        expanded.display(),
                        e
                    )
                })?;
                if !canon.is_dir() {
                    bail!("proposed root '{}' is not a directory", canon.display());
                }
            }
            GrantKind::MountUpstream { name, command, .. } => {
                validate_tool_name(name)?;
                if command.trim().is_empty() {
                    bail!("upstream command must not be empty");
                }
            }
            GrantKind::UnmountUpstream { name } => {
                if name.trim().is_empty() {
                    bail!("upstream name must not be empty");
                }
            }
            GrantKind::ForgeTool {
                name,
                description,
                runtime,
                input_schema,
                code,
                ..
            } => {
                validate_tool_name(name)?;
                if ctx.registry.is_builtin(name) {
                    bail!("cannot forge tool '{}': shadows a built-in tool", name);
                }
                if description.trim().is_empty() {
                    bail!("forged tool description must not be empty");
                }
                if code.trim().is_empty() {
                    bail!("forged tool code must not be empty");
                }
                let allowed = {
                    let cfg = ctx.config.read().unwrap();
                    cfg.forge.allowed_runtimes.clone()
                };
                if !allowed.iter().any(|r| r == runtime) {
                    bail!("runtime '{}' is not in allowed_runtimes ({:?})", runtime, allowed);
                }
                validate_json_schema(input_schema)?;
            }
        }

        let now = Self::now_ms();
        let grant = PendingGrant {
            id: Uuid::new_v4().to_string(),
            created_at_epoch_ms: now,
            expires_at_epoch_ms: now + DEFAULT_GRANT_TTL_MS,
            reason: reason.trim().to_string(),
            action,
            status: GrantStatus::Pending,
        };

        {
            let mut guard = self.grants.write().unwrap();
            Self::prune_expired_locked(&mut guard, now);
            guard.insert(grant.id.clone(), grant.clone());
        }

        ctx.audit.record(
            "grant_requested",
            grant_target_label(&grant.action),
            None,
            None,
            Some(false),
            Some(grant.reason.clone()),
        );
        let _ = self.tx.send(GrantEvent::Requested(grant.clone()));
        Ok(grant)
    }

    pub fn list_pending(&self) -> Vec<PendingGrant> {
        let now = Self::now_ms();
        let mut guard = self.grants.write().unwrap();
        Self::prune_expired_locked(&mut guard, now);
        let mut list: Vec<PendingGrant> = guard
            .values()
            .filter(|g| g.status == GrantStatus::Pending)
            .cloned()
            .collect();
        list.sort_by_key(|g| g.created_at_epoch_ms);
        list
    }

    pub async fn approve(&self, id: &str, ctx: &ToolContext) -> Result<GrantResolution> {
        let mut grant = {
            let now = Self::now_ms();
            let mut guard = self.grants.write().unwrap();
            Self::prune_expired_locked(&mut guard, now);
            let entry = guard
                .get_mut(id)
                .ok_or_else(|| anyhow::anyhow!("grant '{id}' not found"))?;
            match entry.status {
                GrantStatus::Pending => {
                    entry.status = GrantStatus::Approved;
                    entry.clone()
                }
                other => bail!("grant '{id}' is already {:?}", other),
            }
        };

        let mut added_root: Option<String> = None;
        let mut activated_tools: Vec<ToolDefinition> = Vec::new();
        let mut message = String::new();

        let exec_res: Result<()> = match &grant.action {
            GrantKind::AddRoot { path } => {
                let canon = {
                    let mut sb = ctx.sandbox.write().unwrap();
                    sb.add_root(path)?
                };
                let canon_str = canon.to_string_lossy().to_string();
                {
                    let mut cfg = ctx.config.write().unwrap();
                    if !cfg.security.allowed_roots.iter().any(|r| r == &canon_str) {
                        cfg.security.allowed_roots.push(canon_str.clone());
                    }
                    save_config(&ctx.home_dir, &cfg)?;
                }
                added_root = Some(canon_str.clone());
                message = format!("Authorized and persisted allowed_root: {canon_str}");
                Ok(())
            }
            GrantKind::MountUpstream {
                name,
                command,
                args,
                env,
                timeout_ms,
            } => {
                let up_cfg = UpstreamConfig {
                    name: name.clone(),
                    command: command.clone(),
                    args: args.clone(),
                    env: env.clone(),
                    enabled: true,
                    timeout_ms: timeout_ms.unwrap_or(30_000),
                };
                let tools = ctx
                    .upstream_manager
                    .connect_one(&up_cfg, &ctx.registry)
                    .await?;
                {
                    let mut cfg = ctx.config.write().unwrap();
                    cfg.upstreams.retain(|u| u.name != *name);
                    cfg.upstreams.push(up_cfg);
                    save_config(&ctx.home_dir, &cfg)?;
                }
                message = format!(
                    "Mounted upstream MCP '{}' with {} tools",
                    name,
                    tools.len()
                );
                activated_tools = tools;
                Ok(())
            }
            GrantKind::UnmountUpstream { name } => {
                ctx.upstream_manager
                    .disconnect_one(name, &ctx.registry)
                    .await;
                {
                    let mut cfg = ctx.config.write().unwrap();
                    cfg.upstreams.retain(|u| u.name != *name);
                    save_config(&ctx.home_dir, &cfg)?;
                }
                message = format!("Unmounted upstream MCP '{name}'");
                Ok(())
            }
            GrantKind::ForgeTool {
                name,
                description,
                runtime,
                input_schema,
                code,
                timeout_ms,
            } => {
                let output = forge_tool(
                    ctx,
                    json!({
                        "name": name,
                        "description": description,
                        "runtime": runtime,
                        "input_schema": input_schema,
                        "code": code,
                        "timeout_ms": timeout_ms,
                    }),
                )
                .await?;
                if output.is_error {
                    Err(anyhow::anyhow!(output.text))
                } else {
                    if let Some(crate::registry::ToolLookup::Dynamic(dyn_tool)) =
                        ctx.registry.lookup(name)
                    {
                        activated_tools.push(dyn_tool.definition);
                    }
                    message = output.text;
                    Ok(())
                }
            }
        };

        if let Err(err) = exec_res {
            // Roll back status to Pending only if it failed? Mark Denied/error so caller sees failure cleanly.
            let mut guard = self.grants.write().unwrap();
            if let Some(entry) = guard.get_mut(id) {
                entry.status = GrantStatus::Denied;
                grant = entry.clone();
            }
            ctx.audit.record(
                "grant_failed",
                grant_target_label(&grant.action),
                None,
                None,
                Some(true),
                Some(err.to_string()),
            );
            let _ = self.tx.send(GrantEvent::Resolved(grant));
            return Err(err);
        }

        ctx.audit.record(
            "grant_approved",
            grant_target_label(&grant.action),
            None,
            None,
            Some(false),
            Some(message.clone()),
        );
        let _ = self.tx.send(GrantEvent::Resolved(grant.clone()));

        Ok(GrantResolution {
            grant,
            added_root,
            activated_tools,
            message,
        })
    }

    pub fn deny(&self, id: &str, ctx: &ToolContext) -> Result<PendingGrant> {
        let grant = {
            let now = Self::now_ms();
            let mut guard = self.grants.write().unwrap();
            Self::prune_expired_locked(&mut guard, now);
            let entry = guard
                .get_mut(id)
                .ok_or_else(|| anyhow::anyhow!("grant '{id}' not found"))?;
            match entry.status {
                GrantStatus::Pending => {
                    entry.status = GrantStatus::Denied;
                    entry.clone()
                }
                other => bail!("grant '{id}' is already {:?}", other),
            }
        };

        ctx.audit.record(
            "grant_denied",
            grant_target_label(&grant.action),
            None,
            None,
            Some(false),
            Some(grant.reason.clone()),
        );
        let _ = self.tx.send(GrantEvent::Resolved(grant.clone()));
        Ok(grant)
    }
}

fn grant_target_label(kind: &GrantKind) -> String {
    match kind {
        GrantKind::AddRoot { path } => format!("add_root:{path}"),
        GrantKind::MountUpstream { name, .. } => format!("mount_upstream:{name}"),
        GrantKind::UnmountUpstream { name } => format!("unmount_upstream:{name}"),
        GrantKind::ForgeTool { name, .. } => format!("forge_tool:{name}"),
    }
}
