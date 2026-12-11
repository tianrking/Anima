use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use tokio::sync::broadcast;

use super::schema::{ForgedManifest, ToolDefinition};

#[derive(Debug, Clone, PartialEq)]
pub struct DynamicTool {
    pub definition: ToolDefinition,
    pub runtime: String,
    pub script_path: PathBuf,
    pub manifest_path: PathBuf,
    pub timeout_ms: Option<u64>,
    pub fingerprint: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpstreamTool {
    pub definition: ToolDefinition,
    pub upstream_name: String,
    pub original_name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetailedToolInfo {
    #[serde(flatten)]
    pub definition: ToolDefinition,
    pub origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entrypoint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Debug, Clone)]
pub enum RegistryEvent {
    ToolsChanged,
}

#[derive(Debug, Clone, Default)]
pub struct ReloadSummary {
    pub loaded: usize,
    pub errors: Vec<String>,
    pub changed: bool,
}

pub enum ToolLookup {
    Builtin(ToolDefinition),
    Dynamic(DynamicTool),
    Upstream(UpstreamTool),
}

#[derive(Default)]
struct RegistryState {
    builtin: BTreeMap<String, ToolDefinition>,
    dynamic: BTreeMap<String, DynamicTool>,
    upstream: BTreeMap<String, UpstreamTool>,
    /// Tracks which tool name came from which manifest filename, so invalid edits preserve old state.
    by_manifest: HashMap<String, DynamicTool>,
}

#[derive(Clone)]
pub struct ToolRegistry {
    state: Arc<RwLock<RegistryState>>,
    tx: broadcast::Sender<RegistryEvent>,
}

impl ToolRegistry {
    pub fn new(builtin_tools: Vec<ToolDefinition>) -> Self {
        let mut builtin = BTreeMap::new();
        for tool in builtin_tools {
            builtin.insert(tool.name.clone(), tool);
        }
        let (tx, _) = broadcast::channel(64);
        Self {
            state: Arc::new(RwLock::new(RegistryState {
                builtin,
                dynamic: BTreeMap::new(),
                upstream: BTreeMap::new(),
                by_manifest: HashMap::new(),
            })),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<RegistryEvent> {
        self.tx.subscribe()
    }

    pub fn builtin_names(&self) -> HashSet<String> {
        let guard = self.state.read().unwrap();
        guard.builtin.keys().cloned().collect()
    }

    pub fn is_builtin(&self, name: &str) -> bool {
        let guard = self.state.read().unwrap();
        guard.builtin.contains_key(name)
    }

    pub fn list_definitions(&self) -> Vec<ToolDefinition> {
        let guard = self.state.read().unwrap();
        let mut list: Vec<ToolDefinition> = guard.builtin.values().cloned().collect();
        list.extend(guard.dynamic.values().map(|d| d.definition.clone()));
        list.extend(guard.upstream.values().map(|u| u.definition.clone()));
        list
    }

    pub fn list_detailed(&self, include_code: bool) -> Vec<DetailedToolInfo> {
        let guard = self.state.read().unwrap();
        let mut out = Vec::new();
        for def in guard.builtin.values() {
            out.push(DetailedToolInfo {
                definition: def.clone(),
                origin: "builtin".to_string(),
                runtime: None,
                upstream_name: None,
                entrypoint: None,
                code: None,
            });
        }
        for d in guard.dynamic.values() {
            let entrypoint = d
                .script_path
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string());
            let code = if include_code {
                fs::read_to_string(&d.script_path).ok()
            } else {
                None
            };
            out.push(DetailedToolInfo {
                definition: d.definition.clone(),
                origin: "forged".to_string(),
                runtime: Some(d.runtime.clone()),
                upstream_name: None,
                entrypoint,
                code,
            });
        }
        for u in guard.upstream.values() {
            out.push(DetailedToolInfo {
                definition: u.definition.clone(),
                origin: "upstream".to_string(),
                runtime: None,
                upstream_name: Some(u.upstream_name.clone()),
                entrypoint: None,
                code: None,
            });
        }
        out
    }

    pub fn list_dynamic(&self) -> Vec<DynamicTool> {
        let guard = self.state.read().unwrap();
        guard.dynamic.values().cloned().collect()
    }

    pub fn counts(&self) -> (usize, usize) {
        let guard = self.state.read().unwrap();
        (guard.builtin.len(), guard.dynamic.len())
    }

    pub fn counts_detailed(&self) -> (usize, usize, usize) {
        let guard = self.state.read().unwrap();
        (
            guard.builtin.len(),
            guard.dynamic.len(),
            guard.upstream.len(),
        )
    }

    pub fn lookup(&self, name: &str) -> Option<ToolLookup> {
        let guard = self.state.read().unwrap();
        if let Some(b) = guard.builtin.get(name) {
            return Some(ToolLookup::Builtin(b.clone()));
        }
        if let Some(d) = guard.dynamic.get(name) {
            return Some(ToolLookup::Dynamic(d.clone()));
        }
        if let Some(u) = guard.upstream.get(name) {
            return Some(ToolLookup::Upstream(u.clone()));
        }
        None
    }

    /// Replaces all registered tools belonging to `upstream_name` and broadcasts
    /// `RegistryEvent::ToolsChanged` if the set changed.
    pub fn set_upstream_tools(&self, upstream_name: &str, tools: Vec<UpstreamTool>) -> bool {
        let changed = {
            let mut guard = self.state.write().unwrap();
            let prev: BTreeMap<String, UpstreamTool> = guard
                .upstream
                .iter()
                .filter(|(_, u)| u.upstream_name == upstream_name)
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();

            guard
                .upstream
                .retain(|_, u| u.upstream_name != upstream_name);

            let mut next_slice: BTreeMap<String, UpstreamTool> = BTreeMap::new();
            for tool in tools {
                if guard.builtin.contains_key(&tool.definition.name)
                    || guard.dynamic.contains_key(&tool.definition.name)
                {
                    tracing::warn!(
                        "skipping upstream tool '{}' from '{}' due to name collision",
                        tool.definition.name,
                        upstream_name
                    );
                    continue;
                }
                next_slice.insert(tool.definition.name.clone(), tool.clone());
                guard.upstream.insert(tool.definition.name.clone(), tool);
            }

            prev != next_slice
        };

        if changed {
            let _ = self.tx.send(RegistryEvent::ToolsChanged);
        }
        changed
    }

    /// Scans `tools_dir` for `*.toml` manifests, validates them, preserves previous valid
    /// entries on parse/validation errors, and broadcasts `ToolsChanged` if the dynamic set changed.
    pub fn reload_from_dir(&self, tools_dir: &Path, allowed_runtimes: &[String]) -> ReloadSummary {
        if let Err(err) = fs::create_dir_all(tools_dir) {
            tracing::error!("failed to ensure tools_dir {}: {}", tools_dir.display(), err);
            return ReloadSummary {
                loaded: 0,
                errors: vec![err.to_string()],
                changed: false,
            };
        }

        let (builtin_names, prev_by_manifest, prev_fingerprints) = {
            let guard = self.state.read().unwrap();
            let bnames: HashSet<String> = guard.builtin.keys().cloned().collect();
            let prev_map = guard.by_manifest.clone();
            let fps: BTreeMap<String, String> = guard
                .dynamic
                .iter()
                .map(|(k, v)| (k.clone(), v.fingerprint.clone()))
                .collect();
            (bnames, prev_map, fps)
        };

        let mut next_by_manifest: HashMap<String, DynamicTool> = HashMap::new();
        let mut next_dynamic: BTreeMap<String, DynamicTool> = BTreeMap::new();
        let mut errors: Vec<String> = Vec::new();

        let entries = match fs::read_dir(tools_dir) {
            Ok(rd) => rd,
            Err(err) => {
                tracing::error!("failed to read tools_dir {}: {}", tools_dir.display(), err);
                return ReloadSummary {
                    loaded: prev_fingerprints.len(),
                    errors: vec![err.to_string()],
                    changed: false,
                };
            }
        };

        let mut toml_files: Vec<PathBuf> = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            let fname = entry.file_name().to_string_lossy().to_string();
            if fname.starts_with('.') || fname.ends_with(".tmp") {
                continue;
            }
            if path.is_file() && path.extension().and_then(|s| s.to_str()) == Some("toml") {
                toml_files.push(path);
            }
        }
        toml_files.sort();

        for manifest_path in toml_files {
            let fname = manifest_path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();

            let parsed = (|| -> anyhow::Result<DynamicTool> {
                let raw = fs::read_to_string(&manifest_path)?;
                let manifest: ForgedManifest = toml::from_str(&raw)?;
                let (definition, script_path) =
                    manifest.validate(tools_dir, allowed_runtimes, &builtin_names)?;
                let script_raw = fs::read(&script_path).unwrap_or_default();
                let fingerprint = format!(
                    "{}:{}:{}:{}:{}",
                    manifest.name,
                    manifest.runtime,
                    raw,
                    script_raw.len(),
                    simple_fnv1a(&script_raw)
                );
                Ok(DynamicTool {
                    definition,
                    runtime: manifest.runtime,
                    script_path,
                    manifest_path: manifest_path.clone(),
                    timeout_ms: manifest.timeout_ms,
                    fingerprint,
                })
            })();

            match parsed {
                Ok(tool) => {
                    let name = tool.definition.name.clone();
                    if next_dynamic.contains_key(&name) {
                        let msg = format!(
                            "duplicate forged tool name '{}' in {}; ignoring duplicate",
                            name,
                            manifest_path.display()
                        );
                        tracing::warn!("{msg}");
                        errors.push(msg);
                        continue;
                    }
                    next_by_manifest.insert(fname, tool.clone());
                    next_dynamic.insert(name, tool);
                }
                Err(err) => {
                    let msg = format!(
                        "invalid tool manifest {}: {}",
                        manifest_path.display(),
                        err
                    );
                    tracing::warn!("{msg}");
                    errors.push(msg);

                    // Preserve the previous valid definition if one existed for this manifest file.
                    if let Some(prev_tool) = prev_by_manifest.get(&fname) {
                        let name = prev_tool.definition.name.clone();
                        if !next_dynamic.contains_key(&name) {
                            tracing::info!(
                                "preserving previously valid tool '{}' after invalid reload of {}",
                                name,
                                fname
                            );
                            next_by_manifest.insert(fname, prev_tool.clone());
                            next_dynamic.insert(name, prev_tool.clone());
                        }
                    }
                }
            }
        }

        let next_fingerprints: BTreeMap<String, String> = next_dynamic
            .iter()
            .map(|(k, v)| (k.clone(), v.fingerprint.clone()))
            .collect();
        let changed = next_fingerprints != prev_fingerprints;
        let loaded = next_dynamic.len();

        {
            let mut guard = self.state.write().unwrap();
            guard.dynamic = next_dynamic;
            guard.by_manifest = next_by_manifest;
        }

        if changed {
            let _ = self.tx.send(RegistryEvent::ToolsChanged);
        }

        ReloadSummary {
            loaded,
            errors,
            changed,
        }
    }
}

fn simple_fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}
