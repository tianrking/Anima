//! Locating, inspecting, and stopping a running daemon.
//!
//! `anima start` records its pid, bind address, and version in `<home>/anima.pid`
//! so `status`, `stop`, and `restart` can find it again. The file is advisory: a
//! daemon started by an older build, or one whose home directory differs, is
//! still discoverable because `/health` reports its own pid. Anything that
//! cannot be confirmed alive is treated as stale and cleaned up rather than
//! trusted.

use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// What `anima start` leaves behind so the other commands can find it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PidRecord {
    pub pid: u32,
    pub host: String,
    pub port: u16,
    pub version: String,
}

pub fn pid_file_path(home: &Path) -> PathBuf {
    home.join("anima.pid")
}

pub fn write_pid_file(home: &Path, host: &str, port: u16) -> Result<()> {
    let record = PidRecord {
        pid: std::process::id(),
        host: host.to_string(),
        port,
        version: env!("CARGO_PKG_VERSION").to_string(),
    };
    let path = pid_file_path(home);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    std::fs::write(&path, serde_json::to_string_pretty(&record)?)
        .with_context(|| format!("failed to write {}", path.display()))?;
    Ok(())
}

pub fn read_pid_file(home: &Path) -> Option<PidRecord> {
    let raw = std::fs::read_to_string(pid_file_path(home)).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn remove_pid_file(home: &Path) {
    let _ = std::fs::remove_file(pid_file_path(home));
}

/// Whether a pid currently maps to a live process.
///
/// On Unix this is `kill(pid, 0)`, which also succeeds with `EPERM` when the
/// process exists but belongs to another user — still "alive" for our purposes.
#[cfg(unix)]
pub fn process_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let rc = unsafe { libc::kill(pid as libc::pid_t, 0) };
    if rc == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(windows)]
pub fn process_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let out = std::process::Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
        .output();
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout).contains(&format!("\"{pid}\"")),
        Err(_) => false,
    }
}

/// Ask a process to exit. `force` escalates to an unconditional kill.
#[cfg(unix)]
pub fn signal_stop(pid: u32, force: bool) -> Result<()> {
    let sig = if force { libc::SIGKILL } else { libc::SIGTERM };
    let rc = unsafe { libc::kill(pid as libc::pid_t, sig) };
    if rc != 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::ESRCH) {
            return Ok(()); // already gone
        }
        return Err(anyhow!("failed to signal pid {pid}: {err}"));
    }
    Ok(())
}

#[cfg(windows)]
pub fn signal_stop(pid: u32, force: bool) -> Result<()> {
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T"]);
    if force {
        cmd.arg("/F");
    }
    let out = cmd.output().context("failed to run taskkill")?;
    if !out.status.success() {
        let text = String::from_utf8_lossy(&out.stderr).to_lowercase();
        if text.contains("not found") {
            return Ok(()); // already gone
        }
        return Err(anyhow!(
            "taskkill failed for pid {pid}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

/// Wait for a pid to disappear, polling until `timeout` elapses.
pub async fn wait_for_exit(pid: u32, timeout: Duration) -> bool {
    let deadline = std::time::Instant::now() + timeout;
    while std::time::Instant::now() < deadline {
        if !process_alive(pid) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    !process_alive(pid)
}

/// GET /health over a raw loopback socket.
///
/// Deliberately avoids an HTTP client dependency: the gateway speaks plain
/// HTTP/1.1 on loopback and we only need one small JSON body. No `Origin`
/// header is sent, so the gateway's origin check does not apply; `token` is
/// supplied when `server.auth_token` is configured.
pub async fn probe_health(host: &str, port: u16, token: Option<&str>) -> Option<Value> {
    let target = format!("{host}:{port}");
    let connect = tokio::time::timeout(Duration::from_millis(1500), TcpStream::connect(&target));
    let mut stream = match connect.await {
        Ok(Ok(s)) => s,
        _ => return None,
    };

    let path = match token {
        Some(t) if !t.trim().is_empty() => {
            format!("/health?token={}", urlencode(t.trim()))
        }
        _ => "/health".to_string(),
    };
    let request =
        format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n");

    if tokio::time::timeout(
        Duration::from_millis(1500),
        stream.write_all(request.as_bytes()),
    )
    .await
    .ok()?
    .is_err()
    {
        return None;
    }

    let mut buf = Vec::new();
    let read = tokio::time::timeout(Duration::from_secs(3), stream.read_to_end(&mut buf)).await;
    if read.is_err() || read.ok()?.is_err() {
        return None;
    }

    let text = String::from_utf8_lossy(&buf);
    let body = text.split("\r\n\r\n").nth(1)?;
    // Tolerate chunked framing: fall back to the outermost JSON object.
    serde_json::from_str(body.trim()).ok().or_else(|| {
        let start = body.find('{')?;
        let end = body.rfind('}')?;
        serde_json::from_str(&body[start..=end]).ok()
    })
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// A daemon we have actually confirmed, plus how we found it.
#[derive(Debug, Clone)]
pub struct RunningDaemon {
    pub pid: Option<u32>,
    pub host: String,
    pub port: u16,
    pub health: Option<Value>,
    /// True when the pid file pointed at a process that is no longer alive.
    pub stale_pid_file: bool,
}

/// Find the daemon for this home directory.
///
/// Prefers a live `/health` response (authoritative, and reports the pid of the
/// process actually holding the port) and falls back to the pid file so a
/// daemon that is wedged or refusing connections can still be stopped.
pub async fn discover(home: &Path, host: &str, port: u16, token: Option<&str>) -> RunningDaemon {
    let record = read_pid_file(home);
    let (probe_host, probe_port) = match &record {
        Some(r) => (r.host.clone(), r.port),
        None => (host.to_string(), port),
    };

    let health = probe_health(&probe_host, probe_port, token).await;
    let health_pid = health
        .as_ref()
        .and_then(|v| v.get("pid"))
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);

    let record_pid = record.as_ref().map(|r| r.pid);
    let stale_pid_file = health.is_none() && record_pid.map(|p| !process_alive(p)).unwrap_or(false);

    RunningDaemon {
        pid: health_pid.or_else(|| record_pid.filter(|p| process_alive(*p))),
        host: probe_host,
        port: probe_port,
        health,
        stale_pid_file,
    }
}

impl RunningDaemon {
    pub fn is_running(&self) -> bool {
        self.health.is_some() || self.pid.map(process_alive).unwrap_or(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pid_file_round_trips_and_clears() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_pid_file(dir.path()).is_none());

        write_pid_file(dir.path(), "127.0.0.1", 3006).unwrap();
        let rec = read_pid_file(dir.path()).expect("record written");
        assert_eq!(rec.pid, std::process::id());
        assert_eq!(rec.port, 3006);
        assert_eq!(rec.host, "127.0.0.1");
        assert_eq!(rec.version, env!("CARGO_PKG_VERSION"));

        remove_pid_file(dir.path());
        assert!(read_pid_file(dir.path()).is_none());
    }

    #[test]
    fn current_process_is_alive_and_pid_zero_is_not() {
        assert!(process_alive(std::process::id()));
        assert!(!process_alive(0));
    }

    #[test]
    fn corrupt_pid_file_reads_as_absent() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(pid_file_path(dir.path()), "not json at all").unwrap();
        assert!(read_pid_file(dir.path()).is_none());
    }

    #[test]
    fn urlencode_escapes_reserved_characters() {
        assert_eq!(urlencode("abc-123_x.y~z"), "abc-123_x.y~z");
        assert_eq!(urlencode("a b&c=d"), "a%20b%26c%3Dd");
    }

    #[tokio::test]
    async fn probe_health_returns_none_when_nothing_listens() {
        // Port 1 on loopback is reliably closed for an unprivileged test run.
        assert!(probe_health("127.0.0.1", 1, None).await.is_none());
    }

    #[tokio::test]
    async fn discover_reports_not_running_for_empty_home() {
        let dir = tempfile::tempdir().unwrap();
        let found = discover(dir.path(), "127.0.0.1", 1, None).await;
        assert!(!found.is_running());
        assert!(!found.stale_pid_file);
    }

    #[tokio::test]
    async fn discover_flags_a_stale_pid_file() {
        let dir = tempfile::tempdir().unwrap();
        // A pid that is almost certainly not live, with nothing on the port.
        let rec = PidRecord {
            pid: 999_999,
            host: "127.0.0.1".to_string(),
            port: 1,
            version: "0.0.0".to_string(),
        };
        std::fs::write(
            pid_file_path(dir.path()),
            serde_json::to_string(&rec).unwrap(),
        )
        .unwrap();

        let found = discover(dir.path(), "127.0.0.1", 1, None).await;
        assert!(!found.is_running());
        assert!(found.stale_pid_file);
        assert_eq!(found.pid, None);
    }
}
