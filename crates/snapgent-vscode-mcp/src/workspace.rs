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
    "Cursor",
    "Windsurf",
    "Trae",
    "Kiro",
    "Positron",
];

#[cfg(windows)]
const WIN_PRODUCT_PROCESSES: &[(&str, &[&str])] = &[
    ("code.exe", &["Code"]),
    ("code - insiders.exe", &["Code - Insiders"]),
    ("vscodium.exe", &["VSCodium"]),
    ("antigravity ide.exe", &["Antigravity IDE", "Antigravity"]),
    ("antigravity.exe", &["Antigravity", "Antigravity IDE"]),
    ("cursor.exe", &["Cursor"]),
    ("windsurf.exe", &["Windsurf"]),
    ("trae.exe", &["Trae"]),
    ("kiro.exe", &["Kiro"]),
    ("positron.exe", &["Positron"]),
];

#[cfg(windows)]
const WIN_JETBRAINS_PROCESSES: &[(&str, &[&str])] = &[
    ("idea64.exe", &["IntelliJIdea", "IdeaIC"]),
    ("idea.exe", &["IntelliJIdea", "IdeaIC"]),
    ("pycharm64.exe", &["PyCharm", "PyCharmCE"]),
    ("pycharm.exe", &["PyCharm", "PyCharmCE"]),
    ("webstorm64.exe", &["WebStorm"]),
    ("webstorm.exe", &["WebStorm"]),
    ("phpstorm64.exe", &["PhpStorm"]),
    ("phpstorm.exe", &["PhpStorm"]),
    ("clion64.exe", &["CLion"]),
    ("clion.exe", &["CLion"]),
    ("goland64.exe", &["GoLand"]),
    ("goland.exe", &["GoLand"]),
    ("rustrover64.exe", &["RustRover"]),
    ("rustrover.exe", &["RustRover"]),
    ("rider64.exe", &["Rider"]),
    ("rider.exe", &["Rider"]),
    ("datagrip64.exe", &["DataGrip"]),
    ("datagrip.exe", &["DataGrip"]),
    ("rubymine64.exe", &["RubyMine"]),
    ("rubymine.exe", &["RubyMine"]),
    ("studio64.exe", &["AndroidStudio"]),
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

    if let Some(folder) = detect_active_ide_workspace() {
        return Some(folder);
    }
    None
}

fn detect_active_ide_workspace() -> Option<PathBuf> {
    #[cfg(windows)]
    let (procs, active_products, active_jetbrains) = {
        let procs = running_process_names()?;
        let mut matched = HashSet::new();
        for &(proc_name, products) in WIN_PRODUCT_PROCESSES {
            if procs.contains(proc_name) {
                matched.extend(products.iter().copied());
            }
        }
        let mut jb_prefixes = Vec::new();
        for &(proc_name, prefixes) in WIN_JETBRAINS_PROCESSES {
            if procs.contains(proc_name) {
                jb_prefixes.extend_from_slice(prefixes);
            }
        }
        if matched.is_empty() && jb_prefixes.is_empty() {
            return None;
        }
        (Some(procs), Some(matched), Some(jb_prefixes))
    };

    #[cfg(not(windows))]
    let (procs, active_products, active_jetbrains): (
        Option<HashSet<String>>,
        Option<HashSet<&'static str>>,
        Option<Vec<&'static str>>,
    ) = (None, None, None);

    enum CandidateSource {
        StorageJson(PathBuf),
        AntigravityHub(PathBuf, PathBuf),
        JetBrainsXml(PathBuf),
    }

    let mut ranked: Vec<(std::time::SystemTime, CandidateSource)> = Vec::new();

    let antigravity_running = match &procs {
        Some(p) => p.contains("antigravity.exe") || p.contains("antigravity ide.exe"),
        None => true,
    };
    if antigravity_running
        && let Some((app_storage, proto_path)) = antigravity_hub_paths()
        && let Ok(meta) = fs::metadata(&app_storage)
        && meta.is_file()
        && proto_path.is_file()
    {
        let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        ranked.push((mtime, CandidateSource::AntigravityHub(app_storage, proto_path)));
    }

    for p in storage_paths() {
        let allowed = match &active_products {
            Some(set) => product_name_from_storage(&p)
                .map(|name| set.contains(name))
                .unwrap_or(false),
            None => true,
        };
        if !allowed {
            continue;
        }
        if let Ok(meta) = fs::metadata(&p)
            && meta.is_file()
        {
            let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            ranked.push((mtime, CandidateSource::StorageJson(p)));
        }
    }

    let check_jetbrains = match &active_jetbrains {
        Some(prefixes) => !prefixes.is_empty(),
        None => true,
    };
    if check_jetbrains {
        let prefixes = active_jetbrains.as_deref().unwrap_or(&[]);
        for xml_path in jetbrains_recent_projects_paths(prefixes) {
            if let Ok(meta) = fs::metadata(&xml_path)
                && meta.is_file()
            {
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                ranked.push((mtime, CandidateSource::JetBrainsXml(xml_path)));
            }
        }
    }

    ranked.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, src) in ranked {
        match src {
            CandidateSource::AntigravityHub(app_storage, proto_path) => {
                if let Ok(raw_json) = fs::read_to_string(&app_storage)
                    && let Ok(data) = serde_json::from_str::<Value>(&raw_json)
                    && let Ok(proto) = fs::read(&proto_path)
                    && let Some(folder) = extract_antigravity_workspace_from_proto(&data, &proto)
                {
                    return Some(folder);
                }
            }
            CandidateSource::StorageJson(p) => {
                if let Ok(raw) = fs::read_to_string(&p)
                    && let Ok(data) = serde_json::from_str::<Value>(&raw)
                    && let Some(folder) = extract_folder_from_storage(&data)
                {
                    return Some(folder);
                }
            }
            CandidateSource::JetBrainsXml(xml_path) => {
                if let Ok(raw) = fs::read_to_string(&xml_path)
                    && let Some(folder) = extract_jetbrains_project_from_xml(&raw)
                {
                    return Some(folder);
                }
            }
        }
    }

    None
}

fn antigravity_hub_paths() -> Option<(PathBuf, PathBuf)> {
    let home = user_home_dir()?;
    let proto_path = home
        .join(".gemini")
        .join("antigravity")
        .join("agyhub_summaries_proto.pb");

    #[cfg(windows)]
    let app_storage = PathBuf::from(env::var("APPDATA").ok()?)
        .join("Antigravity")
        .join("app_storage.json");
    #[cfg(target_os = "macos")]
    let app_storage = home
        .join("Library")
        .join("Application Support")
        .join("Antigravity")
        .join("app_storage.json");
    #[cfg(all(unix, not(target_os = "macos")))]
    let app_storage = env::var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| home.join(".config"))
        .join("Antigravity")
        .join("app_storage.json");

    Some((app_storage, proto_path))
}

fn collect_antigravity_project_ids(app_storage: &Value) -> Vec<String> {
    let mut ids = Vec::new();
    let mut push_id = |s: &str| {
        let trimmed = s.trim();
        if !trimmed.is_empty() && !ids.iter().any(|existing| existing == trimmed) {
            ids.push(trimmed.to_string());
        }
    };
    if let Some(last) = app_storage
        .get("new-convo-last-selected-project")
        .and_then(Value::as_str)
    {
        push_id(last);
    }
    if let Some(order_raw) = app_storage.get("projectsOrder").and_then(Value::as_str)
        && let Ok(arr) = serde_json::from_str::<Vec<String>>(order_raw)
    {
        for id in arr {
            push_id(&id);
        }
    }
    if let Some(created) = app_storage
        .get("lastCreatedProjectId")
        .and_then(Value::as_str)
    {
        push_id(created);
    }
    ids
}

fn extract_proto_len_prefixed_uri(bytes: &[u8], file_pos: usize) -> Option<String> {
    let mut candidates = Vec::new();
    if file_pos >= 1 {
        let b0 = bytes[file_pos - 1];
        if (8..0x80).contains(&b0) {
            candidates.push(b0 as usize);
        }
    }
    if file_pos >= 2 {
        let b0 = bytes[file_pos - 2];
        let b1 = bytes[file_pos - 1];
        if (b0 & 0x80) != 0 && b1 < 0x80 {
            let len = ((b0 & 0x7f) as usize) | ((b1 as usize) << 7);
            if len >= 8 {
                candidates.push(len);
            }
        }
    }
    for len in candidates {
        if file_pos + len <= bytes.len() {
            let slice = &bytes[file_pos..file_pos + len];
            if !slice.iter().any(|&b| b < 0x20)
                && let Ok(uri) = std::str::from_utf8(slice)
            {
                return Some(uri.to_string());
            }
        }
    }
    None
}

pub fn extract_antigravity_workspace_from_proto(app_storage: &Value, proto: &[u8]) -> Option<PathBuf> {
    let ids = collect_antigravity_project_ids(app_storage);
    const PREFIX: &[u8] = b"file:///";

    for id in ids {
        let needle = id.as_bytes();
        let mut search_from = 0;
        while let Some(rel) = proto[search_from..].windows(needle.len()).position(|w| w == needle) {
            let idx = search_from + rel;
            search_from = idx + needle.len();

            // Check immediately preceding region first (summary records encode URI right before project_id),
            // then look shortly after idx.
            let pre_start = idx.saturating_sub(256);
            let mut uris = Vec::new();
            let mut scan = pre_start;
            while scan + PREFIX.len() <= idx {
                if let Some(rel_p) = proto[scan..idx].windows(PREFIX.len()).position(|w| w == PREFIX) {
                    let abs_p = scan + rel_p;
                    if let Some(uri) = extract_proto_len_prefixed_uri(proto, abs_p) {
                        uris.push(uri);
                    }
                    scan = abs_p + PREFIX.len();
                } else {
                    break;
                }
            }
            // Prefer the URI closest to idx when scanning backwards.
            uris.reverse();

            let post_end = (idx + needle.len() + 384).min(proto.len());
            let mut post_scan = idx + needle.len();
            while post_scan + PREFIX.len() <= post_end {
                if let Some(rel_p) = proto[post_scan..post_end]
                    .windows(PREFIX.len())
                    .position(|w| w == PREFIX)
                {
                    let abs_p = post_scan + rel_p;
                    if let Some(uri) = extract_proto_len_prefixed_uri(proto, abs_p) {
                        uris.push(uri);
                    }
                    post_scan = abs_p + PREFIX.len();
                } else {
                    break;
                }
            }

            for uri in uris {
                if let Some(path) = file_uri_to_path(&uri)
                    && let Some(canon) = canonical_clean(&path)
                    && canon.is_dir()
                {
                    return Some(canon);
                }
            }
        }
    }
    None
}

fn user_home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var("USERPROFILE")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        env::var("HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
    }
}

fn jetbrains_config_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(windows)]
    if let Ok(appdata) = env::var("APPDATA") {
        let base = PathBuf::from(appdata);
        roots.push(base.join("JetBrains"));
        roots.push(base.join("Google"));
    }
    #[cfg(target_os = "macos")]
    if let Ok(home) = env::var("HOME") {
        let base = PathBuf::from(home).join("Library").join("Application Support");
        roots.push(base.join("JetBrains"));
        roots.push(base.join("Google"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let config = env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                PathBuf::from(env::var("HOME").unwrap_or_default()).join(".config")
            });
        roots.push(config.join("JetBrains"));
        roots.push(config.join("Google"));
    }
    roots
}

fn jetbrains_recent_projects_paths(prefixes: &[&str]) -> Vec<PathBuf> {
    let mut candidates: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    for root in jetbrains_config_roots() {
        let Ok(entries) = fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            let dir_name = entry.file_name();
            let dir_str = dir_name.to_string_lossy();
            if !prefixes.is_empty() && !prefixes.iter().any(|p| dir_str.starts_with(p)) {
                continue;
            }
            let xml = entry.path().join("options").join("recentProjects.xml");
            if let Ok(meta) = fs::metadata(&xml)
                && meta.is_file()
            {
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                candidates.push((mtime, xml));
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().map(|(_, p)| p).collect()
}

fn unescape_xml_attr(raw: &str) -> String {
    raw.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn extract_xml_attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{attr}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn expand_jetbrains_path(raw: &str, home: Option<&Path>) -> PathBuf {
    let decoded = unescape_xml_attr(raw.trim());
    if let Some(h) = home
        && let Some(tail) = decoded.strip_prefix("$USER_HOME$")
    {
        let rel = tail.trim_start_matches(['/', '\\']);
        return if rel.is_empty() {
            h.to_path_buf()
        } else {
            h.join(rel)
        };
    }
    PathBuf::from(decoded)
}

pub fn extract_jetbrains_project_from_xml(xml: &str) -> Option<PathBuf> {
    extract_jetbrains_project_with_home(xml, user_home_dir().as_deref())
}

fn extract_jetbrains_project_with_home(xml: &str, home: Option<&Path>) -> Option<PathBuf> {
    let mut ranked: Vec<(bool, u64, PathBuf)> = Vec::new();
    let mut pos = 0;

    while let Some(rel_start) = xml[pos..].find("<entry ") {
        let entry_start = pos + rel_start;
        let Some(rel_end) = xml[entry_start..].find("</entry>") else {
            break;
        };
        let block = &xml[entry_start..entry_start + rel_end];
        pos = entry_start + rel_end + "</entry>".len();

        let Some(tag_end) = block.find('>') else {
            continue;
        };
        let Some(key_raw) = extract_xml_attr(&block[..tag_end], "key") else {
            continue;
        };
        let cand_path = expand_jetbrains_path(key_raw, home);
        let Some(canon) = canonical_clean(&cand_path) else {
            continue;
        };
        if !canon.is_dir() {
            continue;
        }

        let is_opened = block.contains("opened=\"true\"");
        let ts = block
            .find("projectOpenTimestamp")
            .and_then(|idx| {
                let slice = &block[idx..];
                let line_end = slice.find('>').unwrap_or(slice.len());
                extract_xml_attr(&slice[..line_end], "value")
            })
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);

        ranked.push((is_opened, ts, canon));
    }

    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    ranked.into_iter().next().map(|(_, _, p)| p)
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

pub fn allow_disk_reads() -> bool {
    env::var("ZS_ALLOW_DISK_READS")
        .ok()
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false)
}

fn expand_tilde(raw: &str) -> Option<PathBuf> {
    let rest = if raw == "~" {
        ""
    } else if let Some(after) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        after
    } else {
        return None;
    };
    let home = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME"))?;
    let mut base = PathBuf::from(home);
    if !rest.is_empty() {
        base.push(rest);
    }
    Some(base)
}

fn is_local_absolute(path: &Path) -> bool {
    #[cfg(windows)]
    {
        matches!(
            path.components().next(),
            Some(Component::Prefix(p))
                if matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))
        )
    }
    #[cfg(not(windows))]
    {
        path.is_absolute()
    }
}

pub fn is_sensitive_path(path: &Path) -> bool {
    let lower_comps: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
        .collect();

    const SENSITIVE_DIRS: &[&str] = &[
        ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".azure", ".gcloud",
    ];
    if lower_comps.iter().any(|c| SENSITIVE_DIRS.contains(&c.as_str())) {
        return true;
    }

    let Some(file_name) = lower_comps.last() else {
        return false;
    };

    // .env and .env.* (allow safe example/template files)
    const ENV_ALLOWLIST: &[&str] = &[
        ".env.example",
        ".env.sample",
        ".env.template",
        ".env.dist",
    ];
    if file_name == ".env"
        || (file_name.starts_with(".env.") && !ENV_ALLOWLIST.contains(&file_name.as_str()))
    {
        return true;
    }

    // SSH private/key files
    if file_name.starts_with("id_rsa")
        || file_name.starts_with("id_ed25519")
        || file_name.starts_with("id_ecdsa")
        || file_name.starts_with("id_dsa")
    {
        return true;
    }

    // Key/cert/keystore extensions
    if let Some((_, ext)) = file_name.rsplit_once('.')
        && matches!(ext, "pem" | "key" | "pfx" | "p12" | "jks" | "keystore" | "kdbx")
    {
        return true;
    }

    // Exact credential/cookie/token filenames
    const EXACT_SENSITIVE: &[&str] = &[
        ".npmrc",
        ".pypirc",
        ".netrc",
        ".git-credentials",
        "credentials.json",
        "client_secret.json",
        "service-account.json",
        "cookie.txt",
        "cookies.txt",
        "cookies.sqlite",
        "cookies.sqlite-wal",
        "cookies.sqlite-shm",
        "login data",
        "local state",
        "logins.json",
        "key4.db",
        "bridge.token",
    ];
    if EXACT_SENSITIVE.contains(&file_name.as_str()) {
        return true;
    }

    // Browser DB files with generic names
    if matches!(file_name.as_str(), "cookies" | "cookies-journal" | "web data") {
        const BROWSER_MARKERS: &[&str] = &[
            "chrome",
            "google",
            "edge",
            "brave",
            "bravesoftware",
            "chromium",
            "opera",
            "vivaldi",
            "firefox",
            "mozilla",
            "user data",
            "default",
            "network",
        ];
        if lower_comps[..lower_comps.len().saturating_sub(1)]
            .iter()
            .any(|c| BROWSER_MARKERS.contains(&c.as_str()))
        {
            return true;
        }
    }

    // Snapgent's own config.json (contains auth_token and MCP server env vars)
    if file_name == "config.json"
        && let Some(parent) = path.parent()
    {
        if parent.join("bridge.exe").exists()
            || parent.join("vscode_mcp.exe").exists()
            || parent.join("bridge").exists()
        {
            return true;
        }
        if let Ok(exe) = env::current_exe()
            && let Some(exe_dir) = exe.parent()
            && path_starts_with_ci(parent, exe_dir)
            && exe_dir == parent
        {
            return true;
        }
        if let Ok(bridge_root) = env::var("ZS_BRIDGE_ROOT")
            && !bridge_root.trim().is_empty()
        {
            let br = PathBuf::from(bridge_root.trim());
            let br_norm = canonical_clean(&br).unwrap_or_else(|| lexical_normalize(&br));
            let p_norm = canonical_clean(parent).unwrap_or_else(|| lexical_normalize(parent));
            if path_starts_with_ci(&p_norm, &br_norm) && path_starts_with_ci(&br_norm, &p_norm) {
                return true;
            }
        }
    }

    false
}

pub fn is_protected_path(path: &Path, root: &Path) -> bool {
    let is_vcs = |p: &Path| {
        p.components().any(|c| match c {
            Component::Normal(n) => {
                let s = n.to_string_lossy().to_ascii_lowercase();
                matches!(s.as_str(), ".git" | ".hg" | ".svn")
            }
            _ => false,
        })
    };
    let rel = relative_posix(path, root);
    is_vcs(Path::new(&rel)) || is_vcs(path)
}

/// Resolve a path for read-only tools. Relative paths remain confined to `root`, while
/// explicit local absolute paths (e.g. `C:/...`, `D:/...`, `~/...`) are allowed when
/// `ZS_ALLOW_DISK_READS=1`. Network UNC paths and sensitive secret files remain rejected.
pub fn resolve_read_target(rel_or_abs: &str, root: &Path) -> Result<PathBuf, String> {
    let resolved = if rel_or_abs.trim().is_empty() {
        normalize_target(".", root)?
    } else {
        let expanded = expand_tilde(rel_or_abs);
        let cand = expanded.as_deref().unwrap_or_else(|| Path::new(rel_or_abs));
        if !cand.is_absolute() {
            normalize_target(rel_or_abs, root)?
        } else if let Some(cand_str) = cand.to_str()
            && let Ok(inside) = normalize_target(cand_str, root)
        {
            inside
        } else {
            if !allow_disk_reads() || !is_local_absolute(cand) {
                return Err(format!("Path escapes workspace root: {rel_or_abs}"));
            }
            let r = resolve_with_existing_ancestors(cand)?;
            if !is_local_absolute(&r) {
                return Err(format!("Path escapes workspace root: {rel_or_abs}"));
            }
            r
        }
    };
    if is_sensitive_path(&resolved) {
        return Err(format!("Access to sensitive file is blocked: {rel_or_abs}"));
    }
    Ok(resolved)
}

pub fn display_target(path: &Path, root: &Path) -> String {
    if strip_prefix_ci(path, root).is_some() {
        relative_posix(path, root)
    } else {
        path.to_string_lossy().replace('\\', "/")
    }
}

/// Resolve symlinks/junctions along all existing ancestor components so non-existent
/// children beneath a link cannot escape the workspace root.
fn resolve_with_existing_ancestors(path: &Path) -> Result<PathBuf, String> {
    let mut cur = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(p) => cur.push(p.as_os_str()),
            Component::RootDir => cur.push(comp.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if let Some(canon) = canonical_clean(&cur) {
                    cur = canon;
                }
                cur.pop();
            }
            Component::Normal(seg) => {
                cur.push(seg);
                if let Some(canon) = canonical_clean(&cur) {
                    cur = canon;
                } else if let Ok(meta) = fs::symlink_metadata(&cur)
                    && meta.file_type().is_symlink()
                {
                    return Err(format!("Cannot resolve symlink target: {}", path.display()));
                }
            }
        }
    }
    Ok(cur)
}

/// Resolve a path (including existing symlink/junction parents for targets that may not exist yet)
/// and guarantee it stays within `root`.
pub fn normalize_target(rel_or_abs: &str, root: &Path) -> Result<PathBuf, String> {
    let raw = if rel_or_abs.is_empty() {
        PathBuf::from(".")
    } else {
        PathBuf::from(rel_or_abs)
    };
    let joined = if raw.is_absolute() { raw } else { root.join(raw) };

    let resolved = resolve_with_existing_ancestors(&joined)?;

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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("snapgent_ws_{label}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        canonical_clean(&dir).unwrap_or(dir)
    }

    #[test]
    fn extract_folder_from_storage_reads_last_active_and_opened() {
        let root = temp_dir("storage");
        let p1 = root.join("proj1");
        let p2 = root.join("proj2");
        fs::create_dir_all(&p1).unwrap();
        fs::create_dir_all(&p2).unwrap();

        let to_uri = |p: &Path| {
            let s = p.to_string_lossy().replace('\\', "/");
            if s.starts_with('/') {
                format!("file://{s}")
            } else {
                format!("file:///{s}")
            }
        };

        let data = json!({
            "windowsState": {
                "lastActiveWindow": { "folder": to_uri(&p1) },
                "openedWindows": [{ "folder": to_uri(&p2) }]
            }
        });
        assert_eq!(extract_folder_from_storage(&data), Some(p1));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_jetbrains_project_prefers_opened_then_latest_timestamp() {
        let root = temp_dir("jetbrains");
        let old_closed = root.join("old-closed");
        let newer_closed = root.join("newer-closed");
        let open_proj = root.join("open-proj");
        fs::create_dir_all(&old_closed).unwrap();
        fs::create_dir_all(&newer_closed).unwrap();
        fs::create_dir_all(&open_proj).unwrap();

        let xml = format!(
            r#"<application>
  <component name="RecentProjectsManager">
    <option name="additionalInfo">
      <map>
        <entry key="{}">
          <value>
            <RecentProjectMetaInfo projectWorkspaceId="1">
              <option name="projectOpenTimestamp" value="1000" />
            </RecentProjectMetaInfo>
          </value>
        </entry>
        <entry key="$USER_HOME$/open-proj">
          <value>
            <RecentProjectMetaInfo opened="true" projectWorkspaceId="2">
              <option name="projectOpenTimestamp" value="2000" />
            </RecentProjectMetaInfo>
          </value>
        </entry>
        <entry key="{}">
          <value>
            <RecentProjectMetaInfo projectWorkspaceId="3">
              <option name="projectOpenTimestamp" value="9999" />
            </RecentProjectMetaInfo>
          </value>
        </entry>
      </map>
    </option>
  </component>
</application>"#,
            old_closed.display(),
            newer_closed.display()
        );

        assert_eq!(
            extract_jetbrains_project_with_home(&xml, Some(&root)),
            Some(open_proj)
        );

        let closed_only = xml.replace("opened=\"true\"", "");
        assert_eq!(
            extract_jetbrains_project_with_home(&closed_only, Some(&root)),
            Some(newer_closed)
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_antigravity_workspace_decodes_length_prefixed_proto_uri() {
        let root = temp_dir("antigravity");
        let proj = root.join("my_project");
        fs::create_dir_all(&proj).unwrap();

        let s = proj.to_string_lossy().replace('\\', "/");
        let uri = if s.starts_with('/') {
            format!("file://{s}")
        } else {
            format!("file:///{s}")
        };
        let uri_bytes = uri.as_bytes();
        assert!(uri_bytes.len() < 128);

        let mut proto = Vec::new();
        proto.push(0x3a);
        proto.push(uri_bytes.len() as u8);
        proto.extend_from_slice(uri_bytes);
        proto.extend_from_slice(b"\x92\x01$df4740ed-645b-44ca-8136-a2237e0df1e2\xb0\x01");

        let app_storage = json!({
            "new-convo-last-selected-project": "df4740ed-645b-44ca-8136-a2237e0df1e2",
            "projectsOrder": "[\"df4740ed-645b-44ca-8136-a2237e0df1e2\"]"
        });

        assert_eq!(
            extract_antigravity_workspace_from_proto(&app_storage, &proto),
            Some(proj)
        );
        let _ = fs::remove_dir_all(&root);
    }
}
