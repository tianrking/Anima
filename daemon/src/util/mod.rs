pub mod atomic;

pub use atomic::{atomic_write, atomic_write_executable};

use std::path::Path;

/// Renders `path` relative to `root` using `/` separators on every platform.
///
/// Every tool listing that names files goes through here. The model reads
/// these paths and feeds them straight back as JSON arguments, where a Windows
/// `\` has to be escaped and routinely is not; forward slashes keep the output
/// byte-identical across platforms and are accepted by the Windows path APIs
/// the sandbox resolves through.
pub fn portable_rel_path(path: &Path, root: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Truncate UTF-8 text using a 60% head / 40% tail strategy when `s.len() > max_bytes`.
/// Always splits on valid UTF-8 character boundaries.
pub fn truncate_head_tail(s: &str, max_bytes: usize) -> (String, bool) {
    if s.len() <= max_bytes {
        return (s.to_string(), false);
    }
    if max_bytes == 0 {
        return (String::new(), true);
    }
    if max_bytes < 64 {
        let mut end = max_bytes;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        return (s[..end].to_string(), true);
    }

    let head_budget = (max_bytes * 60) / 100;
    let tail_budget = max_bytes.saturating_sub(head_budget);

    let mut head_end = head_budget.min(s.len());
    while head_end > 0 && !s.is_char_boundary(head_end) {
        head_end -= 1;
    }

    let mut tail_start = s.len().saturating_sub(tail_budget);
    while tail_start < s.len() && !s.is_char_boundary(tail_start) {
        tail_start += 1;
    }

    if tail_start <= head_end {
        return (s.to_string(), false);
    }

    let omitted = tail_start - head_end;
    let mut out = String::with_capacity(head_end + (s.len() - tail_start) + 48);
    out.push_str(&s[..head_end]);
    out.push_str(&format!("\n... [truncated {omitted} bytes] ...\n"));
    out.push_str(&s[tail_start..]);
    (out, true)
}

#[cfg(test)]
mod tests {
    use super::{portable_rel_path, truncate_head_tail};
    use std::path::Path;

    #[test]
    fn rel_paths_use_forward_slashes_on_every_platform() {
        // Built with `join` so the input carries the host separator: `ws\src`
        // on Windows, `ws/src` elsewhere. Both must render identically, which
        // is what keeps `list_dir`, `search_code` and `find_files` agreeing on
        // one format for the model.
        let root = Path::new("ws");
        let nested = root.join("src").join("demo.txt");
        let rendered = portable_rel_path(&nested, root);
        assert_eq!(rendered, "src/demo.txt");
        assert!(!rendered.contains('\\'));

        // A path outside the root is rendered whole rather than silently dropped.
        let outside = Path::new("other").join("file.txt");
        assert_eq!(portable_rel_path(&outside, root), "other/file.txt");

        assert_eq!(portable_rel_path(root, root), "");
    }

    #[test]
    fn truncate_preserves_short_and_utf8_boundaries() {
        let short = "hello world";
        assert_eq!(truncate_head_tail(short, 100), (short.to_string(), false));

        let text = "中文测试".repeat(50); // 600 bytes
        let (truncated, did_truncate) = truncate_head_tail(&text, 120);
        assert!(did_truncate);
        assert!(truncated.contains("[truncated"));
        assert!(truncated.starts_with("中文"));
        assert!(truncated.ends_with("测试"));
    }
}
