use anyhow::{bail, Context, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    #[serde(rename = "inputSchema")]
    pub input_schema: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgedManifest {
    pub name: String,
    pub description: String,
    pub runtime: String,
    pub entrypoint: String,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub input_schema: Option<toml::Value>,
    #[serde(default)]
    pub input_schema_json: Option<String>,
}

pub fn validate_tool_name(name: &str) -> Result<()> {
    static NAME_RE: OnceLock<Regex> = OnceLock::new();
    let re = NAME_RE.get_or_init(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9_-]{0,63}$").unwrap());
    if !re.is_match(name) {
        bail!(
            "invalid tool name '{name}': must match ^[a-zA-Z][a-zA-Z0-9_-]{{0,63}}$"
        );
    }
    Ok(())
}

pub fn is_safe_flat_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && Path::new(name)
            .file_name()
            .and_then(|s| s.to_str())
            == Some(name)
}

pub fn validate_json_schema(schema: &Value) -> Result<()> {
    let obj = schema
        .as_object()
        .ok_or_else(|| anyhow::anyhow!("input_schema must be a JSON object"))?;

    match obj.get("type").and_then(|v| v.as_str()) {
        Some("object") => {}
        Some(other) => bail!("input_schema.type must be 'object', got '{other}'"),
        None => bail!("input_schema.type is required and must be 'object'"),
    }

    if let Some(props) = obj.get("properties") {
        if !props.is_object() {
            bail!("input_schema.properties must be an object");
        }
    }

    if let Some(req) = obj.get("required") {
        let arr = req
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("input_schema.required must be an array of strings"))?;
        for item in arr {
            if !item.is_string() {
                bail!("input_schema.required must contain only strings");
            }
        }
    }

    Ok(())
}

impl ForgedManifest {
    pub fn resolve_input_schema(&self) -> Result<Value> {
        if let Some(json_str) = &self.input_schema_json {
            let parsed: Value = serde_json::from_str(json_str)
                .context("failed to parse input_schema_json as JSON")?;
            validate_json_schema(&parsed)?;
            return Ok(parsed);
        }
        if let Some(toml_val) = &self.input_schema {
            let parsed = serde_json::to_value(toml_val)
                .context("failed to convert TOML input_schema to JSON")?;
            validate_json_schema(&parsed)?;
            return Ok(parsed);
        }
        bail!("manifest must define either input_schema or input_schema_json")
    }

    pub fn validate(
        &self,
        tools_dir: &Path,
        allowed_runtimes: &[String],
        builtin_names: &HashSet<String>,
    ) -> Result<(ToolDefinition, PathBuf)> {
        validate_tool_name(&self.name)?;
        if builtin_names.contains(&self.name) {
            bail!("forged tool '{}' cannot shadow a built-in tool", self.name);
        }
        if self.description.trim().is_empty() {
            bail!("forged tool '{}' must have a non-empty description", self.name);
        }
        if !allowed_runtimes.iter().any(|r| r == &self.runtime) {
            bail!(
                "forged tool '{}' runtime '{}' is not in allowed_runtimes ({:?})",
                self.name,
                self.runtime,
                allowed_runtimes
            );
        }
        if !is_safe_flat_filename(&self.entrypoint) {
            bail!(
                "forged tool '{}' has unsafe entrypoint '{}'",
                self.name,
                self.entrypoint
            );
        }

        let script_path = tools_dir.join(&self.entrypoint);
        if !script_path.is_file() {
            bail!(
                "forged tool '{}' entrypoint script not found: {}",
                self.name,
                script_path.display()
            );
        }

        let schema = self.resolve_input_schema()?;
        let definition = ToolDefinition {
            name: self.name.clone(),
            description: self.description.clone(),
            input_schema: schema,
        };
        Ok((definition, script_path))
    }
}
