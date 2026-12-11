use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

pub const SUPPORTED_PRODUCTS: &[&str] = &[
    "Code",
    "Code - Insiders",
    "VSCodium",
    "Antigravity IDE",
    "Antigravity",
];

#[cfg(windows)]
const WIN_PRODUCT_PROCESSES: &[(&str, &[&str])] = &[
    ("code.exe", &["Code"]),
    ("code - insiders.exe", &["Code - Insiders"]),
    ("vscodium.exe", &["VSCodium"]),
    ("antigravity ide.exe", &["Antigravity IDE", "Antigravity"]),
    ("antigravity.exe", &["Antigravity", "Antigravity IDE"]),
];

#[cfg(windows)]
fn running_process_names() -> Option<HashSet<String>> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };

    struct HandleGuard(windows_sys::Win32::Foundation::HANDLE);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            // SAFETY: HandleGuard only wraps a valid non-INVALID handle from CreateToolhelp32Snapshot.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    // SAFETY: TH32CS_SNAPPROCESS with pid 0 takes a read-only snapshot of running processes.
    let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if raw == INVALID_HANDLE_VALUE || raw.is_null() {
        return None;
    }
    let _guard = HandleGuard(raw);

    // SAFETY: PROCESSENTRY32W is a plain Win32 C struct; zero-init + dwSize is required by Process32FirstW.
    let mut entry: PROCESSENTRY32W = unsafe { zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

    let mut names = HashSet::with_capacity(64);
    // SAFETY: Snapshot handle is valid and entry.dwSize is initialized.
    if unsafe { Process32FirstW(raw, &mut entry) } == 0 {
        return Some(names);
    }

    loop {
        let len = entry
            .szExeFile
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
        names.insert(name);

        // SAFETY: Snapshot handle is valid and entry was populated by previous call.
        if unsafe { Process32NextW(raw, &mut entry) } == 0 {
            break;
        }
    }
    Some(names)
}

pub fn storage_paths() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let Ok(appdata) = env::var("APPDATA") else {
            return Vec::new();
        };
        let base = PathBuf::from(appdata);
        SUPPORTED_PRODUCTS
            .iter()
            .map(|p| base.join(p).join("User").join("globalStorage").join("storage.json"))
            .collect()
    }
    #[cfg(target_os = "macos")]
    {
        let Ok(home) = env::var("HOME") else {
            return Vec::new();
        };
        let base = PathBuf::from(home).join("Library").join("Application Support");
        SUPPORTED_PRODUCTS
            .iter()
            .map(|p| base.join(p).join("User").join("globalStorage").join("storage.json"))
            .collect()
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let config = env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                PathBuf::from(env::var("HOME").unwrap_or_default()).join(".config")
            });
        let mut paths: Vec<PathBuf> = SUPPORTED_PRODUCTS
            .iter()
            .map(|p| config.join(p).join("User").join("globalStorage").join("storage.json"))
            .collect();
        paths.push(config.join("codium/User/globalStorage/storage.json"));
        paths.push(config.join("Code - OSS/User/globalStorage/storage.json"));
        if let Ok(home) = env::var("HOME") {
            let h = PathBuf::from(home);
            paths.push(h.join(".var/app/com.vscodium.codium/config/VSCodium/User/globalStorage/storage.json"));
            paths.push(h.join("snap/codium/current/.config/VSCodium/User/globalStorage/storage.json"));
        }
        paths
    }
}

pub fn active_workspace_folder() -> Option<PathBuf> {
    if let Some(override_dir) = env::var("ZS_WORKSPACE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env::var("VSCODE_WORKSPACE").ok().filter(|s| !s.trim().is_empty()))
    {
        let cand = canonical_clean(Path::new(&override_dir))?;
        if cand.is_dir() {
            return Some(cand);
        }
        return None;
    }

    #[cfg(windows)]
    let active_products: Option<HashSet<&'static str>> = {
        let procs = running_process_names()?;
        let mut matched = HashSet::new();
        for &(proc_name, products) in WIN_PRODUCT_PROCESSES {
            if procs.contains(proc_name) {
                matched.extend(products.iter().copied());
            }
        }
        if matched.is_empty() {
            return None;
        }
        Some(matched)
    };

    #[cfg(not(windows))]
    let active_products: Option<HashSet<&'static str>> = None;

    let paths: Vec<PathBuf> = storage_paths()
        .into_iter()
        .filter(|p| match &active_products {
            Some(allowed) => product_name_from_storage(p)
                .map(|name| allowed.contains(name))
                .unwrap_or(false),
            None => true,
        })
        .collect();

    for storage_path in paths {
        if !storage_path.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&storage_path) else {
            continue;
        };
        let Ok(data) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if let Some(folder) = extract_folder_from_storage(&data) {
            return Some(folder);
        }
    }
    None
}

fn product_name_from_storage(storage_path: &Path) -> Option<&str> {
    // <base>/<Product>/User/globalStorage/storage.json -> 3rd parent is <Product>
    storage_path
        .parent()?
        .parent()?
        .parent()?
        .file_name()?
        .to_str()
}

pub fn extract_folder_from_storage(data: &Value) -> Option<PathBuf> {
    let ws = data.get("windowsState")?;
    let mut uris: Vec<&str> = Vec::new();
    if let Some(last) = ws
        .get("lastActiveWindow")
        .and_then(|w| w.get("folder"))
        .and_then(Value::as_str)
    {
        uris.push(last);
    }
    if let Some(opened) = ws.get("openedWindows").and_then(Value::as_array) {
        for win in opened {
            if let Some(f) = win.get("folder").and_then(Value::as_str) {
                uris.push(f);
            }
        }
    }
    for uri in uris {
        if let Some(path) = file_uri_to_path(uri)
            && let Some(canon) = canonical_clean(&path)
            && canon.is_dir()
        {
            return Some(canon);
        }
    }
    None
}

pub fn file_uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let path_part = if let Some(after_host) = rest.strip_prefix("localhost") {
        after_host
    } else {
        rest
    };
    let decoded = percent_decode(path_part);
    #[cfg(windows)]
    let normalized = {
        let bytes = decoded.as_bytes();
        if bytes.len() >= 3
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
        {
            &decoded[1..]
        } else {
            &decoded[..]
        }
    };
    #[cfg(not(windows))]
    let normalized = &decoded[..];

    Some(PathBuf::from(normalized))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Strip Windows verbatim `\\?\` prefix so paths stay readable and compatible with tools/git.
pub fn strip_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(s) = path.to_str()
            && let Some(stripped) = s.strip_prefix(r"\\?\")
        {
            return PathBuf::from(stripped);
        }
    }
    path
}

pub fn canonical_clean(path: &Path) -> Option<PathBuf> {
    fs::canonicalize(path).ok().map(strip_verbatim)
}

/// Lexically normalize a path (for targets that may not exist yet) and guarantee it stays within `root`.
pub fn normalize_target(rel_or_abs: &str, root: &Path) -> Result<PathBuf, String> {
    let raw = if rel_or_abs.is_empty() {
        PathBuf::from(".")
    } else {
        PathBuf::from(rel_or_abs)
    };
    let joined = if raw.is_absolute() { raw } else { root.join(raw) };

    let resolved = if joined.exists() {
        canonical_clean(&joined).ok_or_else(|| format!("cannot resolve path: {rel_or_abs}"))?
    } else {
        lexical_normalize(&joined)
    };

    let root_norm = canonical_clean(root).unwrap_or_else(|| lexical_normalize(root));
    if !path_starts_with_ci(&resolved, &root_norm) {
        return Err(format!("Path escapes workspace root: {rel_or_abs}"));
    }
    Ok(resolved)
}

pub fn relative_posix(path: &Path, root: &Path) -> String {
    let rel = strip_prefix_ci(path, root).unwrap_or(path);
    let s = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/");
    if s.is_empty() { ".".to_string() } else { s }
}

fn lexical_normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn path_starts_with_ci(path: &Path, root: &Path) -> bool {
    strip_prefix_ci(path, root).is_some()
}

fn strip_prefix_ci<'a>(path: &'a Path, root: &Path) -> Option<&'a Path> {
    if let Ok(rel) = path.strip_prefix(root) {
        return Some(rel);
    }
    #[cfg(windows)]
    {
        let mut p_iter = path.components();
        for r_comp in root.components() {
            let p_comp = p_iter.next()?;
            let a = p_comp.as_os_str().to_string_lossy().to_ascii_lowercase();
            let b = r_comp.as_os_str().to_string_lossy().to_ascii_lowercase();
            if a != b {
                return None;
            }
        }
        return Some(p_iter.as_path());
    }
    #[cfg(not(windows))]
    None
}
