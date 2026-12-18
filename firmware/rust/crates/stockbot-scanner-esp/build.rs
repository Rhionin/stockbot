fn main() {
    if std::env::var("IDF_PATH").is_err() {
        let version = std::env::var("ESP_IDF_VERSION").unwrap_or_else(|_| "v5.3.6".to_string());
        if let Some(idf_path) = idf_path_from_espressif(&version) {
            std::env::set_var("IDF_PATH", &idf_path);
        }
    }
    embuild::espidf::sysenv::output();
    println!("cargo:rustc-env=STOCKBOT_BUILD_SHA={}", build_sha());
}

/// Which source this image was built from, so telemetry can be grouped by build.
fn build_sha() -> String {
    println!("cargo:rerun-if-env-changed=STOCKBOT_BUILD_SHA");
    println!("cargo:rerun-if-env-changed=GITHUB_SHA");
    let from_env = ["STOCKBOT_BUILD_SHA", "GITHUB_SHA"]
        .into_iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.is_empty()));
    let sha = from_env.or_else(|| {
        git(&["rev-parse", "HEAD"]).map(|head| {
            match git(&["status", "--porcelain", "--untracked-files=no"]) {
                Some(changes) if !changes.is_empty() => format!("{:.12}-dirty", head),
                _ => head,
            }
        })
    });
    let sha = sha.unwrap_or_else(|| "unknown".to_string());
    if sha.ends_with("-dirty") {
        sha
    } else {
        format!("{:.12}", sha)
    }
}

fn git(args: &[&str]) -> Option<String> {
    let output = std::process::Command::new("git").args(args).output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn idf_path_from_espressif(esp_idf_version: &str) -> Option<String> {
    let home = std::env::var("HOME").ok()?;
    let root = std::path::Path::new(&home).join(".espressif");
    let candidates = [
        root.join("esp-idf").join(esp_idf_version),
        root.join("esp-idf").join(esp_idf_version).join("esp-idf"),
        root.join("esp-idf"),
    ];
    for path in candidates {
        if path.join("tools/idf.py").exists() {
            return Some(path.to_string_lossy().into_owned());
        }
    }
    None
}
