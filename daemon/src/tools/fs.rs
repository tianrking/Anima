use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use similar::TextDiff;
use std::fs;
use std::io::Read;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

use crate::registry::ToolDefinition;
use crate::tools::{ToolAttachment, ToolContext, ToolOutput};
use crate::util::{atomic_write, portable_rel_path, truncate_head_tail};

pub fn definitions() -> Vec<ToolDefinition> {
    vec![
        ToolDefinition {
            name: "attach_file".to_string(),
            description: "Prepare any local file inside allowed_roots as an attachment for the current web AI conversation. Requires explicit user approval; max 8 MiB; site upload restrictions still apply. Use find_files first when the location is unknown.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Existing file path, absolute or relative to primary allowed root." }
                },
                "required": ["path"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "read_file".to_string(),
            description: "Read a text file inside allowed_roots with optional 1-based line slicing and byte limit.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "File path (absolute or relative to primary allowed root)." },
                    "start_line": { "type": "integer", "minimum": 1, "description": "Optional 1-based start line." },
                    "end_line": { "type": "integer", "minimum": 1, "description": "Optional 1-based inclusive end line." },
                    "max_bytes": { "type": "integer", "minimum": 64, "description": "Maximum UTF-8 bytes to return (default 65536)." }
                },
                "required": ["path"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "write_file".to_string(),
            description: "Atomically write or overwrite a file inside allowed_roots using temp-file + sync + rename.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Target file path inside allowed_roots." },
                    "content": { "type": "string", "description": "Full text content to write." },
                    "create_dirs": { "type": "boolean", "description": "Create missing parent directories if needed (default true)." }
                },
                "required": ["path", "content"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "edit_file".to_string(),
            description: "Edit a file via exact snippet match or 1-based line range replacement and return a unified diff. Supports dry_run preview.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Target file path inside allowed_roots." },
                    "old_text": { "type": "string", "description": "Exact text snippet to replace." },
                    "new_text": { "type": "string", "description": "Replacement text." },
                    "replace_all": { "type": "boolean", "description": "Replace all occurrences of old_text (default false)." },
                    "start_line": { "type": "integer", "minimum": 1, "description": "1-based start line for line-range replacement." },
                    "end_line": { "type": "integer", "minimum": 1, "description": "1-based inclusive end line (defaults to start_line)." },
                    "dry_run": { "type": "boolean", "description": "Return unified diff without modifying the file (default false)." }
                },
                "required": ["path", "new_text"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "list_dir".to_string(),
            description: "List directory contents inside allowed_roots with depth limit and sorting by name, size, or modified time.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Directory path inside allowed_roots (defaults to primary root)." },
                    "max_depth": { "type": "integer", "minimum": 1, "maximum": 6, "description": "Traversal depth (default 2, max 6)." },
                    "sort_by": { "type": "string", "enum": ["name", "size", "modified"], "description": "Sort criterion (default name)." },
                    "include_hidden": { "type": "boolean", "description": "Include dotfiles (default false)." },
                    "max_entries": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "Maximum entries to return (default 200)." }
                },
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "move_file".to_string(),
            description: "Move or rename a file or directory within allowed_roots.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "source": { "type": "string", "description": "Existing source path inside allowed_roots." },
                    "destination": { "type": "string", "description": "Destination path inside allowed_roots." },
                    "overwrite": { "type": "boolean", "description": "Overwrite destination if it already exists (default false)." }
                },
                "required": ["source", "destination"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: "delete_file".to_string(),
            description: "Safely delete a file or directory by moving it to the OS trash by default. Permanent deletion requires both permanent=true and config permission.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Path inside allowed_roots to delete." },
                    "permanent": { "type": "boolean", "description": "Bypass OS trash and delete permanently if allowed by config (default false)." }
                },
                "required": ["path"],
                "additionalProperties": false
            }),
        },
    ]
}

const MAX_ATTACHMENT_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct AttachFileArgs {
    path: String,
}

fn attachment_mime(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "json" => "application/json",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "js" | "mjs" => "text/javascript",
        "ts" | "tsx" | "jsx" | "css" | "py" | "rs" | "toml" | "yaml" | "yml" => "text/plain",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

pub async fn attach_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: AttachFileArgs =
        serde_json::from_value(args).context("invalid attach_file arguments")?;
    let resolved = ctx.resolve_existing(&params.path)?;
    if !resolved.is_file() {
        return Ok(ToolOutput::err(format!(
            "not a regular file: {}",
            resolved.display()
        )));
    }
    let metadata = fs::metadata(&resolved)?;
    if metadata.len() > MAX_ATTACHMENT_BYTES {
        return Ok(ToolOutput::err(format!(
            "file too large for Anima attachment ({} bytes, maximum {}): {}",
            metadata.len(),
            MAX_ATTACHMENT_BYTES,
            resolved.display()
        )));
    }
    let file_name = resolved
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| anyhow::anyhow!("file name is not valid Unicode"))?
        .to_string();
    // Limit bytes read even if a file grows between stat and open.
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    fs::File::open(&resolved)?
        .take(MAX_ATTACHMENT_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_ATTACHMENT_BYTES {
        return Ok(ToolOutput::err(format!(
            "file exceeds {} byte attachment limit",
            MAX_ATTACHMENT_BYTES
        )));
    }
    let size = bytes.len();
    Ok(ToolOutput {
        text: format!(
            "File prepared for browser attachment: {} ({} bytes). Await composer confirmation.",
            file_name, size
        ),
        is_error: false,
        attachment: Some(ToolAttachment {
            mime_type: attachment_mime(&file_name).to_string(),
            file_name,
            base64: STANDARD.encode(&bytes),
            size,
        }),
    })
}

#[derive(Deserialize)]
struct ReadFileArgs {
    path: String,
    start_line: Option<usize>,
    end_line: Option<usize>,
    max_bytes: Option<usize>,
}

pub async fn read_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: ReadFileArgs =
        serde_json::from_value(args).context("invalid read_file arguments")?;
    let resolved = ctx.resolve_existing(&params.path)?;
    if !resolved.is_file() {
        return Ok(ToolOutput::err(format!(
            "target is not a regular file: {}",
            resolved.display()
        )));
    }

    let bytes =
        fs::read(&resolved).with_context(|| format!("failed to read {}", resolved.display()))?;

    if bytes.iter().take(8192).any(|&b| b == 0) {
        return Ok(ToolOutput::err(format!(
            "refusing to read binary file ({} bytes): {}",
            bytes.len(),
            resolved.display()
        )));
    }

    let text = String::from_utf8(bytes)
        .map_err(|_| anyhow::anyhow!("file is not valid UTF-8: {}", resolved.display()))?;

    let lines: Vec<&str> = text.lines().collect();
    let total_lines = lines.len();
    let max_output = ctx.config_snapshot().exec.max_output_bytes;
    let max_bytes = params.max_bytes.unwrap_or(max_output).max(64);

    if total_lines == 0 {
        return Ok(ToolOutput::ok(format!(
            "[file: {} | 0 lines | 0 bytes]\n",
            resolved.display()
        )));
    }

    let start = params.start_line.unwrap_or(1).max(1);
    let end = params.end_line.unwrap_or(total_lines).min(total_lines);
    if start > total_lines {
        return Ok(ToolOutput::ok(format!(
            "[file: {} | requested start_line {} exceeds total {} lines]\n",
            resolved.display(),
            start,
            total_lines
        )));
    }
    if end < start {
        return Ok(ToolOutput::err(format!(
            "end_line ({end}) must be >= start_line ({start})"
        )));
    }

    let slice = lines[start - 1..end].join("\n");
    let (body, truncated) = truncate_head_tail(&slice, max_bytes);
    let header = format!(
        "[file: {} | lines {}-{} of {}{}]\n",
        resolved.display(),
        start,
        end,
        total_lines,
        if truncated { " | truncated" } else { "" }
    );
    Ok(ToolOutput::ok(format!("{header}{body}")))
}

#[derive(Deserialize)]
struct WriteFileArgs {
    path: String,
    content: String,
    #[serde(default = "default_true")]
    create_dirs: bool,
}

fn default_true() -> bool {
    true
}

pub async fn write_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: WriteFileArgs =
        serde_json::from_value(args).context("invalid write_file arguments")?;
    let resolved = ctx.resolve_for_write(&params.path)?;

    if !params.create_dirs {
        if let Some(parent) = resolved.parent() {
            if !parent.exists() {
                bail!(
                    "parent directory does not exist and create_dirs=false: {}",
                    parent.display()
                );
            }
        }
    }

    atomic_write(&resolved, params.content.as_bytes())
        .with_context(|| format!("failed to write {}", resolved.display()))?;

    Ok(ToolOutput::ok(format!(
        "Wrote {} bytes atomically to {}",
        params.content.len(),
        resolved.display()
    )))
}

#[derive(Deserialize)]
struct EditFileArgs {
    path: String,
    old_text: Option<String>,
    new_text: String,
    #[serde(default)]
    replace_all: bool,
    start_line: Option<usize>,
    end_line: Option<usize>,
    #[serde(default)]
    dry_run: bool,
}

pub async fn edit_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: EditFileArgs =
        serde_json::from_value(args).context("invalid edit_file arguments")?;
    let resolved = ctx.resolve_existing(&params.path)?;
    if !resolved.is_file() {
        return Ok(ToolOutput::err(format!(
            "target is not a regular file: {}",
            resolved.display()
        )));
    }

    let original = fs::read_to_string(&resolved)
        .with_context(|| format!("failed to read {}", resolved.display()))?;

    let updated = if let Some(old_text) = &params.old_text {
        if old_text.is_empty() {
            return Ok(ToolOutput::err("old_text must not be empty when provided"));
        }
        let matches = original.match_indices(old_text).count();
        if matches == 0 {
            return Ok(ToolOutput::err(format!(
                "old_text not found in {}",
                resolved.display()
            )));
        }
        if matches > 1 && !params.replace_all {
            return Ok(ToolOutput::err(format!(
                "old_text matched {matches} times in {}; provide more context or set replace_all=true",
                resolved.display()
            )));
        }
        if params.replace_all {
            original.replace(old_text, &params.new_text)
        } else {
            original.replacen(old_text, &params.new_text, 1)
        }
    } else if let Some(start_line) = params.start_line {
        if start_line == 0 {
            return Ok(ToolOutput::err("start_line must be >= 1"));
        }
        let had_trailing_newline = original.ends_with('\n');
        let mut lines: Vec<String> = original.lines().map(|l| l.to_string()).collect();
        if start_line > lines.len() {
            return Ok(ToolOutput::err(format!(
                "start_line {start_line} exceeds file line count {}",
                lines.len()
            )));
        }
        let end_line = params.end_line.unwrap_or(start_line);
        if end_line < start_line || end_line > lines.len() {
            return Ok(ToolOutput::err(format!(
                "invalid line range {start_line}..={end_line} for file with {} lines",
                lines.len()
            )));
        }
        let replacement_lines: Vec<String> = if params.new_text.is_empty() {
            Vec::new()
        } else {
            params.new_text.lines().map(|l| l.to_string()).collect()
        };
        lines.splice((start_line - 1)..end_line, replacement_lines);
        let mut joined = lines.join("\n");
        if had_trailing_newline && !joined.is_empty() {
            joined.push('\n');
        }
        joined
    } else {
        return Ok(ToolOutput::err(
            "edit_file requires either old_text or start_line",
        ));
    };

    let diff = TextDiff::from_lines(&original, &updated);
    let unified = diff
        .unified_diff()
        .context_radius(3)
        .header(
            &format!("a/{}", resolved.display()),
            &format!("b/{}", resolved.display()),
        )
        .to_string();

    if params.dry_run {
        return Ok(ToolOutput::ok(format!(
            "[dry_run] preview diff for {}:\n{}",
            resolved.display(),
            if unified.is_empty() {
                "(no changes)".to_string()
            } else {
                unified
            }
        )));
    }

    if original != updated {
        atomic_write(&resolved, updated.as_bytes())
            .with_context(|| format!("failed to write {}", resolved.display()))?;
    }

    Ok(ToolOutput::ok(format!(
        "Edited {}:\n{}",
        resolved.display(),
        if unified.is_empty() {
            "(no changes)".to_string()
        } else {
            unified
        }
    )))
}

#[derive(Deserialize)]
struct ListDirArgs {
    path: Option<String>,
    max_depth: Option<usize>,
    sort_by: Option<String>,
    #[serde(default)]
    include_hidden: bool,
    max_entries: Option<usize>,
}

struct DirEntryItem {
    rel_path: String,
    is_dir: bool,
    size: u64,
    modified_secs: u64,
}

pub async fn list_dir(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: ListDirArgs = serde_json::from_value(args).context("invalid list_dir arguments")?;
    let target_raw = match params.path {
        Some(p) => p,
        None => ctx.primary_root()?.to_string_lossy().to_string(),
    };
    let resolved = ctx.resolve_existing(&target_raw)?;
    if !resolved.is_dir() {
        return Ok(ToolOutput::err(format!(
            "target is not a directory: {}",
            resolved.display()
        )));
    }

    let max_depth = params.max_depth.unwrap_or(2).clamp(1, 6);
    let max_entries = params.max_entries.unwrap_or(200).clamp(1, 1000);
    let sort_by = params.sort_by.as_deref().unwrap_or("name");

    let mut items: Vec<DirEntryItem> = Vec::new();
    let walker = WalkDir::new(&resolved)
        .min_depth(1)
        .max_depth(max_depth)
        .follow_links(false);

    for entry in walker.into_iter().filter_entry(|e| {
        if params.include_hidden {
            return true;
        }
        e.file_name()
            .to_str()
            .map(|name| !name.starts_with('.'))
            .unwrap_or(true)
    }) {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if let Ok(canon) = fs::canonicalize(path) {
            if !ctx.is_within_roots(&canon) {
                continue;
            }
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let rel = portable_rel_path(path, &resolved);
        let modified_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        items.push(DirEntryItem {
            rel_path: rel,
            is_dir: meta.is_dir(),
            size: if meta.is_dir() { 0 } else { meta.len() },
            modified_secs,
        });
    }

    match sort_by {
        "size" => items.sort_by(|a, b| {
            b.size
                .cmp(&a.size)
                .then_with(|| a.rel_path.cmp(&b.rel_path))
        }),
        "modified" => items.sort_by(|a, b| {
            b.modified_secs
                .cmp(&a.modified_secs)
                .then_with(|| a.rel_path.cmp(&b.rel_path))
        }),
        _ => items.sort_by(|a, b| a.rel_path.cmp(&b.rel_path)),
    }

    let total = items.len();
    let truncated = total > max_entries;
    items.truncate(max_entries);

    let mut out = format!(
        "[dir: {} | entries: {}{} | sort: {}]\n",
        resolved.display(),
        items.len(),
        if truncated {
            format!(" of {total}")
        } else {
            String::new()
        },
        sort_by
    );
    for item in items {
        if item.is_dir {
            out.push_str(&format!("  [dir]  {}/\n", item.rel_path));
        } else {
            out.push_str(&format!(
                "  {:>9}  {}\n",
                format_bytes(item.size),
                item.rel_path
            ));
        }
    }
    Ok(ToolOutput::ok(out))
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

#[derive(Deserialize)]
struct MoveFileArgs {
    source: String,
    destination: String,
    #[serde(default)]
    overwrite: bool,
}

pub async fn move_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: MoveFileArgs =
        serde_json::from_value(args).context("invalid move_file arguments")?;
    let src = ctx.resolve_existing(&params.source)?;
    if ctx.is_root_dir(&src) {
        return Ok(ToolOutput::err(
            "refusing to move an allowed_root directory",
        ));
    }
    let dst = ctx.resolve_for_write(&params.destination)?;

    if dst.exists() && !params.overwrite {
        return Ok(ToolOutput::err(format!(
            "destination already exists and overwrite=false: {}",
            dst.display()
        )));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }

    if let Err(err) = fs::rename(&src, &dst) {
        // Fallback for cross-device moves of regular files
        if src.is_file() {
            fs::copy(&src, &dst).with_context(|| {
                format!(
                    "failed to copy {} -> {} ({err})",
                    src.display(),
                    dst.display()
                )
            })?;
            fs::remove_file(&src)?;
        } else {
            return Err(err)
                .with_context(|| format!("failed to move {} -> {}", src.display(), dst.display()));
        }
    }

    Ok(ToolOutput::ok(format!(
        "Moved {} -> {}",
        src.display(),
        dst.display()
    )))
}

#[derive(Deserialize)]
struct DeleteFileArgs {
    path: String,
    #[serde(default)]
    permanent: bool,
}

pub async fn delete_file(ctx: &ToolContext, args: Value) -> Result<ToolOutput> {
    let params: DeleteFileArgs =
        serde_json::from_value(args).context("invalid delete_file arguments")?;
    let resolved = ctx.resolve_existing(&params.path)?;

    if ctx.is_root_dir(&resolved) {
        return Ok(ToolOutput::err(format!(
            "refusing to delete configured allowed_root: {}",
            resolved.display()
        )));
    }

    if params.permanent {
        if !ctx.config_snapshot().security.allow_permanent_delete {
            return Ok(ToolOutput::err(
                "permanent deletion is disabled by security.allow_permanent_delete=false in config.toml",
            ));
        }
        if resolved.is_dir() {
            fs::remove_dir_all(&resolved).with_context(|| {
                format!(
                    "failed to permanently remove directory {}",
                    resolved.display()
                )
            })?;
        } else {
            fs::remove_file(&resolved).with_context(|| {
                format!("failed to permanently remove file {}", resolved.display())
            })?;
        }
        return Ok(ToolOutput::ok(format!(
            "Permanently deleted {}",
            resolved.display()
        )));
    }

    trash::delete(&resolved)
        .with_context(|| format!("failed to move {} to OS trash", resolved.display()))?;
    Ok(ToolOutput::ok(format!(
        "Moved {} to OS trash",
        resolved.display()
    )))
}
