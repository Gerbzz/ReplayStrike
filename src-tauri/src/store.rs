use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Atomic JSON key-value store: writes via temp file + rename and tolerates
/// poisoned mutex recovery without panicking.
pub struct Store {
    path: PathBuf,
    data: Mutex<Map<String, Value>>,
}

impl Store {
    pub fn open(path: PathBuf) -> Self {
        let data = std::fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<Map<String, Value>>(&s).ok())
            .unwrap_or_default();
        Self { path, data: Mutex::new(data) }
    }

    fn lock_data(&self) -> MutexGuard<'_, Map<String, Value>> {
        self.data.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get(&self, key: &str) -> Value {
        self.lock_data().get(key).cloned().unwrap_or(Value::Null)
    }

    pub fn get_as<T: DeserializeOwned + Default>(&self, key: &str) -> T {
        serde_json::from_value(self.get(key)).unwrap_or_default()
    }

    pub fn set(&self, key: &str, value: Value) {
        let mut data = self.lock_data();
        data.insert(key.to_string(), value);
        self.write(&data);
    }

    /// Updates the in-memory store without flushing to disk immediately.
    /// Pair with `flush()` when batching background metadata writes.
    pub fn set_deferred(&self, key: &str, value: Value) {
        let mut data = self.lock_data();
        data.insert(key.to_string(), value);
    }

    /// Atomically flushes the current in-memory snapshot to disk.
    pub fn flush(&self) {
        let data = self.lock_data();
        self.write(&data);
    }

    /// Edits the object stored under `key` (created if missing) in place.
    pub fn update_map(&self, key: &str, f: impl FnOnce(&mut Map<String, Value>)) {
        let mut data = self.lock_data();
        let entry = data.entry(key.to_string()).or_insert_with(|| Value::Object(Map::new()));
        if !entry.is_object() {
            *entry = Value::Object(Map::new());
        }
        if let Some(obj) = entry.as_object_mut() {
            f(obj);
        }
        self.write(&data);
    }

    fn write(&self, data: &Map<String, Value>) {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let Ok(text) = serde_json::to_string_pretty(data) else { return };
        let _ = write_atomic(&self.path, text.as_bytes());
    }
}

/// Writes bytes to a sibling temporary file and atomically swaps it into place.
pub fn write_atomic(dest: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let file_name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "store.json".to_string());
    let tmp = dest.with_file_name(format!(".{file_name}.{pid}.{seq}.tmp"));
    std::fs::write(&tmp, bytes)?;
    match std::fs::rename(&tmp, dest) {
        Ok(()) => Ok(()),
        Err(_) => {
            // On Windows, rename fails if the target already exists; remove then rename.
            let _ = std::fs::remove_file(dest);
            if let Err(err) = std::fs::rename(&tmp, dest) {
                let _ = std::fs::remove_file(&tmp);
                return Err(err);
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{write_atomic, Store};
    use serde_json::json;

    #[test]
    fn atomic_store_roundtrip_and_batch_flush() {
        let dir = std::env::temp_dir().join(format!("replaystrike-store-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("config.json");
        let store = Store::open(path.clone());
        store.set("email", json!("test@example.com"));
        store.set_deferred("deferred", json!(42));
        store.flush();
        store.update_map("edits", |m| {
            m.insert("clip.mp4".into(), json!({ "style": "cinematic" }));
        });

        let reopened = Store::open(path.clone());
        assert_eq!(reopened.get("email"), json!("test@example.com"));
        assert_eq!(reopened.get("deferred"), json!(42));
        assert_eq!(reopened.get("edits")["clip.mp4"]["style"], json!("cinematic"));

        write_atomic(&dir.join("raw.txt"), b"hello").expect("write_atomic succeeds");
        assert_eq!(std::fs::read_to_string(dir.join("raw.txt")).unwrap(), "hello");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
