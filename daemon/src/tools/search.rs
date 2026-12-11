use anyhow::{Context, Result};
use ignore::WalkBuilder;
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

use crate::registry::ToolDefinition;
use crate::tools::{ToolContext, ToolOutput};
use crate::util::truncate_head_tail;

pub fn definitions() -> Vec<ToolDefinition> {
    vec![
        ToolDefinition {
            name: "search_code".to_string(),
            description: "Fast .gitignore-aware regex/literal code search inside allowed_roots (powered by ignore + regex).".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string", "description": "Regex pattern (or literal text when literal=true)." },
                    "path": { "type": "string", "description": "Directory or file inside allowed_roots (defaults to primary root)." },
                    "literal": { "type": "boolean", "description": "Escape regex metacharacters and treat pattern as literal string (default false)." },
                    "case_insensitive": { "type": "boolean", "description": "Case-insensitive matching (default false)." },
                    "glob": { "type": "string", "description": "Optional filename/path glob filter such as '*.rs' or 'src/*.ts'." },
                    "max_results": { "type": "integer", "minimum": 1, "maximum": 500, "description": "Maximum matching lines to return (default 100, max 500)." },
                    "context_lines": { "type": "integer", "minimum": 0, "maximum": 5, "description": "Lines of context before/after each match (default 0)." }
                },
                "required": ["pattern"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "find_files".to_string(),
            description: "Find files inside allowed_roots respecting .gitignore with substring or glob matching.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Optional case-insensitive substring or '*'/ '?' glob matched against relative path." },
                    "path": { "type": "string", "description": "Search root inside allowed_roots (defaults to primary root)." },
                    "max_depth": { "type": "integer", "minimum": 1, "maximum": 20, "description": "Maximum traversal depth (default 10)." },
                    "max_results": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "Maximum files to return (default 200, max 1000)." }
                },
                "additionalProperties": false
            }),
        },
    ]
}

fn compile_glob(glob: &str) -> Result<Regex> {
    let mut rx = String::from("^");
    let has_slash = glob.contains('/');
    if !has_slash {
        rx.push_str("(?:.*/)?");
    }
    for ch in glob.chars() {
        match ch {
            '*' => rx.push_str(".*"),
            '?' => rx.push('.'),
            '.' | '+' | '(' | ')' | '|' | '^' | '$' | '[' | ']' | '{' | '}' | '\\' => {
                rx.push('\\');
                rx.push(ch);
            }
            c => rx.push(c),
        }
    }
    rx.push('$');
    Regex::new(&rx).context("invalid glob pattern")
}

fn is_path_within_sandbox(ctx: &ToolContext, path: &Path) -> bool {
    if let Ok(canon) = fs::canonicalize(path) {
        return ctx.sandbox.roots().iter().any(|r| canon.starts_with(r));
    }
    false
}

#[derive(Deserialize)]
struct SearchCodeArgs {
    pattern: String,
    path: Option<String>,
    #[serde(default)]
    literal: bool,
    #[serde(default)]
    case_insensitive: bool,
    glob: Option<String>,
    max_results: Option<usize>,
    context_lines: Option<usize>,
}

pub async fn search_code(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: SearchCodeArgs =
        serde_json::from_value(args).context("invalid search_code arguments")?;
    if params.pattern.is_empty() {
        return Ok(ToolOutput::err("pattern must not be empty"));
    }

    let raw_pattern = if params.literal {
        regex::escape(&params.pattern)
    } else {
        params.pattern.clone()
    };
    let re = RegexBuilder::new(&raw_pattern)
        .case_insensitive(params.case_insensitive)
        .build()
        .context("invalid regex pattern")?;

    let glob_re = match &params.glob {
        Some(g) if !g.trim().is_empty() => Some(compile_glob(g.trim())?),
        _ => None,
    };

    let target_raw = match params.path {
        Some(p) => p,
        None => ctx.sandbox.primary_root()?.to_string_lossy().to_string(),
    };
    let root = ctx.sandbox.resolve_existing(&target_raw)?;
    let max_results = params.max_results.unwrap_or(100).clamp(1, 500);
    let context_lines = params.context_lines.unwrap_or(0).min(5);

    let mut hits: Vec<String> = Vec::new();
    let mut files_searched: usize = 0;
    let mut truncated_hits = false;

    let walker = WalkBuilder::new(&root)
        .follow_links(false)
        .hidden(false)
        .require_git(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|e| e.file_name().to_str() != Some(".git"))
        .build();

    'walk: for entry in walker {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if !is_path_within_sandbox(ctx, path) {
            continue;
        }

        let rel = path
            .strip_prefix(&root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        if let Some(g) = &glob_re {
            let cmp = if rel.is_empty() {
                path.file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
            } else {
                rel.as_str()
            };
            if !g.is_match(cmp) {
                continue;
            }
        }

        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if bytes.iter().take(8192).any(|&b| b == 0) {
            continue;
        }
        let Ok(content) = String::from_utf8(bytes) else {
            continue;
        };

        files_searched += 1;
        let lines: Vec<&str> = content.lines().collect();
        let display_path = if rel.is_empty() {
            path.file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("file")
                .to_string()
        } else {
            rel
        };

        for (idx, line) in lines.iter().enumerate() {
            if !re.is_match(line) {
                continue;
            }
            if hits.len() >= max_results {
                truncated_hits = true;
                break 'walk;
            }

            if context_lines == 0 {
                hits.push(format!("{}:{}: {}", display_path, idx + 1, line));
            } else {
                let start = idx.saturating_sub(context_lines);
                let end = (idx + context_lines + 1).min(lines.len());
                let mut block = Vec::new();
                for j in start..end {
                    let marker = if j == idx { ':' } else { '-' };
                    block.push(format!("{}{}{}: {}", display_path, marker, j + 1, lines[j]));
                }
                hits.push(block.join("\n"));
                if end < lines.len() {
                    hits.push("--".to_string());
                }
            }
        }
    }

    let header = format!(
        "[search_code: '{}' | files searched: {} | matches: {}{}]\n",
        params.pattern,
        files_searched,
        hits.iter().filter(|h| *h != "--").count(),
        if truncated_hits { " (limit reached)" } else { "" }
    );
    let body = if hits.is_empty() {
        "(no matches)".to_string()
    } else {
        hits.join("\n")
    };
    let (bounded, _) = truncate_head_tail(&body, ctx.config.exec.max_output_bytes);
    Ok(ToolOutput::ok(format!("{header}{bounded}")))
}

#[derive(Deserialize)]
struct FindFilesArgs {
    query: Option<String>,
    path: Option<String>,
    max_depth: Option<usize>,
    max_results: Option<usize>,
}

pub async fn find_files(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: FindFilesArgs =
        serde_json::from_value(args).context("invalid find_files arguments")?;
    let target_raw = match params.path {
        Some(p) => p,
        None => ctx.sandbox.primary_root()?.to_string_lossy().to_string(),
    };
    let root = ctx.sandbox.resolve_existing(&target_raw)?;
    if !root.is_dir() {
        return Ok(ToolOutput::err(format!(
            "target is not a directory: {}",
            root.display()
        )));
    }

    let max_depth = params.max_depth.unwrap_or(10).clamp(1, 20);
    let max_results = params.max_results.unwrap_or(200).clamp(1, 1000);

    let query_trimmed = params
        .query
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let glob_re = match query_trimmed {
        Some(q) if q.contains('*') || q.contains('?') => Some(compile_glob(q)?),
        _ => None,
    };
    let substr_lower = query_trimmed
        .filter(|q| !q.contains('*') && !q.contains('?'))
        .map(str::to_lowercase);

    let mut matched: Vec<(String, u64)> = Vec::new();
    let walker = WalkBuilder::new(&root)
        .follow_links(false)
        .hidden(false)
        .max_depth(Some(max_depth))
        .require_git(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|e| e.file_name().to_str() != Some(".git"))
        .build();

    for entry in walker {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if !path.is_file() || !is_path_within_sandbox(ctx, path) {
            continue;
        }
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");

        if let Some(g) = &glob_re {
            if !g.is_match(&rel) {
                continue;
            }
        } else if let Some(sub) = &substr_lower {
            if !rel.to_lowercase().contains(sub) {
                continue;
            }
        }

        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        matched.push((rel, size));
    }

    matched.sort_by(|a, b| a.0.cmp(&b.0));
    let total = matched.len();
    let truncated = total > max_results;
    matched.truncate(max_results);

    let mut out = format!(
        "[find_files: {} | showing {} of {} files]\n",
        root.display(),
        matched.len(),
        total
    );
    for (rel, size) in matched {
        out.push_str(&format!("  {:>8}  {}\n", format_size(size), rel));
    }
    if truncated {
        out.push_str("... (more files omitted; narrow query or raise max_results)\n");
    }
    Ok(ToolOutput::ok(out))
}

fn format_size(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}
