//! Agent access decisions, appended to `agent-access.log` in the app's log
//! folder so the owner can see who was let in or refused. Each line is one
//! JSON record of ids and codes only: never a message's content.
use serde::{Deserialize, Serialize};
use std::io::Write;
use tauri::Manager;

/// Past this size the log moves to `agent-access.log.1`, replacing the last.
const MAX_BYTES: u64 = 1024 * 1024;
const LOG: &str = "agent-access.log";
const ROTATED: &str = "agent-access.log.1";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Source {
    Dm,
    ChannelMention,
    Unknown,
    Queue,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Allowed,
    Denied,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Reason {
    Owner,
    Workflow,
    Collaborator,
    NotAllowed,
    Unverified,
    PolicyError,
    RuntimeUnsupported,
    Revoked,
    QueueFull,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Grant {
    Person,
    Channel,
    Dm,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Record {
    at: u64,
    agent: String,
    author: String,
    source: Source,
    decision: Decision,
    reason: Reason,
    event: String,
    channel: Option<String>,
    grant: Option<Grant>,
    revision: Option<u64>,
}

fn hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A local agent's key: its pubkey, then `@host` for an agent in a community
/// that isn't its owner's own, as `AGENT_KEY` in features/agents/membership.ts.
fn agent_key(value: &str) -> bool {
    let (pubkey, host) = match value.split_once('@') {
        Some((pubkey, host)) => (pubkey, Some(host)),
        None => (value, None),
    };
    hex64(pubkey)
        && host.is_none_or(|host| {
            (1..=512).contains(&host.len())
                && host.bytes().all(|b| {
                    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'%' | b'-')
                })
        })
}

fn channel_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

impl Record {
    /// Ids and codes only, so nothing free-form reaches the file.
    fn valid(&self) -> bool {
        agent_key(&self.agent)
            && hex64(&self.author)
            && hex64(&self.event)
            && self.channel.as_deref().is_none_or(channel_id)
    }
}

#[tauri::command]
pub(crate) fn agent_access_log_append<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    webview: tauri::Webview<R>,
    records: Vec<serde_json::Value>,
) -> Result<usize, String> {
    if webview.label() != "main" {
        return Err("Invalid agent access log request".into());
    }
    let directory = app.path().app_log_dir().map_err(|e| e.to_string())?;
    append(&directory, records)
}

/// Appends the valid records and returns how many; each malformed one is
/// dropped alone, so one bad record never costs the rest of its batch.
fn append(directory: &std::path::Path, records: Vec<serde_json::Value>) -> Result<usize, String> {
    if records.is_empty() || records.len() > 100 {
        return Err("Invalid agent access log records".into());
    }
    let records: Vec<Record> = records
        .into_iter()
        .filter_map(|value| serde_json::from_value::<Record>(value).ok())
        .filter(Record::valid)
        .collect();
    if records.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let path = directory.join(LOG);
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > MAX_BYTES) {
        std::fs::rename(&path, directory.join(ROTATED)).map_err(|e| e.to_string())?;
    }
    let mut lines = Vec::new();
    for record in &records {
        serde_json::to_writer(&mut lines, record).map_err(|e| e.to_string())?;
        lines.push(b'\n');
    }
    let mut options = std::fs::OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path).map_err(|e| e.to_string())?;
    file.write_all(&lines).map_err(|e| e.to_string())?;
    Ok(records.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> serde_json::Value {
        serde_json::json!({
            "at": 1_796_688_189u64,
            "agent": "c".repeat(64),
            "author": "b".repeat(64),
            "source": "channel_mention",
            "decision": "denied",
            "reason": "not_allowed",
            "event": "e".repeat(64),
            "channel": "3a5e82ef-e1e8-4ea8-9193-b4efc1b6d23a",
            "revision": 2
        })
    }

    #[test]
    fn appends_one_line_per_decision_and_rotates_past_its_limit() {
        let directory = tempfile::tempdir().unwrap();
        append(directory.path(), vec![record(), record()]).unwrap();
        append(directory.path(), vec![record()]).unwrap();
        let path = directory.path().join(LOG);
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text.lines().count(), 3);
        let line: serde_json::Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
        assert_eq!(line["reason"], "not_allowed");
        assert_eq!(line["source"], "channel_mention");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        std::fs::write(&path, vec![b'x'; (MAX_BYTES + 1) as usize]).unwrap();
        append(directory.path(), vec![record()]).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 1);
        assert!(directory.path().join(ROTATED).exists());
    }

    #[test]
    fn drops_each_record_with_content_or_free_text_and_keeps_the_rest() {
        let directory = tempfile::tempdir().unwrap();
        let mut bad = Vec::new();
        for (key, value) in [
            ("content", "private message"),
            ("reason", "private message"),
            ("author", "private message"),
            ("event", "e"),
            ("channel", "has space and text"),
            ("agent", "c@not a host"),
        ] {
            let mut record = record();
            record[key] = value.into();
            bad.push(record);
        }
        let mut remote = record();
        remote["agent"] = format!("{}@relay.example.com", "c".repeat(64)).into();
        let mut batch = bad.clone();
        batch.push(remote);
        assert_eq!(append(directory.path(), batch).unwrap(), 1);
        let text = std::fs::read_to_string(directory.path().join(LOG)).unwrap();
        assert_eq!(text.lines().count(), 1);
        assert!(text.contains("@relay.example.com"));
        assert!(!text.contains("private message"));
        assert_eq!(append(directory.path(), bad).unwrap(), 0);
        assert!(append(directory.path(), vec![]).is_err());
    }
}
