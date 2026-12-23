use crate::{
    catalog::{self, CatalogTrack},
    domain::{OutputOptions, Status, Task},
    error::Result,
    net, security,
    storage::Storage,
};
use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::ItemKey,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};
use tokio::sync::{watch, Mutex};

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Code {
    pub value: String,
    pub explicit: Option<bool>,
}

fn normalized(raw: &str) -> Option<String> {
    let code = raw.trim().replace('-', "").to_ascii_uppercase();
    let b = code.as_bytes();
    (b.len() == 12
        && b[..2].iter().all(u8::is_ascii_alphabetic)
        && b[2..5].iter().all(u8::is_ascii_alphanumeric)
        && b[5..].iter().all(u8::is_ascii_digit))
    .then_some(code)
}

fn spotify_code(html: &str, id: &str) -> Option<Code> {
    let page: Value = serde_json::from_str(catalog::spotify_script(html, "__NEXT_DATA__")?).ok()?;
    let item = page.pointer("/props/pageProps/pageData/entityData")?;
    if item["provider"] != "spotify" || item["type"] != "song" || item["id"] != id {
        return None;
    }
    let explicit = match item["explicitness"].as_str() {
        Some("explicit") => Some(true),
        Some("not_explicit") => Some(false),
        _ => None,
    };
    Some(Code {
        value: normalized(item["isrc"].as_str()?)?,
        explicit,
    })
}

struct Local {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
    duration: f64,
    code: Option<String>,
    catalog: Option<String>,
    artist: String,
    title: String,
}

#[derive(Default)]
pub(crate) struct Index {
    files: Vec<Local>,
    // Serialize metadata requests, share misses within a batch, and back off on HTTP 429.
    lookup: Mutex<Lookup>,
}

#[derive(Default)]
struct Lookup {
    missed: HashSet<String>,
    retry_after: Option<Instant>,
}

fn artist_key(s: &str) -> String {
    s.split(',').next().unwrap_or("").trim().to_lowercase()
}

impl Index {
    pub fn build(output: OutputOptions, tasks: Vec<Task>, music: Option<PathBuf>) -> Result<Self> {
        let request = output.clone().request(String::new());
        request.validate()?;
        let mut index = Self::default();
        if output.kind != "audio" {
            return Ok(index);
        }
        let mut roots = vec![PathBuf::from(&output.destination)];
        roots.extend(music);
        let mut history = HashMap::new();
        for t in tasks {
            if t.status != Status::Completed || t.request.kind != "audio" {
                continue;
            }
            roots.push(PathBuf::from(&t.request.destination));
            if let (Some(path), Some(catalog)) = (t.path, t.details.catalog_track) {
                history.insert(
                    PathBuf::from(path),
                    (
                        catalog,
                        t.request.title,
                        t.details.creator.unwrap_or_default(),
                    ),
                );
            }
        }
        roots.sort();
        roots.dedup();
        let mut visited = HashSet::new();
        while let Some(dir) = roots.pop() {
            let Ok(dir) = security::destination(&dir.to_string_lossy()) else {
                continue;
            };
            if !visited.insert(dir.clone()) {
                continue;
            }
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                let Ok(meta) = std::fs::symlink_metadata(&p) else {
                    continue;
                };
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    continue;
                }
                if meta.is_dir() {
                    if !entry.file_name().to_string_lossy().starts_with('.') {
                        roots.push(p)
                    }
                    continue;
                }
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if !meta.is_file()
                    || meta.len() > 512 * 1024 * 1024
                    || !["mp3", "m4a", "flac", "opus", "ogg", "wav"].contains(&ext.as_str())
                    || (output.format != "original" && ext != output.format)
                {
                    continue;
                }
                let Ok(probe) = Probe::open(&p) else { continue };
                let Ok(audio) = probe
                    .options(ParseOptions::new().read_cover_art(false))
                    .read()
                else {
                    continue;
                };
                let props = audio.properties();
                if output.format == "mp3"
                    && !props
                        .audio_bitrate()
                        .is_some_and(|b| b.abs_diff(output.bitrate.into()) <= 2)
                {
                    continue;
                }
                let code = audio
                    .tags()
                    .iter()
                    .find_map(|tag| tag.get_string(&ItemKey::Isrc).and_then(normalized));
                let record = history.get(&p);
                if code.is_none() && record.is_none() {
                    continue;
                }
                let Ok(modified) = meta.modified() else {
                    continue;
                };
                index.files.push(Local {
                    path: p,
                    size: meta.len(),
                    modified,
                    duration: props.duration().as_secs_f64(),
                    code,
                    catalog: record.map(|r| r.0.clone()),
                    title: record.map(|r| r.1.to_lowercase()).unwrap_or_default(),
                    artist: record.map(|r| artist_key(&r.2)).unwrap_or_default(),
                });
            }
        }
        Ok(index)
    }

    pub(crate) async fn code(
        &self,
        store: &Storage,
        url: &str,
        cancel: &mut watch::Receiver<bool>,
    ) -> Option<Code> {
        let url = catalog::track_identity(url)?;
        if let Some(code) = store.recording_code(&url).ok()? {
            return Some(code);
        }
        let mut state = self.lookup.lock().await;
        if *cancel.borrow()
            || state.missed.contains(&url)
            || state.retry_after.is_some_and(|t| t > Instant::now())
        {
            return None;
        }
        if let Some(code) = store.recording_code(&url).ok()? {
            return Some(code);
        }
        let key = url.clone();
        let response = net::run(
            cancel,
            Duration::from_secs(8),
            move |client| {
                let id = key.rsplit('/').next().unwrap_or("");
                if key.starts_with("https://open.spotify.com/track/") {
                    let page = url::Url::parse(&format!("https://song.link/s/{id}")).unwrap();
                    let data = client.read(&page, &["song.link"], "text/html", 2 * 1024 * 1024)?;
                    Ok(spotify_code(&String::from_utf8_lossy(&data), id))
                } else {
                    let page =
                        url::Url::parse(&format!("https://api.deezer.com/track/{id}")).unwrap();
                    let item = client.json(&page, &["api.deezer.com"])?;
                    Ok(
                        (item["id"].as_u64().map(|n| n.to_string()).as_deref() == Some(id))
                            .then(|| {
                                Some(Code {
                                    value: normalized(item["isrc"].as_str()?)?,
                                    explicit: item["explicit_lyrics"].as_bool(),
                                })
                            })
                            .flatten(),
                    )
                }
            },
            |_| {},
        )
        .await;
        match response {
            Ok(Some(code)) => {
                let _ = store.save_recording_code(&url, &code);
                Some(code)
            }
            Err(error)
                if matches!(
                    error.code.as_str(),
                    "MEDIA_RATE_LIMITED" | "NETWORK_ERROR" | "PROCESS_TIMEOUT"
                ) =>
            {
                state.retry_after = Some(Instant::now() + Duration::from_secs(60));
                None
            }
            _ => {
                state.missed.insert(url);
                None
            }
        }
    }

    pub async fn find(
        &self,
        store: &Storage,
        track: &CatalogTrack,
        cancel: &mut watch::Receiver<bool>,
    ) -> Option<PathBuf> {
        let duration = track.duration.filter(|v| v.is_finite() && *v > 0.0)?;
        let artist = artist_key(track.artist.as_deref().unwrap_or(""));
        let title = track.title.to_lowercase();
        let nearby = || {
            self.files
                .iter()
                .filter(|f| (f.duration - duration).abs() <= 2.0)
        };
        if nearby().next().is_none() {
            return None;
        }
        let target = self.code(store, &track.url, cancel).await?;
        let mut candidates: Vec<_> = nearby().collect();
        candidates.sort_by_cached_key(|file| {
            let known = file.code.is_some()
                || file
                    .catalog
                    .as_ref()
                    .is_some_and(|url| store.recording_code(url).ok().flatten().is_some());
            (!known, file.artist != artist && file.title != title)
        });
        let mut found = None;
        for file in candidates {
            if *cancel.borrow() {
                return None;
            }
            let matched = if let Some(code) = &file.code {
                code == &target.value
            } else if let Some(url) = &file.catalog {
                let known = self.code(store, url, cancel).await;
                known.is_some_and(|c| {
                    c.value == target.value
                        && c.explicit.zip(target.explicit).is_none_or(|(a, b)| a == b)
                })
            } else {
                false
            };
            if matched && unchanged(file) {
                if found.is_some() {
                    return None;
                }
                found = Some(file.path.clone());
            }
        }
        found
    }
}

fn unchanged(file: &Local) -> bool {
    security::local_file(Path::new(&file.path), security::MEDIA_EXTENSIONS).is_ok_and(|p| {
        p.metadata()
            .is_ok_and(|m| m.len() == file.size && m.modified().ok() == Some(file.modified))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_codes_and_catalog_identity() {
        assert_eq!(
            normalized("gb-um7-10-29619").as_deref(),
            Some("GBUM71029619")
        );
        assert!(normalized("GBUM7notcode").is_none());
        let html = r#"<script id="__NEXT_DATA__">{"props":{"pageProps":{"pageData":{"entityData":{"provider":"spotify","type":"song","id":"one","isrc":"GBUM71029619","explicitness":"not_explicit"}}}}}</script>"#;
        assert_eq!(spotify_code(html, "one").unwrap().explicit, Some(false));
        assert!(spotify_code(html, "two").is_none());
    }

    #[tokio::test]
    async fn matched_file_must_still_exist_and_fit_the_recording() {
        let temp = tempfile::tempdir().unwrap();
        let db = Storage::open(&temp.path().join("test.db")).unwrap();
        let track = CatalogTrack {
            url: "https://open.spotify.com/track/6U7GUjtamt2P0LcFod1dBT".into(),
            artist: None,
            title: "Autre titre".into(),
            duration: Some(262.0),
            cover_url: None,
        };
        let code = Code {
            value: "USC4R0513739".into(),
            explicit: Some(false),
        };
        db.save_recording_code(&track.url, &code).unwrap();
        let path = temp.path().join("local.mp3");
        std::fs::write(&path, b"fixture").unwrap();
        let meta = path.metadata().unwrap();
        let mut index = Index::default();
        index.files.push(Local {
            path: path.clone(),
            size: meta.len(),
            modified: meta.modified().unwrap(),
            duration: 262.0,
            code: Some(code.value),
            catalog: None,
            artist: String::new(),
            title: String::new(),
        });
        let (_tx, mut cancel) = watch::channel(false);
        assert!(index.find(&db, &track, &mut cancel).await.is_some());
        index.files[0].duration = 30.0;
        assert!(index.find(&db, &track, &mut cancel).await.is_none());
        index.files[0].duration = 262.0;
        std::fs::remove_file(path).unwrap();
        assert!(index.find(&db, &track, &mut cancel).await.is_none());
    }

    #[tokio::test]
    #[ignore = "contrôle des rapprochements sur des fichiers locaux fournis pour la vérification"]
    async fn local_recording_catalog_audit() {
        let root = PathBuf::from(std::env::var("AUDIOFORGE_LOCAL_AUDIT").unwrap());
        let rows: Vec<Value> =
            serde_json::from_slice(&std::fs::read(root.join("isrc-fixture.json")).unwrap())
                .unwrap();
        let codes: HashMap<String, Value> =
            serde_json::from_slice(&std::fs::read(root.join("codes.json")).unwrap()).unwrap();
        let temp = tempfile::tempdir().unwrap();
        let db = Storage::open(&temp.path().join("audit.db")).unwrap();
        for (url, entry) in codes {
            if let Some(value) = entry["isrc"].as_str().and_then(normalized) {
                db.save_recording_code(
                    &url,
                    &Code {
                        value,
                        explicit: entry["explicit"].as_str().map(|s| s == "explicit"),
                    },
                )
                .unwrap();
            }
        }
        let tasks = rows
            .iter()
            .map(|row| serde_json::from_value(row["task"].clone()).unwrap())
            .collect();
        let output = OutputOptions {
            kind: "audio".into(),
            format: "mp3".into(),
            bitrate: 192,
            quality: 0,
            metadata: true,
            destination: temp.path().to_string_lossy().into_owned(),
        };
        let index = Index::build(output, tasks, None).unwrap();
        let (_tx, mut cancel) = watch::channel(false);
        for row in rows {
            let track: CatalogTrack = serde_json::from_value(row["track"].clone()).unwrap();
            let found = index
                .find(&db, &track, &mut cancel)
                .await
                .expect(&track.title);
            assert!(same_file::is_same_file(found, row["expected"].as_str().unwrap()).unwrap());
        }
    }

    #[tokio::test]
    #[ignore = "contrôle de la lecture ISRC en ligne et de la balise d’un MP3 local"]
    async fn network_isrc_tag_and_catalog() {
        let temp = tempfile::tempdir().unwrap();
        let db = Storage::open(&temp.path().join("audit.db")).unwrap();
        let file = temp.path().join("autre nom.mp3");
        let ffmpeg =
            crate::tools::Tools::load(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"))
                .verified("ffmpeg")
                .unwrap();
        assert!(std::process::Command::new(ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=44100:cl=stereo",
                "-t",
                "262.8",
                "-codec:a",
                "libmp3lame",
                "-b:a",
                "192k",
                "-metadata",
                "TSRC=USC4R0513739"
            ])
            .arg(&file)
            .status()
            .unwrap()
            .success());
        let index = Index::build(
            OutputOptions {
                kind: "audio".into(),
                format: "mp3".into(),
                bitrate: 192,
                quality: 0,
                metadata: true,
                destination: temp.path().to_string_lossy().into_owned(),
            },
            Vec::new(),
            None,
        )
        .unwrap();
        let (_tx, mut cancel) = watch::channel(false);
        for url in [
            "https://open.spotify.com/track/6U7GUjtamt2P0LcFod1dBT",
            "https://www.deezer.com/track/906864",
        ] {
            let track = CatalogTrack {
                url: url.into(),
                artist: None,
                title: "Mas Que Nada".into(),
                duration: Some(263.0),
                cover_url: None,
            };
            let code = index
                .code(&db, url, &mut cancel)
                .await
                .expect("Code du catalogue public");
            assert_eq!(code.value, "USC4R0513739");
            assert!(index.find(&db, &track, &mut cancel).await.is_some());
        }
    }
}
