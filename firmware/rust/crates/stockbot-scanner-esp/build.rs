fn main() {
    if std::env::var("IDF_PATH").is_err() {
        let version = std::env::var("ESP_IDF_VERSION").unwrap_or_else(|_| "v5.3.6".to_string());
        if let Some(idf_path) = idf_path_from_espressif(&version) {
            std::env::set_var("IDF_PATH", &idf_path);
        }
    }
    embuild::espidf::sysenv::output();
    println!("cargo:rustc-env=STOCKBOT_BUILD_SHA={}", build_sha());
    println!("cargo:rerun-if-env-changed=STOCKBOT_MATRIX");
    println!("cargo:rustc-check-cfg=cfg(matrix_load)");
    if std::env::var("STOCKBOT_MATRIX").as_deref() == Ok("1") {
        println!("cargo:rustc-cfg=matrix_load");
    }
    bench_ca();
    println!("cargo:rustc-check-cfg=cfg(atom_direct)");
    println!("cargo:rerun-if-env-changed=STOCKBOT_ATOM_DIRECT_URL");
    if let Ok(url) = std::env::var("STOCKBOT_ATOM_DIRECT_URL") {
        assert!(std::env::var_os("CARGO_FEATURE_ATOMS3LITE_U173_BENCH").is_some());
        assert!(std::env::var("STOCKBOT_BENCH_CA").is_ok_and(|v| !v.is_empty()));
        let host = url.strip_prefix("https://").and_then(|s| s.strip_suffix(":47614"))
            .and_then(|s| s.parse::<std::net::Ipv4Addr>().ok());
        assert!(host.is_some_and(|ip| ip.is_private()), "Expected an isolated LAN TLS bench endpoint");
        println!("cargo:rustc-cfg=atom_direct");
    }
}

/// A bench build can trust one local certificate authority instead of the public ones, so a server
/// on the bench PC can be reached over TLS (`firmware/bench/README.md`).
fn bench_ca() {
    println!("cargo:rustc-check-cfg=cfg(bench_ca)");
    println!("cargo:rerun-if-env-changed=STOCKBOT_BENCH_CA");
    let Ok(path) = std::env::var("STOCKBOT_BENCH_CA") else {
        return;
    };
    if path.is_empty() {
        return;
    }
    println!("cargo:rerun-if-changed={path}");
    let mut pem = std::fs::read(&path).expect("STOCKBOT_BENCH_CA names a readable file");
    pem.push(0);
    let out = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    std::fs::write(std::path::Path::new(&out).join("bench_ca.pem"), pem)
        .expect("OUT_DIR is writable");
    println!("cargo:rustc-cfg=bench_ca");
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
