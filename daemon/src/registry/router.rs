use serde::Serialize;
use std::collections::{HashMap, HashSet};

use crate::registry::store::DetailedToolInfo;

#[derive(Debug, Clone, Serialize)]
pub struct RoutedTool {
    #[serde(flatten)]
    pub tool: DetailedToolInfo,
    pub score: f64,
    pub pinned: bool,
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF
    )
}

/// Tokenizes ASCII identifiers (splitting `_`, `-`, `.`, and camelCase) and CJK text
/// (emitting both unigrams and bigrams) for bilingual BM25 intent routing.
pub fn tokenize(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if buf.is_empty() {
            return;
        }
        let whole = buf.to_lowercase();
        out.push(whole.clone());

        // Split camelCase segments as additional tokens
        let mut seg = String::new();
        let chars: Vec<char> = buf.chars().collect();
        for (i, &ch) in chars.iter().enumerate() {
            let prev_lower = i > 0 && chars[i - 1].is_ascii_lowercase();
            let curr_upper = ch.is_ascii_uppercase();
            if prev_lower && curr_upper && !seg.is_empty() {
                let s = seg.to_lowercase();
                if s != whole {
                    out.push(s);
                }
                seg.clear();
            }
            seg.push(ch);
        }
        if !seg.is_empty() {
            let s = seg.to_lowercase();
            if s != whole {
                out.push(s);
            }
        }
        buf.clear();
    };

    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.is_empty() {
            return;
        }
        for &c in run.iter() {
            out.push(c.to_string());
        }
        for pair in run.windows(2) {
            let mut s = String::with_capacity(8);
            s.push(pair[0]);
            s.push(pair[1]);
            out.push(s);
        }
        run.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_run, &mut tokens);
            ascii_buf.push(ch);
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            cjk_run.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_cjk(&mut cjk_run, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_cjk(&mut cjk_run, &mut tokens);

    tokens
}

fn build_tool_tokens(tool: &DetailedToolInfo) -> Vec<String> {
    let mut tokens = Vec::new();
    // Weight tool name tokens higher (3x) and property names (2x)
    let name_tokens = tokenize(&tool.definition.name);
    for _ in 0..3 {
        tokens.extend(name_tokens.iter().cloned());
    }
    tokens.extend(tokenize(&tool.definition.description));

    if let Some(props) = tool
        .definition
        .input_schema
        .get("properties")
        .and_then(|v| v.as_object())
    {
        for (prop_name, prop_val) in props {
            let pt = tokenize(prop_name);
            for _ in 0..2 {
                tokens.extend(pt.iter().cloned());
            }
            if let Some(desc) = prop_val.get("description").and_then(|d| d.as_str()) {
                tokens.extend(tokenize(desc));
            }
        }
    }
    tokens
}

/// Scores and ranks tools against `query` using Okapi BM25 (`k1=1.5`, `b=0.75`).
/// Tools listed in `always_include` are pinned first, followed by top-scoring matches up to `top_k`.
pub fn route_tools(
    tools: &[DetailedToolInfo],
    query: &str,
    top_k: usize,
    always_include: &[String],
) -> Vec<RoutedTool> {
    let pinned_set: HashSet<&str> = always_include.iter().map(|s| s.as_str()).collect();
    let query_tokens: Vec<String> = tokenize(query);

    let n = tools.len() as f64;
    if tools.is_empty() {
        return Vec::new();
    }

    let doc_tokens: Vec<Vec<String>> = tools.iter().map(build_tool_tokens).collect();
    let avg_dl = (doc_tokens.iter().map(|d| d.len()).sum::<usize>() as f64 / n).max(1.0);

    let mut df: HashMap<&str, usize> = HashMap::new();
    let mut tfs: Vec<HashMap<&str, usize>> = Vec::with_capacity(tools.len());

    for tokens in &doc_tokens {
        let mut tf: HashMap<&str, usize> = HashMap::new();
        for tok in tokens {
            *tf.entry(tok.as_str()).or_insert(0) += 1;
        }
        for &term in tf.keys() {
            *df.entry(term).or_insert(0) += 1;
        }
        tfs.push(tf);
    }

    let k1 = 1.5_f64;
    let b = 0.75_f64;
    let unique_query: HashSet<&str> = query_tokens.iter().map(|s| s.as_str()).collect();

    let mut scored: Vec<RoutedTool> = tools
        .iter()
        .enumerate()
        .map(|(i, tool)| {
            let dl = doc_tokens[i].len() as f64;
            let tf_map = &tfs[i];
            let mut score = 0.0_f64;

            for &q in &unique_query {
                let doc_freq = *df.get(q).unwrap_or(&0) as f64;
                if doc_freq == 0.0 {
                    continue;
                }
                let tf = *tf_map.get(q).unwrap_or(&0) as f64;
                if tf == 0.0 {
                    continue;
                }
                let idf = ((n - doc_freq + 0.5) / (doc_freq + 0.5) + 1.0).ln();
                let denom = tf + k1 * (1.0 - b + b * (dl / avg_dl));
                score += idf * ((tf * (k1 + 1.0)) / denom);
            }

            let pinned = pinned_set.contains(tool.definition.name.as_str());
            RoutedTool {
                tool: tool.clone(),
                score,
                pinned,
            }
        })
        .collect();

    scored.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| {
                b.score
                    .partial_cmp(&a.score)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.tool.definition.name.cmp(&b.tool.definition.name))
    });

    let limit = top_k.max(1);
    let pinned_count = scored.iter().filter(|r| r.pinned).count();
    let final_cap = limit.max(pinned_count);
    scored.truncate(final_cap);
    scored
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::registry::ToolDefinition;
    use serde_json::json;

    fn mk(name: &str, desc: &str) -> DetailedToolInfo {
        DetailedToolInfo {
            definition: ToolDefinition {
                name: name.to_string(),
                description: desc.to_string(),
                input_schema: json!({ "type": "object", "properties": {} }),
            },
            origin: "builtin".to_string(),
            runtime: None,
            upstream_name: None,
            entrypoint: None,
            code: None,
        }
    }

    #[test]
    fn bm25_matches_english_and_cjk_queries() {
        let tools = vec![
            mk("read_file", "Read a UTF-8 text file"),
            mk("search_code", "Search code across repository using regex"),
            mk("sqlite_query", "Query SQLite database tables"),
            mk("port_check", "Check local TCP listening ports 端口检查"),
        ];

        let r1 = route_tools(&tools, "find regex in code", 2, &[]);
        assert_eq!(r1[0].tool.definition.name, "search_code");

        let r2 = route_tools(&tools, "检查本地端口", 2, &["read_file".to_string()]);
        assert_eq!(r2[0].tool.definition.name, "read_file");
        assert!(r2[0].pinned);
        assert_eq!(r2[1].tool.definition.name, "port_check");
    }
}
