use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::Duration;

use crate::registry::schema::{validate_json_schema, validate_tool_name, ForgedManifest};
use crate::registry::{DynamicTool, ToolDefinition};
use crate::tools::exec::run_command_with_pgroup;
use crate::tools::{ToolContext, ToolOutput};
use crate::util::{atomic_write, atomic_write_executable};

pub fn definitions() -> Vec<ToolDefinition> {
    vec![
        ToolDefinition {
            name: "forge_tool".to_string(),
            description: "Create or update a persistent hot-reloaded MCP tool (script + .toml manifest in ~/.anima/tools/). Arguments JSON is passed on stdin and stdout is returned.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Tool name (^[a-zA-Z][a-zA-Z0-9_-]{0,63}$). Cannot shadow built-in tools." },
                    "description": { "type": "string", "description": "Clear description of what the forged tool does." },
                    "input_schema": { "type": "object", "description": "JSON Schema object for tool parameters (must have type='object')." },
                    "runtime": { "type": "string", "enum": ["python3", "python", "bash", "sh", "pwsh", "powershell"], "description": "Script interpreter runtime." },
                    "code": { "type": "string", "description": "Script source code. Reads JSON args from sys.stdin/cat and writes result to stdout." },
                    "timeout_ms": { "type": "integer", "minimum": 100, "description": "Optional per-tool execution timeout in milliseconds." }
                },
                "required": ["name", "description", "input_schema", "runtime", "code"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "unforge_tool".to_string(),
            description: "Remove a forged dynamic tool and its manifest/script from ~/.anima/tools/.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Name of the forged tool to uninstall." }
                },
                "required": ["name"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "list_forged_tools".to_string(),
            description: "List all currently loaded dynamic forged tools, optionally including their source code.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "include_code": { "type": "boolean", "description": "Include script source code in output (default false)." }
                },
                "additionalProperties": false
            }),
        },
    ]
}

#[derive(Deserialize)]
struct ForgeToolArgs {
    name: String,
    description: String,
    input_schema: Value,
    runtime: String,
    code: String,
    timeout_ms: Option<u64>,
}

pub async fn forge_tool(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: ForgeToolArgs =
        serde_json::from_value(args).context("invalid forge_tool arguments")?;
    validate_tool_name(&params.name)?;

    if ctx.registry.is_builtin(&params.name) {
        return Ok(ToolOutput::err(format!(
            "cannot forge tool '{}': shadows a built-in tool",
            params.name
        )));
    }
    if params.description.trim().is_empty() {
        return Ok(ToolOutput::err("description must not be empty"));
    }
    let forge_cfg = ctx.config_snapshot().forge;
    if !forge_cfg
        .allowed_runtimes
        .iter()
        .any(|r| r == &params.runtime)
    {
        return Ok(ToolOutput::err(format!(
            "runtime '{}' is not allowed (allowed: {:?})",
            params.runtime, forge_cfg.allowed_runtimes
        )));
    }
    validate_json_schema(&params.input_schema)?;

    let ext = match params.runtime.as_str() {
        "python3" | "python" => "py",
        "bash" | "sh" => "sh",
        "pwsh" | "powershell" => "ps1",
        _ => "txt",
    };
    let entrypoint = format!("{}.{}", params.name, ext);
    let script_path = ctx.tools_dir.join(&entrypoint);
    let manifest_path = ctx.tools_dir.join(format!("{}.toml", params.name));

    fs::create_dir_all(&ctx.tools_dir)?;

    // Write script first so watcher never observes a manifest without its entrypoint.
    let mut script_body = params.code.clone();
    if !script_body.ends_with('\n') {
        script_body.push('\n');
    }
    atomic_write_executable(&script_path, script_body.as_bytes())
        .with_context(|| format!("failed to write forged script {}", script_path.display()))?;

    // TOML cannot represent JSON `null`; fall back to `input_schema_json` if TOML serialization fails.
    let (toml_schema, json_schema_fallback) = match toml::Value::try_from(&params.input_schema) {
        Ok(tv) => match toml::to_string(&tv) {
            Ok(_) => (Some(tv), None),
            Err(_) => (None, Some(serde_json::to_string(&params.input_schema)?)),
        },
        Err(_) => (None, Some(serde_json::to_string(&params.input_schema)?)),
    };

    let manifest = ForgedManifest {
        name: params.name.clone(),
        description: params.description.clone(),
        runtime: params.runtime.clone(),
        entrypoint: entrypoint.clone(),
        timeout_ms: params.timeout_ms,
        input_schema: toml_schema,
        input_schema_json: json_schema_fallback,
    };

    let rendered_toml = toml::to_string_pretty(&manifest)
        .context("failed to serialize forged tool manifest to TOML")?;
    atomic_write(&manifest_path, rendered_toml.as_bytes()).with_context(|| {
        format!(
            "failed to write forged manifest {}",
            manifest_path.display()
        )
    })?;

    let summary = ctx.registry.reload_from_dir(
        &ctx.tools_dir,
        &ctx.config_snapshot().forge.allowed_runtimes,
    );

    if !summary.errors.is_empty() && ctx.registry.lookup(&params.name).is_none() {
        return Ok(ToolOutput::err(format!(
            "forged files written but failed validation: {}",
            summary.errors.join("; ")
        )));
    }

    Ok(ToolOutput::ok(format!(
        "Forged tool '{}' (runtime={}, manifest={}, script={}). Total dynamic tools: {}.",
        params.name,
        params.runtime,
        manifest_path.display(),
        script_path.display(),
        summary.loaded
    )))
}

#[derive(Deserialize)]
struct UnforgeToolArgs {
    name: String,
}

pub async fn unforge_tool(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: UnforgeToolArgs =
        serde_json::from_value(args).context("invalid unforge_tool arguments")?;
    validate_tool_name(&params.name)?;

    if ctx.registry.is_builtin(&params.name) {
        return Ok(ToolOutput::err(format!(
            "cannot unforge built-in tool '{}'",
            params.name
        )));
    }

    let manifest_path = ctx.tools_dir.join(format!("{}.toml", params.name));
    let existing_entrypoint = ctx
        .registry
        .list_dynamic()
        .into_iter()
        .find(|d| d.definition.name == params.name)
        .map(|d| d.script_path);

    let mut removed_any = false;
    if manifest_path.exists() {
        fs::remove_file(&manifest_path)?;
        removed_any = true;
    }

    if let Some(script) = existing_entrypoint {
        if script.starts_with(&ctx.tools_dir) && script.exists() {
            let _ = fs::remove_file(script);
        }
    } else {
        for ext in ["py", "sh", "txt"] {
            let candidate = ctx.tools_dir.join(format!("{}.{}", params.name, ext));
            if candidate.exists() {
                let _ = fs::remove_file(candidate);
                removed_any = true;
            }
        }
    }

    let summary = ctx.registry.reload_from_dir(
        &ctx.tools_dir,
        &ctx.config_snapshot().forge.allowed_runtimes,
    );

    if !removed_any {
        return Ok(ToolOutput::err(format!(
            "forged tool '{}' not found in {}",
            params.name,
            ctx.tools_dir.display()
        )));
    }

    Ok(ToolOutput::ok(format!(
        "Unforged tool '{}'. Remaining dynamic tools: {}.",
        params.name, summary.loaded
    )))
}

#[derive(Deserialize)]
struct ListForgedArgs {
    #[serde(default)]
    include_code: bool,
}

pub async fn list_forged_tools(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: ListForgedArgs = serde_json::from_value(args).unwrap_or(ListForgedArgs {
        include_code: false,
    });
    let items = ctx.registry.list_dynamic();
    let payload: Vec<Value> = items
        .into_iter()
        .map(|d| {
            let mut obj = json!({
                "name": d.definition.name,
                "description": d.definition.description,
                "runtime": d.runtime,
                "entrypoint": d.script_path.file_name().and_then(|s| s.to_str()).unwrap_or(""),
                "timeout_ms": d.timeout_ms,
                "input_schema": d.definition.input_schema,
            });
            if params.include_code {
                let code = fs::read_to_string(&d.script_path).unwrap_or_default();
                obj["code"] = Value::String(code);
            }
            obj
        })
        .collect();

    Ok(ToolOutput::ok(serde_json::to_string_pretty(&payload)?))
}

pub async fn execute_dynamic_tool(
    ctx: &ToolContext,
    tool: &DynamicTool,
    arguments: Value,
) -> Result<ToolOutput> {
    let cwd = ctx.primary_root().unwrap_or_else(|_| ctx.tools_dir.clone());

    let cfg = ctx.config_snapshot();
    let timeout_ms = tool
        .timeout_ms
        .unwrap_or(cfg.forge.default_timeout_ms)
        .clamp(100, cfg.forge.max_timeout_ms);

    let payload = serde_json::to_vec(&arguments)?;
    let (program, script_args) = resolve_runtime_invocation(&tool.runtime, &tool.script_path);
    let mut env = std::collections::HashMap::new();
    env.insert("ANIMA_TOOL_NAME".to_string(), tool.definition.name.clone());
    env.insert(
        "ANIMA_TOOLS_DIR".to_string(),
        ctx.tools_dir.to_string_lossy().to_string(),
    );

    let res = run_command_with_pgroup(
        &program,
        Some(&script_args),
        &cwd,
        Some(&env),
        Some(&payload),
        Duration::from_millis(timeout_ms),
        cfg.exec.max_output_bytes,
    )
    .await?;

    if res.timed_out {
        return Ok(ToolOutput::err(format!(
            "forged tool '{}' timed out after {}ms (process group killed)\n{}",
            tool.definition.name, timeout_ms, res.stderr
        )));
    }

    if res.exit_code != Some(0) {
        let mut msg = format!(
            "forged tool '{}' exited with code {:?}",
            tool.definition.name, res.exit_code
        );
        if !res.stderr.is_empty() {
            msg.push_str("\n--- stderr ---\n");
            msg.push_str(&res.stderr);
        }
        if !res.stdout.is_empty() {
            msg.push_str("\n--- stdout ---\n");
            msg.push_str(&res.stdout);
        }
        return Ok(ToolOutput::err(msg));
    }

    if res.stdout.is_empty() && !res.stderr.is_empty() {
        return Ok(ToolOutput::ok(res.stderr));
    }
    Ok(ToolOutput::ok(res.stdout))
}

/// Confirms a candidate really is a Python interpreter.
///
/// A zero exit status is not enough on Windows: `python3.exe` is usually the
/// Microsoft Store *App Execution Alias* stub, which is not Python at all and
/// can succeed while printing an install advert. Require the version banner,
/// which Python 3 writes to stdout (and Python 2 to stderr).
///
/// `--version` is also passed to the `py` launcher deliberately — probing bare
/// `py -3` would start an interactive interpreter and block on stdin.
pub fn probe_python(cmd: &str, args: &[&str]) -> bool {
    std::process::Command::new(cmd)
        .args(args)
        .arg("--version")
        .output()
        .map(|out| {
            out.status.success()
                && (String::from_utf8_lossy(&out.stdout)
                    .trim_start()
                    .starts_with("Python ")
                    || String::from_utf8_lossy(&out.stderr)
                        .trim_start()
                        .starts_with("Python "))
        })
        .unwrap_or(false)
}

/// Reports whether a configured forge runtime is actually usable on this host.
/// Python candidates go through the stricter banner check; everything else only
/// has to answer `--version` successfully.
pub fn probe_runtime(runtime: &str) -> bool {
    match runtime {
        "python3" | "python" | "py" => probe_python(runtime, &[]),
        other => std::process::Command::new(other)
            .arg("--version")
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false),
    }
}

#[cfg(windows)]
fn resolve_windows_python_program() -> (&'static str, Option<&'static str>) {
    static WIN_PY: std::sync::OnceLock<(&'static str, Option<&'static str>)> =
        std::sync::OnceLock::new();
    *WIN_PY.get_or_init(|| {
        if probe_python("python3", &[]) {
            ("python3", None)
        } else if probe_python("python", &[]) {
            ("python", None)
        } else if probe_python("py", &["-3"]) {
            ("py", Some("-3"))
        } else {
            ("python", None)
        }
    })
}

/// Resolves executable name and CLI flags for a forged runtime across Unix and Windows.
pub fn resolve_runtime_invocation(runtime: &str, script_path: &Path) -> (String, Vec<String>) {
    let script = script_path.to_string_lossy().to_string();
    match runtime {
        "pwsh" | "powershell" => (
            runtime.to_string(),
            vec![
                "-NoProfile".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-File".to_string(),
                script,
            ],
        ),
        "python3" | "python" => {
            #[cfg(windows)]
            {
                let (prog, extra_arg) = resolve_windows_python_program();
                let mut args = Vec::new();
                if let Some(flag) = extra_arg {
                    args.push(flag.to_string());
                }
                args.push(script);
                (prog.to_string(), args)
            }
            #[cfg(not(windows))]
            {
                (runtime.to_string(), vec![script])
            }
        }
        other => (other.to_string(), vec![script]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_pwsh_and_standard_runtime_invocations() {
        let script = Path::new("/tmp/check_env.ps1");
        let (prog, args) = resolve_runtime_invocation("pwsh", script);
        assert_eq!(prog, "pwsh");
        assert_eq!(
            args,
            vec![
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                "/tmp/check_env.ps1"
            ]
        );

        let (sh_prog, sh_args) = resolve_runtime_invocation("bash", Path::new("/tmp/run.sh"));
        assert_eq!(sh_prog, "bash");
        assert_eq!(sh_args, vec!["/tmp/run.sh"]);
    }
}
