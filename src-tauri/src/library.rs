use crate::{
    error::{AppError, Result},
    sound,
    tools::{sha256_file, Tools},
};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    tag::{Accessor, ItemKey},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::Emitter;
use uuid::Uuid;
pub type Db = Arc<Library>;
pub struct Library {
    pub db: PathBuf,
    pub tools: Tools,
    pub busy: Mutex<()>,
    pub cancel: AtomicBool,
    pub music: PathBuf,
}
pub fn fail(text: &str) -> AppError {
    AppError::new("MUSIC", text)
}
pub trait MusicSource {
    fn identifier(&self) -> &str;
    fn stamp(&self, path: &Path) -> Result<String>;
    fn collect(
        &self,
        path: &Path,
        except: &[PathBuf],
        files: &mut HashSet<PathBuf>,
        cancel: &AtomicBool,
    ) -> Result<()>;
    fn resolve(&self, c: &Connection, id: &str) -> Result<PathBuf>;
}
pub struct LocalMusicSource;
const EXT: [&str; 8] = ["mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "oga"];
impl MusicSource for LocalMusicSource {
    fn identifier(&self) -> &str {
        "local:windows"
    }
    fn stamp(&self, path: &Path) -> Result<String> {
        let m = path.metadata()?;
        Ok(format!("{}-{:?}", m.len(), m.modified()?))
    }
    fn collect(
        &self,
        path: &Path,
        except: &[PathBuf],
        files: &mut HashSet<PathBuf>,
        cancel: &AtomicBool,
    ) -> Result<()> {
        if cancel.load(Ordering::Relaxed) {
            return Err(fail("Analyse annulée. La bibliothèque est intacte."));
        }
        if except.iter().any(|e| path.starts_with(e)) || !path.exists() {
            return Ok(());
        }
        use std::os::windows::fs::MetadataExt;
        let m = path.symlink_metadata()?;
        if m.file_attributes() & 0x400 != 0 {
            return Ok(());
        }
        if m.is_dir() {
            for entry in fs::read_dir(path)? {
                let e = entry?;
                if !e.file_name().to_string_lossy().starts_with(".impulsion-")
                    && !e.file_name().to_string_lossy().starts_with(".audioforge-")
                {
                    self.collect(&e.path(), except, files, cancel)?
                }
            }
        } else if path
            .extension()
            .is_some_and(|e| EXT.contains(&e.to_string_lossy().to_lowercase().as_str()))
        {
            files.insert(path.to_owned());
        }
        Ok(())
    }
    fn resolve(&self, c: &Connection, id: &str) -> Result<PathBuf> {
        let mut q =
            c.prepare("SELECT path FROM location WHERE track=? AND available ORDER BY rowid")?;
        for s in q.query_map([id], |r| r.get::<_, String>(0))? {
            let p = PathBuf::from(s?);
            if p.is_file() {
                return Ok(p);
            }
        }
        Err(fail(
            "Titre indisponible. Rebranchez le disque et actualisez.",
        ))
    }
}
pub fn quick(path: &Path) -> Result<String> {
    let mut f = File::open(path)?;
    let n = f.metadata()?.len();
    let mut d = Sha256::new();
    d.update(n.to_be_bytes());
    const EDGE: u64 = 1048576;
    let mut b = vec![0; n.min(2 * EDGE) as usize];
    if n <= 2 * EDGE {
        f.read_exact(&mut b)?
    } else {
        f.read_exact(&mut b[..EDGE as usize])?;
        f.seek(SeekFrom::Start(n - EDGE))?;
        f.read_exact(&mut b[EDGE as usize..])?
    }
    d.update(b);
    Ok(format!("q1:{:x}", d.finalize()))
}
// Fichiers RIFF PCM simples. Les blocs inconnus et formats compressés passent par le décodeur.
fn plain_wave(p: &Path) -> bool {
    if !p.extension().is_some_and(|s| s.eq_ignore_ascii_case("wav")) {
        return false;
    }
    let Ok(mut f) = File::open(p) else {
        return false;
    };
    let mut b = [0u8; 44];
    if f.read_exact(&mut b).is_err() {
        return false;
    }
    let u = |i: usize| u32::from_le_bytes(b[i..i + 4].try_into().unwrap());
    let h = |i: usize| u16::from_le_bytes(b[i..i + 2].try_into().unwrap()) as u32;
    &b[..4] == b"RIFF"
        && &b[8..16] == b"WAVEfmt "
        && u(16) == 16
        && h(20) == 1
        && matches!(h(22), 1 | 2)
        && h(34) == 16
        && h(32) == h(22) * 2
        && (8000..=192000).contains(&u(24))
        && u(28) == u(24) * h(32)
        && &b[36..40] == b"data"
        && u(40) > 0
        && u(40) % h(32) == 0
        && u(4) as u64 == 36 + u(40) as u64
        && f.metadata().is_ok_and(|m| m.len() == 44 + u(40) as u64)
}
pub fn audio(path: &Path, ff: &Path, full: bool) -> Result<String> {
    let mut cmd = Command::new(ff);
    cmd.creation_flags(0x08000000)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(path)
        .args(["-map", "0:a:0", "-vn"]);
    if !full {
        cmd.args(["-t", "0.1"]);
    }
    let o = cmd
        .args(["-f", "hash", "-hash", "sha256", "pipe:1"])
        .output()?;
    if !o.status.success() || o.stdout.is_empty() || o.stdout.starts_with(b"SHA256=e3b0c44298fc") {
        return Err(fail("Flux audio illisible ou vide."));
    }
    Ok(String::from_utf8_lossy(&o.stdout).into())
}
pub fn tags(path: &Path, probe: &Path) -> Result<Value> {
    let mut row = json!({"title":path.file_stem().unwrap_or_default().to_string_lossy(),"artist":"","album":"","albumArtist":"","genre":"","duration":0,"year":0,"track":0,"disc":0,"isrc":"","gain":0});
    if let Ok(media) = lofty::read_from_path(path) {
        row["duration"] = json!(media.properties().duration().as_millis() as u64);
        if let Some(t) = media.primary_tag().or_else(|| media.first_tag()) {
            if let Some(title) = t.title().filter(|v| !v.trim().is_empty()) {
                row["title"] = json!(title);
                row["credited"] = json!(true);
            }
            row["artist"] = json!(t.artist().unwrap_or_default());
            row["album"] = json!(t.album().unwrap_or_default());
            row["albumArtist"] = json!(t.get_string(&ItemKey::AlbumArtist).unwrap_or_default());
            row["genre"] = json!(t.genre().unwrap_or_default());
            row["year"] = json!(t.year().unwrap_or_default());
            row["track"] = json!(t.track().unwrap_or_default());
            row["disc"] = json!(t.disk().unwrap_or_default());
            row["isrc"] = json!(t.get_string(&ItemKey::Isrc).unwrap_or_default());
            row["gain"] = json!(t
                .get_string(&ItemKey::ReplayGainTrackGain)
                .and_then(|g| g.split_whitespace().next()?.parse::<f32>().ok())
                .unwrap_or_default());
        }
    }
    if row["duration"] == 0 {
        let o = Command::new(probe)
            .creation_flags(0x08000000)
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
            ])
            .arg(path)
            .output()?;
        let secs = String::from_utf8_lossy(&o.stdout)
            .trim()
            .parse::<f64>()
            .unwrap_or_default();
        if secs <= 0. {
            return Err(fail("Durée illisible."));
        }
        row["duration"] = json!((secs * 1000.) as u64);
    }
    Ok(row)
}
impl Library {
    pub fn open(dir: &Path, tools: Tools, music: PathBuf) -> Result<Db> {
        let s = Arc::new(Self {
            db: dir.join("music.sqlite"),
            tools,
            busy: Mutex::new(()),
            cancel: AtomicBool::new(false),
            music,
        });
        let c = s.conn()?;
        if c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 0 {
            c.execute_batch(include_str!("../migrations/music001.sql"))?
        }
        Ok(s)
    }
    pub fn conn(&self) -> Result<Connection> {
        let c = Connection::open(&self.db)?;
        c.busy_timeout(std::time::Duration::from_secs(8))?;
        c.execute_batch("PRAGMA foreign_keys=ON;")?;
        Ok(c)
    }
    pub fn scan(
        &self,
        roots: Vec<PathBuf>,
        except: Vec<PathBuf>,
        full: bool,
        progress: impl Fn(usize, usize),
    ) -> Result<Value> {
        let _guard = self
            .busy
            .try_lock()
            .map_err(|_| fail("Une analyse ou une modification est déjà en cours."))?;
        self.cancel.store(false, Ordering::Relaxed);
        let local = LocalMusicSource;
        let mut files = HashSet::new();
        for p in &roots {
            if !p.is_absolute() || p.to_string_lossy().starts_with(r"\\") {
                return Err(fail("Choisissez un chemin local."));
            }
            local.collect(p, &except, &mut files, &self.cancel)?
        }
        let mut files: Vec<_> = files.into_iter().collect();
        files.sort();
        let mut c = self.conn()?;
        let mut updates = vec![];
        let mut cached = 0;
        let mut ignored = 0;
        let mut problems = Vec::new();
        let mut tools = None;
        let mut verified = std::collections::HashMap::<String, Value>::new();
        for (i, p) in files.iter().enumerate() {
            if i % 20 == 0 {
                progress(i, files.len())
            }
            if self.cancel.load(Ordering::Relaxed) {
                return Err(fail("Analyse annulée. Aucun changement appliqué."));
            }
            let path = p.to_string_lossy().to_string();
            let stamp = local.stamp(p)?;
            let old: Option<String> = c
                .query_row("SELECT stamp FROM location WHERE path=?", [&path], |r| {
                    r.get(0)
                })
                .optional()?;
            if !full && old.as_ref() == Some(&stamp) {
                cached += 1;
                updates.push((path, stamp, None));
                continue;
            }
            if tools.is_none() {
                tools = Some((
                    self.tools.verified("ffmpeg")?,
                    self.tools.verified("ffprobe")?,
                ));
            }
            let (ff, probe) = tools.as_ref().unwrap();
            let result = (|| -> Result<_> {
                let fp = quick(p)?;
                let hash = sha256_file(p)?;
                let data = if let Some(v) = verified.get(&hash) {
                    let mut v = v.clone();
                    if v["credited"] != true {
                        v["title"] = json!(p.file_stem().unwrap_or_default().to_string_lossy());
                    }
                    v
                } else {
                    if !plain_wave(p) {
                        audio(p, ff, false)?;
                    }
                    let data = tags(p, probe)?;
                    verified.insert(hash.clone(), data.clone());
                    data
                };
                if local.stamp(p)? != stamp {
                    return Err(fail("Modifié pendant la lecture."));
                }
                Ok((fp, hash, data))
            })();
            match result {
                Ok(info) => updates.push((path, stamp, Some(info))),
                Err(e) => {
                    ignored += 1;
                    if problems.len() < 8 {
                        problems.push(format!(
                            "{} · {}",
                            p.file_name().unwrap_or_default().to_string_lossy(),
                            e.message
                        ))
                    }
                }
            }
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Err(fail("Analyse annulée."));
        }
        let tx = c.transaction()?;
        tx.execute("UPDATE location SET available=0", [])?;
        for (path, stamp, info) in updates {
            if let Some((fp, sha, meta)) = info {
                tx.execute("INSERT INTO track(id,sha,fingerprint,tags) VALUES(?,?,?,?) ON CONFLICT(sha) DO UPDATE SET tags=excluded.tags",params![Uuid::new_v4().to_string(),sha,fp,meta.to_string()])?;
                tx.execute("INSERT INTO location(path,track,stamp,available) VALUES(?,(SELECT id FROM track WHERE sha=?),?,1) ON CONFLICT(path) DO UPDATE SET track=excluded.track,stamp=excluded.stamp,available=1",params![path,sha,stamp])?;
            } else {
                tx.execute("UPDATE location SET available=1 WHERE path=?", [path])?;
            }
        }
        let duplicates = tx.query_row(
            "SELECT count(*)-count(distinct track) FROM location WHERE available",
            [],
            |r| r.get::<_, i64>(0),
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO preference VALUES('folders',?)",
            [json!({"roots":roots,"except":except}).to_string()],
        )?;
        tx.commit()?;
        Ok(
            json!({"read":files.len()-ignored,"cached":cached,"duplicates":duplicates,"ignored":ignored,"problems":problems}),
        )
    }
    pub fn rows(&self) -> Result<Vec<Value>> {
        let c = self.conn()?;
        let mut q=c.prepare("SELECT id,sha,fingerprint,tags,added,(SELECT path FROM location WHERE track=id AND available ORDER BY rowid LIMIT 1),(SELECT count(*) FROM location WHERE track=id AND available) FROM track")?;
        let mut list = vec![];
        let mut r = q.query([])?;
        while let Some(x) = r.next()? {
            let mut v: Value = serde_json::from_str(&x.get::<_, String>(3)?)?;
            v["id"] = json!(x.get::<_, String>(0)?);
            v["sha256"] = json!(x.get::<_, String>(1)?);
            v["fingerprint"] = json!(x.get::<_, String>(2)?);
            v["added"] = json!(x.get::<_, i64>(4)?);
            v["path"] = json!(x.get::<_, Option<String>>(5)?);
            v["copies"] = json!(x.get::<_, i64>(6)?);
            list.push(v)
        }
        Ok(list)
    }
}
#[tauri::command]
pub async fn scan(
    app: tauri::AppHandle,
    db: tauri::State<'_, Db>,
    roots: Vec<PathBuf>,
    except: Vec<PathBuf>,
    full: bool,
) -> Result<Value> {
    let s = db.inner().clone();
    tokio::task::spawn_blocking(move || {
        s.scan(roots, except, full, |i, n| {
            let _ = app.emit("indexing", (i, n));
        })
    })
    .await
    .map_err(AppError::internal)?
}
#[tauri::command]
pub fn cancel_scan(db: tauri::State<Db>) {
    db.cancel.store(true, Ordering::Relaxed)
}
#[tauri::command]
pub async fn collection(db: tauri::State<'_, Db>) -> Result<Value> {
    let s = db.inner().clone();
    tokio::task::spawn_blocking(move||{
 let c=s.conn()?;let mut values=json!({});let mut stmt=c.prepare("SELECT key,value FROM preference")?;let mut rows=stmt.query([])?;
 while let Some(row)=rows.next()?{let key:String=row.get(0)?;values[key]=serde_json::from_str(&row.get::<_,String>(1)?)?;}
 let recovery=c.query_row("SELECT count(*) FROM journal",[],|r|r.get::<_,u32>(0))?;
 Ok(json!({"songs":s.rows()?,"prefs":values,"music":s.music,"recovery":recovery,"source":LocalMusicSource.identifier()}))
 }).await.map_err(AppError::internal)?
}
#[tauri::command]
pub fn store(db: tauri::State<Db>, key: String, value: Value) -> Result<()> {
    if !matches!(key.as_str(), "user" | "draft" | "queue" | "prefs") {
        return Err(fail("Option inconnue."));
    }
    db.conn()?.execute(
        "INSERT OR REPLACE INTO preference VALUES(?,?)",
        params![key, value.to_string()],
    )?;
    Ok(())
}
#[tauri::command]
pub fn play(
    db: tauri::State<Db>,
    player: tauri::State<sound::Shared>,
    id: String,
    ms: u64,
    title: String,
    artist: String,
    boost: f32,
) -> Result<()> {
    let path = LocalMusicSource.resolve(&db.conn()?, &id)?;
    let _ = sound::sync(&player.lock().unwrap(), Some((&title, &artist)));
    sound::start(
        player.inner().clone(),
        db.tools.clone(),
        path,
        id,
        ms,
        boost,
    );
    Ok(())
}
#[tauri::command]
pub async fn artwork(db: tauri::State<'_, Db>, id: String) -> Result<Option<String>> {
    let s = db.inner().clone();
    tokio::task::spawn_blocking(move || {
        let p = LocalMusicSource.resolve(&s.conn()?, &id)?;
        artwork_for_path(&p)
    })
    .await
    .map_err(AppError::internal)?
}

pub(crate) fn artwork_for_path(p: &Path) -> Result<Option<String>> {
    if let Ok(media) = lofty::read_from_path(p) {
        let front = media
            .tags()
            .iter()
            .flat_map(|tag| tag.pictures())
            .filter(|pic| {
                pic.data().len() <= 8388608 && crate::mp3_tags::image_type(pic.data()).is_some()
            })
            .min_by_key(|pic| pic.pic_type() != lofty::picture::PictureType::CoverFront);
        if let Some(pic) = front {
            return crate::mp3_tags::data_url(pic.data()).map(Some);
        }
    }
    for n in ["cover", "folder", "front"] {
        for e in ["jpg", "jpeg", "png", "webp"] {
            let f = p.with_file_name(format!("{n}.{e}"));
            if f.metadata().is_ok_and(|m| m.len() <= 8388608) {
                if let Ok(u) = crate::mp3_tags::data_url(&fs::read(f)?) {
                    return Ok(Some(u));
                }
            }
        }
    }
    Ok(None)
}
#[tauri::command]
pub fn lyrics(db: tauri::State<Db>, id: String) -> Result<String> {
    let p = LocalMusicSource
        .resolve(&db.conn()?, &id)?
        .with_extension("lrc");
    if p.metadata().is_ok_and(|m| m.len() <= 524288) {
        return Ok(fs::read_to_string(p)?);
    }
    Ok(String::new())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "lecture seule des fichiers indiqués pour vérifier les pochettes de la bibliothèque"]
    fn local_artwork() {
        let paths = std::env::var_os("IMPULSION_ARTWORK_FILES").unwrap();
        let mut count = 0;
        for path in std::env::split_paths(&paths) {
            let image = artwork_for_path(&path).unwrap().expect("Pochette absente");
            assert!(image.starts_with("data:image/"));
            count += 1;
        }
        assert!(count > 0);
        eprintln!("{count} pochettes lues dans la bibliothèque.");
    }

    #[test]
    fn artwork_skips_invalid_files_and_uses_a_neighbouring_cover() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("titre.mp3");
        fs::write(&path, b"").unwrap();
        fs::write(dir.path().join("cover.jpg"), b"invalid").unwrap();
        assert_eq!(artwork_for_path(&path).unwrap(), None);
        let bytes = b"RIFF\0\0\0\0WEBPVP8 ";
        fs::write(dir.path().join("front.webp"), bytes).unwrap();
        assert_eq!(
            artwork_for_path(&path).unwrap(),
            Some(crate::mp3_tags::data_url(bytes).unwrap())
        );
    }

    #[test]
    fn middle() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x");
        let mut b = vec![1; 3145728];
        fs::write(&p, &b).unwrap();
        let q = quick(&p).unwrap();
        let s = sha256_file(&p).unwrap();
        b[1500000] = 2;
        fs::write(&p, b).unwrap();
        assert_eq!(q, quick(&p).unwrap());
        assert_ne!(s, sha256_file(&p).unwrap());
    }
    #[test]
    fn real_scan() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("audio");
        fs::create_dir(&root).unwrap();
        let tools = Tools::load("binaries".into());
        let ff = tools.verified("ffmpeg").unwrap();
        for ext in EXT.iter().take(7) {
            assert!(Command::new(&ff)
                .args([
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=duration=1",
                    "-metadata",
                    "title=Cœur"
                ])
                .arg(root.join(format!("a.{ext}")))
                .status()
                .unwrap()
                .success())
        }
        let db = Library::open(dir.path(), tools, root.clone()).unwrap();
        let scan = || {
            db.scan(vec![root.clone()], vec![], false, |_, _| {})
                .unwrap()
        };
        let a = root.join("a.mp3");
        let b = root.join("b.mp3");
        fs::copy(&a, &b).unwrap();
        fs::write(root.join("bad.mp3"), b"bad").unwrap();
        let r = scan();
        assert_eq!(r["duplicates"], 1);
        assert_eq!(r["ignored"], 1);
        assert_eq!(scan()["cached"], 8);
        let rows = db.rows().unwrap();
        assert_eq!(rows.len(), 7);
        let id = rows.iter().find(|r| r["copies"] == 2).unwrap()["id"]
            .as_str()
            .unwrap();
        fs::remove_file(a).unwrap();
        scan();
        assert_eq!(
            LocalMusicSource.resolve(&db.conn().unwrap(), id).unwrap(),
            b
        );
        db.scan(vec![root.clone()], vec![root.clone()], false, |_, _| {})
            .unwrap();
        assert!(LocalMusicSource.resolve(&db.conn().unwrap(), id).is_err());
        scan();
        assert!(LocalMusicSource.resolve(&db.conn().unwrap(), id).is_ok())
    }
}
#[cfg(test)]
mod bench {
    use super::*;
    #[test]
    #[ignore = "Mesure isolée de dix mille pistes distinctes"]
    fn ten_thousand() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("collection");
        fs::create_dir(&root).unwrap();
        let tools = Tools::load("binaries".into());
        let source = dir.path().join("a.wav");
        assert!(Command::new(tools.verified("ffmpeg").unwrap())
            .args([
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=duration=0.15",
                "-bitexact"
            ])
            .arg(&source)
            .status()
            .unwrap()
            .success());
        assert!(plain_wave(&source));
        let mut bytes = fs::read(&source).unwrap();
        for i in 0u32..10000 {
            bytes[44..48].copy_from_slice(&i.to_le_bytes());
            fs::write(root.join(format!("signal-{i}.wav")), &bytes).unwrap()
        }
        let db = Library::open(dir.path(), tools, root.clone()).unwrap();
        for i in 0..2 {
            let t = std::time::Instant::now();
            let report = db
                .scan(vec![root.clone()], vec![], false, |_, _| {})
                .unwrap();
            println!("Passe {i} : {:?}, {report}", t.elapsed());
            assert_eq!(report["duplicates"], 0);
            assert_eq!(report["read"], 10000);
            assert_eq!(db.rows().unwrap().len(), 10000);
            assert_eq!(report["cached"], i * 10000)
        }
    }
}
