// Modified by aiGentis - Gentis Global Services, 2026.
//! Names every Keychain item under `BUZZ_KEYCHAIN_PREFIX` when set at build
//! time, so a pilot build keeps apart from the installed app (REQ-005). An
//! empty or foreign override fails the build.
#[path = "src/keychain_prefix.rs"]
mod keychain_prefix;

fn main() {
    println!("cargo:rerun-if-env-changed=BUZZ_KEYCHAIN_PREFIX");
    // Naming a rerun trigger stops Cargo watching the package; keep the validation watched.
    println!("cargo:rerun-if-changed=src/keychain_prefix.rs");
    println!("cargo:rerun-if-changed=build.rs");
    let raw = match std::env::var("BUZZ_KEYCHAIN_PREFIX") {
        Ok(raw) => Some(raw),
        Err(std::env::VarError::NotPresent) => None,
        Err(std::env::VarError::NotUnicode(_)) => {
            panic!("BUZZ_KEYCHAIN_PREFIX is not valid UTF-8")
        }
    };
    match keychain_prefix::resolve(raw.as_deref()) {
        Ok((prefix, legacy)) => {
            println!("cargo:rustc-env=BUZZ_KEYCHAIN_PREFIX_RESOLVED={prefix}");
            println!("cargo:rustc-env=BUZZ_KEYCHAIN_LEGACY_PREFIX_RESOLVED={legacy}");
        }
        Err(error) => panic!("{error}"),
    }
}
