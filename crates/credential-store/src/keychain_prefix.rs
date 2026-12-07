// Modified by aiGentis - Gentis Global Services, 2026.
//! The build-time prefix every Keychain item is named under (REQ-005). Shared
//! with `build.rs`, which refuses an invalid override so it never compiles.

/// The installed app's prefix.
pub const DEFAULT: &str = "com.colmenis.buzz.desktop";
/// The installed app's items from before 1.0.
pub const DEFAULT_LEGACY: &str = "dev.local.buzz.foundation";

/// The prefix and the pre-1.0 prefix for `BUZZ_KEYCHAIN_PREFIX`, if set. An
/// override must name a child of the release prefix, and gets its own pre-1.0
/// prefix so it never copies or locks the installed app's older items.
pub fn resolve(raw: Option<&str>) -> Result<(String, String), String> {
    let Some(raw) = raw else {
        return Ok((DEFAULT.to_string(), DEFAULT_LEGACY.to_string()));
    };
    let valid = raw
        .strip_prefix(DEFAULT)
        .and_then(|rest| rest.strip_prefix('.'))
        .is_some_and(|rest| {
            rest.split('.').all(|label| {
                !label.is_empty()
                    && label
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            })
        });
    if !valid {
        return Err(format!(
            "BUZZ_KEYCHAIN_PREFIX must be {DEFAULT}.<label>[.<label>...] with lowercase \
             letters, digits and hyphens; got {raw:?}"
        ));
    }
    Ok((raw.to_string(), format!("{raw}.legacy")))
}
