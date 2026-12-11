pub mod atomic;

pub use atomic::{atomic_write, atomic_write_executable};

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
    use super::truncate_head_tail;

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
