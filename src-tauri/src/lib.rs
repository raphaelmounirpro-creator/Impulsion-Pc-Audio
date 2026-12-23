pub mod catalog;
mod desktop_pc;
pub mod domain;
pub mod engine;
pub mod error;
#[cfg(windows)]
mod extractors;
mod files;
pub mod install;
#[cfg(all(windows, feature = "desktop"))]
mod isrc;
pub mod library;
#[cfg(feature = "desktop")]
mod library_tags;
pub mod mp3_tags;
pub mod music_match;
mod native_media;
#[cfg(windows)]
mod net;
mod playlist;
pub mod process;
pub mod proxy;
pub mod queue;
pub mod recycle;
pub mod security;
pub mod sound;
#[cfg(all(windows, feature = "desktop"))]
mod spotify_web;
pub mod storage;
pub mod tools;

#[cfg(feature = "desktop")]
mod desktop {
    use crate::{
        domain::*,
        error::{AppError, Result},
        queue::Queue,
        storage::Storage,
        tools::Tools,
    };
    use std::sync::{Arc, Mutex};
    use tauri::{Emitter, Manager, State};
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::{watch, Semaphore, SemaphorePermit};
    use uuid::Uuid;
    type AppQueue = Arc<Queue>;

    /// At most one component installation; its sender allows cancellation.
    #[derive(Default)]
    struct Installer(Mutex<Option<watch::Sender<bool>>>);
    const MUSIC_RESOLUTION_LIMIT: usize = 3;
    struct MusicResolution {
        session: Mutex<Option<(Uuid, watch::Sender<bool>)>>,
        #[cfg(windows)]
        index: Mutex<Option<(Uuid, Arc<crate::isrc::Index>)>>,
        slots: Semaphore,
    }
    impl Default for MusicResolution {
        fn default() -> Self {
            Self {
                session: Mutex::new(None),
                #[cfg(windows)]
                index: Mutex::new(None),
                slots: Semaphore::new(MUSIC_RESOLUTION_LIMIT),
            }
        }
    }
    impl MusicResolution {
        fn start(&self) -> Result<Uuid> {
            let mut session = self.session.lock().map_err(AppError::internal)?;
            if session.is_some() {
                return Err(AppError::new(
                    "RESOLUTION_RUNNING",
                    "Une préparation de catalogue est déjà en cours.",
                ));
            }
            let (sender, _) = watch::channel(false);
            let id = Uuid::new_v4();
            *session = Some((id, sender));
            Ok(id)
        }

        fn reserve(
            &self,
            session_id: Uuid,
        ) -> Result<(SemaphorePermit<'_>, watch::Receiver<bool>)> {
            let session = self.session.lock().map_err(AppError::internal)?;
            let cancel = session
                .as_ref()
                .filter(|(id, _)| *id == session_id)
                .map(|(_, sender)| sender.subscribe())
                .ok_or_else(crate::process::cancelled)?;
            let slot = self.slots.try_acquire().map_err(|_| {
                AppError::new(
                    "RESOLUTION_RUNNING",
                    "Les recherches musicales occupent déjà toutes les places.",
                )
            })?;
            Ok((slot, cancel))
        }

        fn stop(&self, session_id: Uuid) -> Result<()> {
            let mut session = self.session.lock().map_err(AppError::internal)?;
            if session.as_ref().is_some_and(|(id, _)| *id == session_id) {
                if let Some((_, sender)) = session.take() {
                    sender.send_replace(true);
                    #[cfg(windows)]
                    self.index.lock().map_err(AppError::internal)?.take();
                }
            }
            Ok(())
        }
    }

    #[cfg(test)]
    #[test]
    fn music_resolution_limits_and_cancels_only_its_own_session() {
        let resolution = MusicResolution::default();
        let id = resolution.start().unwrap();
        let searches: Vec<_> = (0..MUSIC_RESOLUTION_LIMIT)
            .map(|_| resolution.reserve(id).unwrap())
            .collect();
        assert!(resolution.reserve(id).is_err());
        resolution.stop(id).unwrap();
        assert!(searches.iter().all(|(_, cancel)| *cancel.borrow()));
        assert_eq!(
            resolution.reserve(id).unwrap_err().code,
            "DOWNLOAD_CANCELLED"
        );
        let next = resolution.start().unwrap();
        resolution.stop(id).unwrap();
        drop(searches);
        assert!(!*resolution.reserve(next).unwrap().1.borrow());
    }
    struct InstallGuard<'a>(&'a Mutex<Option<watch::Sender<bool>>>);
    impl Drop for InstallGuard<'_> {
        fn drop(&mut self) {
            if let Ok(mut slot) = self.0.lock() {
                *slot = None;
            }
        }
    }

    #[tauri::command]
    fn get_tool_sources() -> Vec<crate::install::Source> {
        crate::install::sources()
    }
    #[tauri::command]
    async fn install_tools(
        app: tauri::AppHandle,
        queue: State<'_, AppQueue>,
        installer: State<'_, Installer>,
    ) -> Result<Vec<ToolInfo>> {
        queue.when_idle(|| Ok(()))?;
        let mut cancel = {
            let mut slot = installer.0.lock().map_err(AppError::internal)?;
            if slot.is_some() {
                return Err(AppError::new(
                    "INSTALL_RUNNING",
                    "Le téléchargement des composants est déjà en cours.",
                ));
            }
            let (sender, receiver) = watch::channel(false);
            *slot = Some(sender);
            receiver
        };
        let _guard = InstallGuard(&installer.inner().0);
        crate::install::install(
            &queue.tools,
            &crate::install::sources(),
            &mut cancel,
            crate::install::curl_fetch,
            |progress| {
                let _ = app.emit("tools-progress", progress);
            },
        )
        .await?;
        let tools = queue.tools.clone();
        tauri::async_runtime::spawn_blocking(move || tools.status())
            .await
            .map_err(AppError::internal)
    }
    #[tauri::command]
    fn cancel_tools_install(installer: State<'_, Installer>) -> Result<()> {
        if let Some(sender) = installer.0.lock().map_err(AppError::internal)?.as_ref() {
            let _ = sender.send(true);
        }
        Ok(())
    }

    #[tauri::command]
    fn get_tasks(queue: State<'_, AppQueue>) -> Result<Vec<Task>> {
        queue.tasks()
    }
    #[tauri::command]
    fn get_settings(queue: State<'_, AppQueue>) -> Result<Settings> {
        queue.settings()
    }
    #[tauri::command]
    fn save_settings(queue: State<'_, AppQueue>, settings: Settings) -> Result<()> {
        queue.save_settings(settings)
    }
    #[tauri::command]
    async fn get_tools(queue: State<'_, AppQueue>) -> Result<Vec<ToolInfo>> {
        let tools = queue.tools.clone();
        tauri::async_runtime::spawn_blocking(move || tools.status())
            .await
            .map_err(AppError::internal)
    }
    #[tauri::command]
    async fn analyze_media(
        queue: State<'_, AppQueue>,
        resolution: State<'_, MusicResolution>,
        url: String,
        start: Option<u32>,
        session_id: Option<Uuid>,
    ) -> Result<Media> {
        let (_tx, local_cancel) = watch::channel(false);
        let (_slot, mut cancel) = match session_id {
            Some(id) => {
                let (slot, cancel) = resolution.reserve(id)?;
                (Some(slot), cancel)
            }
            None => (None, local_cancel),
        };
        let media =
            crate::engine::analyze(&queue.tools, &url, start.unwrap_or(1), &mut cancel).await?;
        if *cancel.borrow() {
            return Err(crate::process::cancelled());
        }
        queue.remember_analysis(&media)?;
        Ok(media)
    }
    #[tauri::command]
    async fn import_music_catalog(
        #[cfg(windows)] app: tauri::AppHandle,
        #[cfg(windows)] spotify: State<'_, crate::spotify_web::SpotifyReader>,
        resolution: State<'_, MusicResolution>,
        session_id: Option<Uuid>,
        url: String,
    ) -> Result<crate::catalog::Catalog> {
        let (_tx, rx) = watch::channel(false);
        let (_permit, mut cancel) = match session_id {
            Some(id) => {
                let (p, c) = resolution.reserve(id)?;
                (Some(p), c)
            }
            None => (None, rx),
        };
        let url = crate::catalog::expand(url, &mut cancel).await?;
        let catalog = crate::catalog::import(&url, &mut cancel).await?;
        #[cfg(windows)]
        let catalog = {
            let mut catalog = catalog;
            spotify.complete(&app, &mut catalog).await;
            catalog
        };
        Ok(catalog)
    }
    #[tauri::command]
    async fn search_music(queue: State<'_, AppQueue>, query: String) -> Result<Vec<PlaylistEntry>> {
        let (_tx, mut cancel) = watch::channel(false);
        crate::engine::search_music(&queue.tools, &query, &mut cancel).await
    }
    #[tauri::command]
    async fn start_music_resolution(
        resolution: State<'_, MusicResolution>,
        queue: State<'_, AppQueue>,
        output: Option<OutputOptions>,
    ) -> Result<Uuid> {
        #[cfg(windows)]
        let local = if let Some(output) = output {
            let tasks = queue.tasks()?;
            let music = None;
            Some(
                tokio::task::spawn_blocking(move || {
                    crate::isrc::Index::build(output, tasks, music)
                })
                .await
                .map_err(AppError::internal)??,
            )
        } else {
            None
        };
        let id = resolution.start()?;
        #[cfg(windows)]
        if let Some(local) = local {
            *resolution.index.lock().map_err(AppError::internal)? = Some((id, Arc::new(local)));
        }
        Ok(id)
    }
    #[tauri::command]
    async fn resolve_music_source(
        queue: State<'_, AppQueue>,
        resolution: State<'_, MusicResolution>,
        session_id: Uuid,
        track: crate::catalog::CatalogTrack,
        topic_retry: Option<bool>,
    ) -> Result<Option<Media>> {
        let (_slot, mut cancel) = resolution.reserve(session_id)?;
        #[cfg(windows)]
        {
            let index = resolution
                .index
                .lock()
                .map_err(AppError::internal)?
                .as_ref()
                .filter(|(id, _)| *id == session_id)
                .map(|(_, i)| i.clone());
            if let Some(index) = index {
                if index
                    .find(&queue.storage, &track, &mut cancel)
                    .await
                    .is_some()
                {
                    return Err(AppError::new("ISRC_MATCH", "Enregistrement déjà présent."));
                }
            }
        }
        let deezer_index = resolution
            .index
            .lock()
            .ok()
            .and_then(|v| v.as_ref().map(|(_, i)| i.clone()))
            .filter(|_| track.url.starts_with("https://www.deezer.com/"));
        if let Some(index) = deezer_index {
            let _ = index.code(&queue.storage, &track.url, &mut cancel).await;
        }
        let source = crate::music_match::resolve(
            &queue.tools,
            &track,
            topic_retry.unwrap_or(false),
            &mut cancel,
        )
        .await?;
        if *cancel.borrow() {
            return Err(crate::process::cancelled());
        }
        if let Some(media) = &source {
            queue.remember_analysis(media)?;
        }
        Ok(source)
    }
    #[tauri::command]
    fn cancel_music_resolution(
        resolution: State<'_, MusicResolution>,
        session_id: Uuid,
    ) -> Result<()> {
        resolution.stop(session_id)
    }
    #[tauri::command]
    fn enqueue_download(
        queue: State<'_, AppQueue>,
        request: DownloadRequest,
        allow_existing: bool,
        details: Option<MediaDetails>,
    ) -> Result<Task> {
        queue.enqueue_media(request, allow_existing, details.unwrap_or_default())
    }
    #[tauri::command]
    async fn wait_for_queue_space(queue: State<'_, AppQueue>) -> Result<bool> {
        queue
            .wait_for_space(std::time::Duration::from_secs(3))
            .await
    }
    #[tauri::command]
    async fn get_existing_catalog_outputs(
        queue: State<'_, AppQueue>,
        tracks: Vec<crate::catalog::CatalogTrack>,
        output: OutputOptions,
    ) -> Result<Vec<String>> {
        let queue = queue.inner().clone();
        tokio::task::spawn_blocking(move || queue.existing_catalog_outputs(&tracks, output))
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn get_destination_space(destination: String) -> Result<u64> {
        tokio::task::spawn_blocking(move || {
            let path = crate::security::destination(&destination)?;
            crate::storage::available_bytes(&path)
        })
        .await
        .map_err(AppError::internal)?
    }
    /// Preview of a video thumbnail, fetched only when the user asks for it.
    #[tauri::command]
    async fn fetch_thumbnail(url: String) -> Result<String> {
        let (_tx, mut cancel) = watch::channel(false);
        let bytes = crate::mp3_tags::fetch_thumbnail(&url, &mut cancel).await?;
        crate::mp3_tags::data_url(&bytes)
    }
    #[tauri::command]
    async fn catalog_cover(track: String, wifi: bool) -> Result<String> {
        if wifi {
            return Err(crate::library::fail(
                "Le trajet Wi-Fi ne peut pas être vérifié.",
            ));
        }
        let (_tx, mut cancel) = watch::channel(false);
        let bytes = crate::mp3_tags::catalog_artwork(&track, None, &mut cancel).await?;
        crate::mp3_tags::data_url(&bytes)
    }
    #[derive(serde::Serialize)]
    struct LocalCover {
        path: String,
        preview: String,
        fingerprint: String,
    }
    #[tauri::command]
    async fn choose_cover_image(app: tauri::AppHandle) -> Result<Option<LocalCover>> {
        tauri::async_runtime::spawn_blocking(move || {
            let selection = app
                .dialog()
                .file()
                .set_title("Choisir une image de pochette")
                .add_filter("Images JPEG, PNG ou WebP", crate::domain::COVER_EXTENSIONS)
                .blocking_pick_file();
            selection
                .map(|path| {
                    let path = path.into_path().map_err(AppError::internal)?;
                    let (path, bytes) = crate::mp3_tags::read_local(&path)?;
                    Ok(LocalCover {
                        path: path.display().to_string(),
                        preview: crate::mp3_tags::data_url(&bytes)?,
                        fingerprint: crate::library_tags::fingerprint(&bytes),
                    })
                })
                .transpose()
        })
        .await
        .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn preview_library_tags(
        queue: State<'_, AppQueue>,
        id: String,
    ) -> Result<crate::library_tags::TagPreview> {
        let queue = queue.inner().clone();
        tokio::task::spawn_blocking(move || queue.preview_library_tags(&id))
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn save_library_tags(
        queue: State<'_, AppQueue>,
        id: String,
        edit: crate::library_tags::Edit,
    ) -> Result<()> {
        let queue = queue.inner().clone();
        tokio::task::spawn_blocking(move || queue.save_library_tags(&id, edit))
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    fn get_profiles(queue: State<'_, AppQueue>) -> Result<Vec<Profile>> {
        queue.profiles()
    }
    #[tauri::command]
    fn save_profile(queue: State<'_, AppQueue>, profile: Profile) -> Result<Vec<Profile>> {
        queue.save_profile(profile)
    }
    #[tauri::command]
    fn remove_profile(queue: State<'_, AppQueue>, name: String) -> Result<Vec<Profile>> {
        queue.remove_profile(&name)
    }
    #[tauri::command]
    async fn choose_local_media(
        app: tauri::AppHandle,
        queue: State<'_, AppQueue>,
        output: OutputOptions,
    ) -> Result<Option<Task>> {
        let queue = queue.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let selection = app
                .dialog()
                .file()
                .set_title("Choisir un fichier multimédia")
                .add_filter("Fichiers multimédias", crate::security::MEDIA_EXTENSIONS)
                .blocking_pick_file();
            selection
                .map(|path| {
                    let path = path.into_path().map_err(AppError::internal)?;
                    queue.enqueue_local(output, &path)
                })
                .transpose()
        })
        .await
        .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn import_link_list(app: tauri::AppHandle) -> Result<Option<String>> {
        tauri::async_runtime::spawn_blocking(move || {
            let selection = app
                .dialog()
                .file()
                .set_title("Importer une liste de liens")
                .add_filter("Listes de liens TXT, M3U et M3U8", &["txt", "m3u", "m3u8"])
                .blocking_pick_file();
            selection
                .map(|path| {
                    let path = path.into_path().map_err(AppError::internal)?;
                    crate::security::read_link_list(&path)
                })
                .transpose()
        })
        .await
        .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn export_playlist(
        app: tauri::AppHandle,
        queue: State<'_, AppQueue>,
        ids: Vec<String>,
    ) -> Result<bool> {
        let queue = queue.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let selection = app
                .dialog()
                .file()
                .set_title("Enregistrer la playlist")
                .set_file_name("Playlist AudioForge.m3u8")
                .add_filter("Playlist M3U8", &["m3u8"])
                .blocking_save_file();
            let Some(selection) = selection else {
                return Ok(false);
            };
            let path = selection.into_path().map_err(AppError::internal)?;
            let tracks = queue.playlist_tracks(&ids)?;
            crate::playlist::write(&path, &tracks)?;
            Ok(true)
        })
        .await
        .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn get_file_sizes(
        queue: State<'_, AppQueue>,
        ids: Vec<String>,
    ) -> Result<std::collections::HashMap<String, Option<u64>>> {
        let queue = queue.inner().clone();
        tauri::async_runtime::spawn_blocking(move || queue.file_sizes(&ids))
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn find_existing(
        queue: State<'_, AppQueue>,
        urls: Vec<String>,
    ) -> Result<Vec<ExistingFile>> {
        let queue = queue.inner().clone();
        tauri::async_runtime::spawn_blocking(move || queue.existing(&urls))
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn find_duplicates(queue: State<'_, AppQueue>) -> Result<Vec<String>> {
        let queue = queue.inner().clone();
        tauri::async_runtime::spawn_blocking(move || queue.duplicates())
            .await
            .map_err(AppError::internal)?
    }
    #[tauri::command]
    async fn remove_duplicates(queue: State<'_, AppQueue>, delete_files: bool) -> Result<Cleanup> {
        let queue = queue.inner().clone();
        // Blocking: Windows may ask before a permanent deletion.
        tauri::async_runtime::spawn_blocking(move || {
            queue.remove_duplicates(delete_files, crate::recycle::recycle)
        })
        .await
        .map_err(AppError::internal)?
    }
    #[tauri::command]
    fn cancel_download(queue: State<'_, AppQueue>, id: String) -> Result<()> {
        queue.cancel(&id)
    }
    #[tauri::command]
    fn retry_download(queue: State<'_, AppQueue>, id: String) -> Result<()> {
        queue.retry(&id)
    }
    #[tauri::command]
    fn retry_failed_downloads(queue: State<'_, AppQueue>, ids: Vec<String>) -> Result<RetryReport> {
        queue.retry_failed(&ids)
    }
    #[tauri::command]
    fn remove_download(queue: State<'_, AppQueue>, id: String) -> Result<()> {
        queue.remove(&id)
    }
    #[tauri::command]
    fn open_download(queue: State<'_, AppQueue>, id: String, folder: bool) -> Result<()> {
        let path = queue.path(&id)?;
        let system = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .ok_or_else(|| AppError::internal("SystemRoot"))?;
        let target = if folder {
            path.parent()
                .ok_or_else(|| AppError::internal("parent"))?
                .to_owned()
        } else {
            path
        };
        std::process::Command::new(system.join("explorer.exe"))
            .arg(target)
            .spawn()?;
        Ok(())
    }
    pub fn run() {
        let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
        builder
            .setup(|app| {
                let data = match std::env::var("IMPULSION_TEST_ID")
                    .ok()
                    .and_then(|s| Uuid::parse_str(&s).ok())
                {
                    Some(id) => std::env::temp_dir()
                        .join(format!("impulsion-{id}"))
                        .join("profile"),
                    None => app.path().app_local_data_dir()?,
                };
                std::fs::create_dir_all(&data)?;
                #[cfg(windows)]
                {
                    use std::os::windows::fs::OpenOptionsExt;
                    let lock = std::fs::OpenOptions::new()
                        .write(true)
                        .create(true)
                        .truncate(false)
                        .share_mode(0)
                        .open(data.join("instance.lock"))?;
                    app.manage(lock);
                }
                let destination = app
                    .path()
                    .audio_dir()
                    .unwrap_or(data.clone())
                    .join("Impulsion");
                let player = crate::sound::Shared::default();
                let window = app.get_webview_window("main").unwrap();
                player.lock().unwrap().controls =
                    crate::sound::system(window.hwnd()?, app.handle().clone()).ok();
                app.manage(player);
                let components = std::env::current_exe()?.parent().unwrap().join("binaries");
                crate::desktop_pc::tray(app)?;
                let db = crate::library::Library::open(
                    &data,
                    Tools::load(components.clone()),
                    app.path().audio_dir().unwrap_or(data.clone()),
                )?;
                crate::files::recover(&db)?;
                app.manage(db);
                let storage = Storage::open(&data.join("imports.sqlite"))?;
                let handle = app.handle().clone();
                let queue = Queue::new(
                    storage,
                    Tools::load(components),
                    Settings {
                        destination: destination.display().to_string(),
                        audio_format: "mp3".into(),
                        video_format: "mp4".into(),
                        mp3_bitrate: 192,
                        concurrency: 2,
                        metadata: true,
                    },
                    move |task| {
                        let _ = handle.emit("task-updated", task);
                    },
                )?;
                let runtime_handle = tauri::async_runtime::handle();
                let _runtime = runtime_handle.inner().enter();
                queue.start();
                app.manage(queue);
                app.manage(Installer::default());
                app.manage(MusicResolution::default());
                #[cfg(windows)]
                app.manage(crate::spotify_web::SpotifyReader::default());
                Ok(())
            })
            .invoke_handler(|invoke| {
                if invoke.message.webview().label() != "main" {
                    return false;
                }
                let dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                    crate::desktop_pc::window_action,
                    crate::desktop_pc::lookup,
                    crate::files::diagnostic,
                    crate::files::file_action,
                    crate::files::document,
                    crate::files::destination,
                    crate::library::collection,
                    crate::library::store,
                    crate::library::scan,
                    crate::library::cancel_scan,
                    crate::library::play,
                    crate::library::artwork,
                    crate::library::lyrics,
                    crate::sound::transport,
                    crate::sound::outputs,
                    get_tasks,
                    get_settings,
                    save_settings,
                    get_tools,
                    get_tool_sources,
                    install_tools,
                    cancel_tools_install,
                    analyze_media,
                    import_music_catalog,
                    search_music,
                    start_music_resolution,
                    resolve_music_source,
                    cancel_music_resolution,
                    enqueue_download,
                    wait_for_queue_space,
                    get_existing_catalog_outputs,
                    get_destination_space,
                    fetch_thumbnail,
                    catalog_cover,
                    choose_cover_image,
                    preview_library_tags,
                    save_library_tags,
                    get_profiles,
                    save_profile,
                    remove_profile,
                    choose_local_media,
                    import_link_list,
                    export_playlist,
                    get_file_sizes,
                    find_existing,
                    find_duplicates,
                    remove_duplicates,
                    cancel_download,
                    retry_download,
                    retry_failed_downloads,
                    remove_download,
                    open_download
                ];
                dispatch(invoke)
            })
            .run(tauri::generate_context!())
            .expect("Impossible de démarrer Impulsion Music");
    }
}
#[cfg(feature = "desktop")]
pub use desktop::run;
