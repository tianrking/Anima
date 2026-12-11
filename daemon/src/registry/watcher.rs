use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use super::store::ToolRegistry;

fn is_temp_path(path: &std::path::Path) -> bool {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    name.ends_with(".tmp") || name.starts_with(".anima.tmp.")
}

/// Spawns an OS file watcher on `tools_dir` with a 150ms debounce window.
/// Returns a `JoinHandle` and keeps the underlying `RecommendedWatcher` alive inside the task.
pub fn spawn_tools_watcher(
    tools_dir: PathBuf,
    allowed_runtimes: Vec<String>,
    registry: ToolRegistry,
) -> anyhow::Result<JoinHandle<()>> {
    let (tx, mut rx) = mpsc::unbounded_channel::<()>();

    let mut watcher = RecommendedWatcher::new(
        move |res: Result<Event, notify::Error>| {
            if let Ok(event) = res {
                if !event.paths.is_empty() && event.paths.iter().all(|p| is_temp_path(p)) {
                    return;
                }
                let _ = tx.send(());
            }
        },
        Config::default(),
    )?;

    watcher.watch(&tools_dir, RecursiveMode::NonRecursive)?;

    let handle = tokio::spawn(async move {
        // Keep `watcher` moved into this task so it stays alive until task abort/shutdown.
        let _watcher = watcher;
        let debounce_duration = Duration::from_millis(150);

        loop {
            if rx.recv().await.is_none() {
                break;
            }

            // Debounce bursty filesystem writes (e.g., editor save or script + toml pair).
            let deadline = tokio::time::sleep(debounce_duration);
            tokio::pin!(deadline);

            loop {
                tokio::select! {
                    biased;
                    maybe_more = rx.recv() => {
                        match maybe_more {
                            Some(()) => {
                                deadline.as_mut().reset(tokio::time::Instant::now() + debounce_duration);
                            }
                            None => return,
                        }
                    }
                    _ = &mut deadline => {
                        break;
                    }
                }
            }

            let summary = registry.reload_from_dir(&tools_dir, &allowed_runtimes);
            if summary.changed {
                tracing::info!(
                    "hot-reloaded tools from {}: {} dynamic tools active",
                    tools_dir.display(),
                    summary.loaded
                );
            }
        }
    });

    Ok(handle)
}
