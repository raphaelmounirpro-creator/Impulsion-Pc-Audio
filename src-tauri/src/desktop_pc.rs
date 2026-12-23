use crate::{
    error::{AppError, Result},
    library::fail,
    net,
};
use serde_json::Value;
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager,
};
use tokio::sync::watch;
use url::Url;
pub fn tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Ouvrir Impulsion Music", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "toggle", "Lecture ou pause", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &play, &quit])?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Impulsion Music")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
            "toggle" => {
                let _ = app.emit("transport", "toggle");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
#[tauri::command]
pub fn window_action(app: tauri::AppHandle, action: String) -> Result<()> {
    let w = app
        .get_webview_window("main")
        .ok_or_else(|| fail("Fenêtre indisponible."))?;
    match action.as_str() {
        "hide" => w.hide(),
        "quit" => {
            app.exit(0);
            Ok(())
        }
        "float" | "normal" => {
            let mini = action == "float";
            w.set_always_on_top(mini).map_err(AppError::internal)?;
            w.set_min_size(Some(tauri::LogicalSize::new(
                480.,
                if mini { 105. } else { 460. },
            )))
            .map_err(AppError::internal)?;
            w.set_size(tauri::LogicalSize::new(
                if mini { 740. } else { 1180. },
                if mini { 112. } else { 810. },
            ))
        }
        _ => Ok(()),
    }
    .map_err(AppError::internal)
}
#[tauri::command]
pub async fn lookup(
    title: String,
    artist: String,
    album: String,
    release: Option<String>,
    release_group: Option<String>,
    wifi: bool,
) -> Result<Value> {
    if wifi {
        return Err(fail(
            "En attente du Wi-Fi. Le trajet réseau ne peut pas être garanti sur ce PC.",
        ));
    }
    let (_tx, mut rx) = watch::channel(false);
    net::run(
        &mut rx,
        Duration::from_secs(22),
        move |client| {
            if let Some((kind, id)) = release
                .map(|id| ("release", id))
                .or_else(|| release_group.map(|id| ("release-group", id)))
            {
                let id = uuid::Uuid::parse_str(&id).map_err(AppError::internal)?;
                let url = Url::parse(&format!(
                    "https://coverartarchive.org/{kind}/{id}/front-500"
                ))
                .map_err(AppError::internal)?;
                return Ok(Value::String(crate::mp3_tags::data_url(&client.image(
                    &url,
                    &["coverartarchive.org", "archive.org"],
                    5 << 20,
                )?)?));
            }
            let mut url =
                Url::parse("https://musicbrainz.org/ws/2/recording").map_err(AppError::internal)?;
            let query = [("recording", title), ("artist", artist), ("release", album)]
                .into_iter()
                .filter(|(_, s)| !s.is_empty())
                .map(|(key, s)| {
                    format!(
                        "{key}:\"{}\"",
                        s.replace(['\\', '"'], " ")
                            .chars()
                            .take(200)
                            .collect::<String>()
                    )
                })
                .collect::<Vec<_>>()
                .join(" AND ");
            url.query_pairs_mut()
                .append_pair("query", &query)
                .append_pair("fmt", "json")
                .append_pair("limit", "6");
            let v = client.json(&url, &["musicbrainz.org"])?;
            Ok(v["recordings"].clone())
        },
        |_| {},
    )
    .await
}
#[cfg(test)]
mod tests {
    #[tokio::test]
    #[ignore = "service public Cover Art Archive"]
    async fn public_cover_image() {
        // Orelsan, La fête est finie (édition numérique de 2017).
        let image = super::lookup(
            String::new(),
            String::new(),
            String::new(),
            Some("3fc5e182-8af1-4ad4-838c-5ae912cdaed2".into()),
            None,
            false,
        )
        .await
        .unwrap();
        let url = image.as_str().unwrap();
        assert!(url.starts_with("data:image/"));
        println!("Pochette · {} caractères", url.len());
    }

    #[tokio::test]
    #[ignore = "services publics MusicBrainz et Cover Art Archive"]
    async fn public_album_cover() {
        let results = super::lookup(
            "Basique".into(),
            "Orelsan".into(),
            String::new(),
            None,
            None,
            false,
        )
        .await
        .unwrap();
        let recording = results
            .as_array()
            .unwrap()
            .iter()
            .find(|r| {
                r["title"] == "Basique"
                    && r["artist-credit"][0]["name"]
                        .as_str()
                        .is_some_and(|s| s.eq_ignore_ascii_case("Orelsan"))
                    && r["score"].as_u64().is_some_and(|score| score >= 90)
            })
            .expect("Enregistrement de Basique par Orelsan");
        let releases = recording["releases"].as_array().unwrap();
        let edition = releases
            .iter()
            .find(|r| {
                r["release-group"]["primary-type"] == "Album"
                    && r["release-group"]["secondary-types"]
                        .as_array()
                        .is_none_or(Vec::is_empty)
            })
            .unwrap_or(&releases[0]);
        let id = edition["id"].as_str().unwrap();
        let group = edition["release-group"]["id"].as_str();
        for (release, release_group) in [(Some(id), None), (None, group)] {
            if release.is_none() && release_group.is_none() {
                break;
            }
            let result = super::lookup(
                String::new(),
                String::new(),
                String::new(),
                release.map(str::to_owned),
                release_group.map(str::to_owned),
                false,
            )
            .await;
            match result {
                Ok(image) => {
                    let url = image.as_str().unwrap();
                    assert!(url.starts_with("data:image/"));
                    println!("{} · {} caractères", edition["title"], url.len());
                    return;
                }
                Err(e) if e.code == "MEDIA_UNAVAILABLE" => {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                }
                Err(e) => panic!("{e:?}"),
            }
        }
        panic!("Pochette indisponible pour {}", edition["title"]);
    }

    #[tokio::test]
    #[ignore = "service public facultatif"]
    async fn public_playlist() {
        let (_tx, mut rx) = tokio::sync::watch::channel(false);
        let c = crate::catalog::import("https://www.deezer.com/fr/playlist/3155776842", &mut rx)
            .await
            .unwrap();
        println!("{} titres, partielle {}", c.tracks.len(), c.partial);
        assert!(!c.tracks.is_empty());
    }
}
#[cfg(test)]
mod download_test {
    use crate::{
        domain::{DownloadRequest, Settings, Status},
        engine,
        queue::Queue,
        storage::Storage,
        tools::Tools,
    };
    #[tokio::test]
    #[ignore = "transfert réseau CC0"]
    async fn cc0() {
        let temp = tempfile::tempdir().unwrap();
        let tools = Tools::load("binaries".into());
        let dest = temp.path().display().to_string();
        let url = "https://upload.wikimedia.org/wikipedia/commons/a/ad/Inherently_funny_word.opus";
        let (_sender, mut cancel) = tokio::sync::watch::channel(false);
        let media = engine::analyze(&tools, url, 1, &mut cancel).await.unwrap();
        let store = Storage::open(&temp.path().join("test.sqlite")).unwrap();
        let q = Queue::new(
            store,
            tools.clone(),
            Settings {
                destination: dest.clone(),
                audio_format: "mp3".into(),
                video_format: "mp4".into(),
                mp3_bitrate: 320,
                concurrency: 1,
                metadata: true,
            },
            |_| {},
        )
        .unwrap();
        q.remember_analysis(&media).unwrap();
        let t = q
            .enqueue(
                DownloadRequest {
                    url: url.into(),
                    title: media.title,
                    kind: "audio".into(),
                    format: "mp3".into(),
                    bitrate: 320,
                    quality: 0,
                    destination: dest,
                    metadata: true,
                    tags: None,
                },
                false,
            )
            .unwrap();
        q.start();
        for _ in 0..600 {
            let task = q.tasks().unwrap().remove(0);
            if task.status.terminal() {
                assert_eq!(task.status, Status::Completed, "{:?}", task.error);
                let path = q.path(&t.id).unwrap();
                println!("{} octets", path.metadata().unwrap().len());
                crate::library::audio(&path, &tools.verified("ffmpeg").unwrap(), true).unwrap();
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await
        }
        panic!("Délai dépassé")
    }
}
