use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_IN_MEMORY_ENTRIES: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntry {
    pub timestamp_ms: u64,
    pub event: String,
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_error: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Clone)]
pub struct AuditLogger {
    file_path: PathBuf,
    ring: Arc<Mutex<VecDeque<AuditEntry>>>,
}

impl AuditLogger {
    pub fn new(logs_dir: &Path) -> Self {
        let _ = fs::create_dir_all(logs_dir);
        let file_path = logs_dir.join("audit.jsonl");
        let mut initial = VecDeque::with_capacity(MAX_IN_MEMORY_ENTRIES);

        if let Ok(raw) = fs::read_to_string(&file_path) {
            for line in raw
                .lines()
                .rev()
                .take(MAX_IN_MEMORY_ENTRIES)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
            {
                if let Ok(entry) = serde_json::from_str::<AuditEntry>(line) {
                    initial.push_back(entry);
                }
            }
        }

        Self {
            file_path,
            ring: Arc::new(Mutex::new(initial)),
        }
    }

    pub fn record(
        &self,
        event: impl Into<String>,
        target: impl Into<String>,
        origin: Option<String>,
        duration_ms: Option<u64>,
        is_error: Option<bool>,
        detail: Option<String>,
    ) {
        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let entry = AuditEntry {
            timestamp_ms,
            event: event.into(),
            target: target.into(),
            origin,
            duration_ms,
            is_error,
            detail,
        };

        if let Ok(mut guard) = self.ring.lock() {
            if guard.len() >= MAX_IN_MEMORY_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry.clone());
        }

        if let Ok(line) = serde_json::to_string(&entry) {
            if let Some(parent) = self.file_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(mut f) = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&self.file_path)
            {
                let _ = writeln!(f, "{line}");
            }
        }
    }

    pub fn recent(&self, limit: usize) -> Vec<AuditEntry> {
        let cap = limit.clamp(1, MAX_IN_MEMORY_ENTRIES);
        let Ok(guard) = self.ring.lock() else {
            return Vec::new();
        };
        guard.iter().rev().take(cap).cloned().collect()
    }
}
