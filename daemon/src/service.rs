use anyhow::{Context, Result};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::config::{init_home, load_or_init};
use crate::util::atomic_write;

pub const LAUNCHD_LABEL: &str = "io.github.tianrking.anima";
pub const SYSTEMD_UNIT_NAME: &str = "anima.service";
pub const WINDOWS_TASK_NAME: &str = "AnimaDaemon";

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn systemd_quote(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%");
    format!("\"{escaped}\"")
}

pub fn build_start_args(
    bin_path: &Path,
    home: &Path,
    port: Option<u16>,
    roots: &[PathBuf],
) -> Vec<String> {
    let mut args = vec![
        bin_path.to_string_lossy().to_string(),
        "start".to_string(),
        "--home".to_string(),
        home.to_string_lossy().to_string(),
    ];
    if let Some(p) = port {
        args.push("--port".to_string());
        args.push(p.to_string());
    }
    for r in roots {
        args.push("--root".to_string());
        args.push(r.to_string_lossy().to_string());
    }
    args
}

pub fn render_launchd_plist(
    bin_path: &Path,
    home: &Path,
    port: Option<u16>,
    roots: &[PathBuf],
) -> String {
    let args = build_start_args(bin_path, home, port, roots);
    let args_xml: String = args
        .iter()
        .map(|a| format!("        <string>{}</string>\n", xml_escape(a)))
        .collect();
    let log_dir = home.join("logs");
    let stdout_log = log_dir.join("daemon.out.log");
    let stderr_log = log_dir.join("daemon.err.log");
    let path_env = std::env::var("PATH").unwrap_or_else(|_| {
        "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin".to_string()
    });

    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{LAUNCHD_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
{args_xml}    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>{}</string>
    </dict>
    <key>StandardOutPath</key>
    <string>{}</string>
    <key>StandardErrorPath</key>
    <string>{}</string>
</dict>
</plist>
"#,
        xml_escape(&path_env),
        xml_escape(&stdout_log.to_string_lossy()),
        xml_escape(&stderr_log.to_string_lossy())
    )
}

pub fn render_systemd_unit(
    bin_path: &Path,
    home: &Path,
    port: Option<u16>,
    roots: &[PathBuf],
) -> String {
    let args = build_start_args(bin_path, home, port, roots);
    let exec_start = args
        .iter()
        .map(|a| systemd_quote(a))
        .collect::<Vec<_>>()
        .join(" ");

    format!(
        r#"[Unit]
Description=Anima Local-First MCP Daemon
After=network-online.target

[Service]
Type=simple
ExecStart={exec_start}
Restart=on-failure
RestartSec=3
Environment=ANIMA_HOME={}

[Install]
WantedBy=default.target
"#,
        systemd_quote(&home.to_string_lossy())
    )
}

pub fn render_windows_task_xml(
    bin_path: &Path,
    home: &Path,
    port: Option<u16>,
    roots: &[PathBuf],
) -> String {
    let args = build_start_args(bin_path, home, port, roots);
    let cli_args = args[1..]
        .iter()
        .map(|a| format!("\"{}\"", a.replace('"', "\\\"")))
        .collect::<Vec<_>>()
        .join(" ");

    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Anima Local-First MCP Daemon ({WINDOWS_TASK_NAME})</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{}</Command>
      <Arguments>{}</Arguments>
    </Exec>
  </Actions>
</Task>
"#,
        xml_escape(&bin_path.to_string_lossy()),
        xml_escape(&cli_args)
    )
}

pub fn service_file_path() -> Result<PathBuf> {
    let user_home = dirs::home_dir().context("cannot resolve user home directory")?;
    #[cfg(target_os = "macos")]
    {
        Ok(user_home
            .join("Library/LaunchAgents")
            .join(format!("{LAUNCHD_LABEL}.plist")))
    }
    #[cfg(target_os = "windows")]
    {
        Ok(user_home
            .join(".anima")
            .join(format!("{WINDOWS_TASK_NAME}.xml")))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Ok(user_home
            .join(".config/systemd/user")
            .join(SYSTEMD_UNIT_NAME))
    }
}

pub fn install_service(
    home: &Path,
    port: Option<u16>,
    roots: &[PathBuf],
    dry_run: bool,
) -> Result<()> {
    let bin_path = std::env::current_exe().context("cannot determine current anima binary path")?;
    let service_path = service_file_path()?;

    #[cfg(target_os = "macos")]
    let content = render_launchd_plist(&bin_path, home, port, roots);
    #[cfg(target_os = "windows")]
    let content = render_windows_task_xml(&bin_path, home, port, roots);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let content = render_systemd_unit(&bin_path, home, port, roots);

    if dry_run {
        println!("[dry-run] Service file path: {}", service_path.display());
        println!("{content}");
        return Ok(());
    }

    init_home(home, roots, false)?;
    fs::create_dir_all(home.join("logs"))?;
    atomic_write(&service_path, content.as_bytes())?;
    println!("Installed service definition: {}", service_path.display());

    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("launchctl")
            .args(["unload", &service_path.to_string_lossy()])
            .status();
        let status = Command::new("launchctl")
            .args(["load", &service_path.to_string_lossy()])
            .status();
        match status {
            Ok(s) if s.success() => println!("Loaded launchd agent: {LAUNCHD_LABEL}"),
            _ => println!(
                "Run manually to start now: launchctl load {}",
                service_path.display()
            ),
        }
    }

    #[cfg(target_os = "windows")]
    {
        let status = Command::new("schtasks")
            .args([
                "/Create",
                "/TN",
                WINDOWS_TASK_NAME,
                "/XML",
                &service_path.to_string_lossy(),
                "/F",
            ])
            .status();
        match status {
            Ok(s) if s.success() => {
                let _ = Command::new("schtasks")
                    .args(["/Run", "/TN", WINDOWS_TASK_NAME])
                    .status();
                println!("Registered & started Windows scheduled task: {WINDOWS_TASK_NAME}");
            }
            _ => println!(
                "Run manually in PowerShell/CMD: schtasks /Create /TN {WINDOWS_TASK_NAME} /XML \"{}\" /F",
                service_path.display()
            ),
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .status();
        let status = Command::new("systemctl")
            .args(["--user", "enable", "--now", SYSTEMD_UNIT_NAME])
            .status();
        match status {
            Ok(s) if s.success() => println!("Enabled & started systemd user service: {SYSTEMD_UNIT_NAME}"),
            _ => println!(
                "Run manually: systemctl --user daemon-reload && systemctl --user enable --now {SYSTEMD_UNIT_NAME}"
            ),
        }
    }

    Ok(())
}

pub fn uninstall_service(dry_run: bool) -> Result<()> {
    let service_path = service_file_path()?;
    if dry_run {
        println!(
            "[dry-run] Would remove service file: {}",
            service_path.display()
        );
        return Ok(());
    }

    if !service_path.exists() {
        println!("Service definition not found at {}", service_path.display());
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("launchctl")
            .args(["unload", &service_path.to_string_lossy()])
            .status();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("schtasks")
            .args(["/Delete", "/TN", WINDOWS_TASK_NAME, "/F"])
            .status();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = Command::new("systemctl")
            .args(["--user", "disable", "--now", SYSTEMD_UNIT_NAME])
            .status();
    }

    fs::remove_file(&service_path)?;
    println!("Removed service definition: {}", service_path.display());
    Ok(())
}

pub fn status_service(home: &Path) -> Result<()> {
    let service_path = service_file_path()?;
    println!("Anima Service Status");
    println!(
        "  definition : {} ({})",
        service_path.display(),
        if service_path.exists() {
            "installed"
        } else {
            "not installed"
        }
    );

    if let Ok(cfg) = load_or_init(home, &[]) {
        println!("  listen     : {}:{}", cfg.server.host, cfg.server.port);
    }

    #[cfg(target_os = "macos")]
    {
        let out = Command::new("launchctl")
            .args(["list", LAUNCHD_LABEL])
            .output();
        match out {
            Ok(o) if o.status.success() => println!("  launchctl  : loaded ({LAUNCHD_LABEL})"),
            _ => println!("  launchctl  : not loaded"),
        }
    }

    #[cfg(target_os = "windows")]
    {
        let out = Command::new("schtasks")
            .args(["/Query", "/TN", WINDOWS_TASK_NAME])
            .output();
        match out {
            Ok(o) if o.status.success() => {
                println!("  schtasks   : registered ({WINDOWS_TASK_NAME})")
            }
            _ => println!("  schtasks   : not registered"),
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let out = Command::new("systemctl")
            .args(["--user", "is-active", SYSTEMD_UNIT_NAME])
            .output();
        match out {
            Ok(o) => println!(
                "  systemd    : {}",
                String::from_utf8_lossy(&o.stdout).trim()
            ),
            Err(_) => println!("  systemd    : unavailable"),
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_escaped_launchd_systemd_and_windows_manifests() {
        let bin = Path::new("/usr/local/bin/anima");
        let home = Path::new("/Users/dev/.anima");
        let roots = vec![PathBuf::from("/Users/dev/Code & Work")];

        let plist = render_launchd_plist(bin, home, Some(3006), &roots);
        assert!(plist.contains(LAUNCHD_LABEL));
        assert!(plist.contains("Code &amp; Work"));
        assert!(plist.contains("<string>3006</string>"));

        let unit = render_systemd_unit(bin, home, Some(3006), &roots);
        assert!(unit.contains("ExecStart=\"/usr/local/bin/anima\" \"start\""));
        assert!(unit.contains("Environment=ANIMA_HOME=\"/Users/dev/.anima\""));

        let xml = render_windows_task_xml(
            Path::new(r"C:\Program Files\Anima\anima.exe"),
            Path::new(r"C:\Users\dev\.anima"),
            Some(3006),
            &[PathBuf::from(r"C:\Users\dev\Code & Work")],
        );
        assert!(xml.contains(WINDOWS_TASK_NAME));
        assert!(xml.contains("<LogonTrigger>"));
        assert!(xml.contains("<Command>C:\\Program Files\\Anima\\anima.exe</Command>"));
        assert!(xml.contains("Code &amp; Work"));
    }
}
