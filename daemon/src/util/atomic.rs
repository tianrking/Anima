use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use uuid::Uuid;

fn write_temp_and_rename(path: &Path, bytes: &[u8], executable: bool) -> io::Result<()> {
    let parent = path.parent().ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("path has no parent directory: {}", path.display()),
        )
    })?;
    fs::create_dir_all(parent)?;

    let tmp_name = format!(".anima.tmp.{}", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);

    let write_result = (|| -> io::Result<()> {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;

        #[cfg(unix)]
        if executable {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = file.metadata()?.permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&tmp_path, perms)?;
        }

        drop(file);
        fs::rename(&tmp_path, path)?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_result
}

/// Atomically writes bytes to `path` via a sibling `.anima.tmp.<uuid>` file + `sync_all` + `rename`.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_temp_and_rename(path, bytes, false)
}

/// Atomically writes bytes to `path` and sets `0o755` permissions on Unix before renaming.
pub fn atomic_write_executable(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_temp_and_rename(path, bytes, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_write_creates_and_overwrites_cleanly() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("sub/file.txt");
        atomic_write(&target, b"first").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "first");

        atomic_write(&target, b"second").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "second");

        // Ensure no leftover .anima.tmp.* files exist
        let leftovers: Vec<_> = fs::read_dir(target.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".anima.tmp."))
            .collect();
        assert!(leftovers.is_empty());
    }
}
