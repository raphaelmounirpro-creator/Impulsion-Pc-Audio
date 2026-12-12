use crate::{
    error::{AppError, Result},
    library::{audio, fail, quick, tags, Db, LocalMusicSource, MusicSource},
    library_tags,
    sound::Shared,
    tools::sha256_file,
};
use rusqlite::params;
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

fn limit(ext: &str) -> Result<usize> {
    match ext {
        "json" => Ok(32 << 20),
        "m3u8" => Ok(2 << 20),
        "txt" => Ok(1 << 20),
        _ => Err(fail("Format inconnu.")),
    }
}
fn atomic(path: &Path, b: &[u8]) -> Result<()> {
    let mut temp =
        NamedTempFile::new_in(path.parent().ok_or_else(|| fail("Destination invalide."))?)?;
    temp.write_all(b)?;
    temp.as_file().sync_all()?;
    if fs::read(temp.path())? != b {
        return Err(fail(
            "Écriture incomplète. Le fichier précédent est conservé.",
        ));
    }
    temp.persist(path).map_err(AppError::internal)?;
    Ok(())
}
#[tauri::command]
pub async fn document(app: tauri::AppHandle, ext: String, body: Option<String>) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move||{
 let max=limit(&ext)?;
 let types=if ext=="m3u8"{vec!["m3u","m3u8"]}else{vec![ext.as_str()]};
 let dialog=app.dialog().file().add_filter("Impulsion Music",&types);
 if let Some(mut text)=body{
 if text.len()>max{return Err(fail("Le document dépasse la taille maximale."))}
 if ext=="json"{let _:Value=serde_json::from_str(&text)?;}
 if let Some(file)=dialog.set_file_name(format!("Impulsion.{ext}")).blocking_save_file(){
 let path=file.into_path().map_err(AppError::internal)?;
 if !types.contains(&path.extension().and_then(|v|v.to_str()).unwrap_or_default()){return Err(fail("Extension de fichier incorrecte."))}
 if ext=="m3u8"{let dir=path.parent().unwrap();text=text.lines().map(|line|Path::new(line).strip_prefix(dir).map_or_else(|_|line.to_string(),|p|p.to_string_lossy().to_string())).collect::<Vec<_>>().join("\r\n");}
 atomic(&path,text.as_bytes())?;return Ok(json!(true))
 }
 }else if let Some(file)=dialog.blocking_pick_file(){
 let path=file.into_path().map_err(AppError::internal)?;
 let mut text=String::new();fs::File::open(&path)?.take(max as u64+1).read_to_string(&mut text)?;
 if text.len()>max{return Err(fail("Document trop volumineux."))}
 let text=text.trim_start_matches('\u{feff}');
 if ext=="m3u8"{
 let list:Vec<_>=text.lines().map(str::trim).filter(|l|!l.is_empty()&&!l.starts_with('#')&&!l.contains("://")).map(|l|std::path::absolute(path.parent().unwrap().join(l)).unwrap_or_else(|_|PathBuf::from(l))).collect();
 if list.len()>5000||text.contains("#EXT-X-"){return Err(fail("Choisissez une playlist locale de 5 000 entrées maximum."))}
 return Ok(json!({"name":path.file_stem().unwrap_or_default().to_string_lossy(),"paths":list}))
 }
 return Ok(json!(text))
 }
 Ok(Value::Null)
 }).await.map_err(AppError::internal)?
}
#[tauri::command]
pub fn destination(db: tauri::State<Db>) -> Result<PathBuf> {
    let root = db.music.join("Impulsion");
    fs::create_dir_all(&root)?;
    Ok(root)
}
fn adopt(db: &Db, id: &str, path: &Path, sha: &str) -> Result<()> {
    let info = tags(path, &db.tools.verified("ffprobe")?)?;
    let fp = quick(path)?;
    let mut c = db.conn()?;
    let tx = c.transaction()?;
    tx.execute(
        "UPDATE track SET sha=?,fingerprint=?,tags=? WHERE id=?",
        params![sha, fp, info.to_string(), id],
    )?;
    tx.execute(
        "UPDATE location SET stamp=? WHERE path=?",
        params![LocalMusicSource.stamp(path)?, path.to_string_lossy()],
    )?;
    tx.execute("DELETE FROM journal WHERE id=?", [id])?;
    tx.commit()?;
    Ok(())
}
pub fn recover(db: &Db) -> Result<()> {
    let c = db.conn()?;
    let mut q = c.prepare("SELECT id,path,backup,old,new FROM journal")?;
    let mut rows = q.query([])?;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let path = PathBuf::from(r.get::<_, String>(1)?);
        let backup = PathBuf::from(r.get::<_, String>(2)?);
        let old: String = r.get(3)?;
        let new: String = r.get(4)?;
        if sha256_file(&backup).ok().as_ref() != Some(&old) {
            continue;
        }
        if !path.exists() {
            if let Ok(mut f) = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&path)
            {
                std::io::copy(&mut fs::File::open(&backup)?, &mut f)?;
                f.sync_all()?
            }
        }
        if let Ok(hash) = sha256_file(&path) {
            if hash == old || hash == new {
                let _ = adopt(db, &id, &path, &hash);
            }
        }
    }
    Ok(())
}
fn convert(db: &Db, path: &Path, ext: &str) -> Result<PathBuf> {
    let args = match ext {
        "mp3" => ["libmp3lame", "-q:a", "0"],
        "m4a" => ["aac", "-b:a", "256k"],
        "opus" => ["libopus", "-b:a", "160k"],
        "flac" => ["flac", "-compression_level", "5"],
        _ => return Err(fail("Format incompatible.")),
    };
    let dir = path.parent().unwrap();
    let ff = db.tools.verified("ffmpeg")?;
    if crate::storage::available_bytes(dir)? < path.metadata()?.len().saturating_mul(4) {
        return Err(fail("Espace disque insuffisant."));
    }
    let t = tempfile::Builder::new()
        .prefix(".impulsion-")
        .suffix(&format!(".{ext}"))
        .tempfile_in(dir)?;
    let o = Command::new(&ff)
        .creation_flags(0x08000000)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(path)
        .args(["-map", "0:a:0", "-map_metadata", "0", "-c:a"])
        .args(args)
        .arg(t.path())
        .output()?;
    if !o.status.success() {
        return Err(fail(
            "Conversion impossible. Vérifiez le format et l’espace disponible.",
        ));
    }
    audio(t.path(), &ff, true)?;
    for i in 0..10000 {
        let suffix = if i == 0 {
            String::new()
        } else {
            format!(" ({i})")
        };
        let dest = dir.join(format!(
            "{}{suffix}.{ext}",
            path.file_stem().unwrap().to_string_lossy()
        ));
        if !dest.exists() {
            t.persist_noclobber(&dest).map_err(AppError::internal)?;
            return Ok(dest);
        }
    }
    Err(fail("Choisissez un autre dossier."))
}
#[tauri::command]
pub async fn file_action(
    db: tauri::State<'_, Db>,
    player: tauri::State<'_, Shared>,
    action: String,
    id: String,
    path: PathBuf,
    edit: Option<library_tags::Edit>,
) -> Result<Value> {
    let db = db.inner().clone();
    let player = player.inner().clone();
    tokio::task::spawn_blocking(move||{
 let _g=db.busy.try_lock().map_err(|_|fail("Opération en cours."))?;
 let c=db.conn()?;let local=LocalMusicSource;
 if local.resolve(&c,&id)?!=path{return Err(fail("Le chemin a changé. Actualisez la liste."))}
 let old:String=c.query_row("SELECT sha FROM track WHERE id=?",[&id],|r|r.get(0))?;
 if sha256_file(&path)?!=old{return Err(fail("Le fichier a changé. Relancez une analyse complète."))}
 if action=="preview"{return Ok(serde_json::to_value(library_tags::preview(&path)?)?)}
 if action!="edit"&&action!="trash"{return Ok(json!(convert(&db,&path,&action)?))}
 if player.lock().unwrap().state.id==id{return Err(fail("Arrêtez la lecture de ce titre avant de modifier le fichier."))}
 if action=="trash"{crate::recycle::recycle(&path)?;c.execute("UPDATE location SET available=0 WHERE path=?",[path.to_string_lossy()])?;return Ok(Value::Null)}
 let count:i64=c.query_row("SELECT count(*) FROM location WHERE track=?",[&id],|r|r.get(0))?;
 if count>1{return Err(fail("Plusieurs copies sont référencées. Modifiez uniquement les informations affichées."))}
 let dir=path.parent().unwrap();if path.metadata()?.permissions().readonly()||crate::storage::available_bytes(dir)?<path.metadata()?.len()*3+16777216{return Err(fail("Fichier en lecture seule ou espace insuffisant."))}
 let mut edit=edit.ok_or_else(||fail("Modifications absentes."))?;let staged=library_tags::stage(&path,&mut edit)?;
 let ff=db.tools.verified("ffmpeg")?;let probe=db.tools.verified("ffprobe")?;
 let temp=staged.temp.path();let result=tags(temp,&probe)?;let before=tags(&path,&probe)?;
 let invalid=["title","artist","album"].into_iter().zip([&edit.title,&edit.artist,&edit.album]).any(|(key,value)|value.as_ref().is_some_and(|s|result[key]!=*s));
 if let Some(cover)=&edit.cover{
 use lofty::file::TaggedFileExt;
 let tagged=lofty::read_from_path(temp).map_err(AppError::internal)?;
 if !tagged.tags().iter().flat_map(|t|t.pictures()).any(|p|library_tags::fingerprint(p.data())==cover.fingerprint){return Err(fail("Pochette non confirmée. Original conservé."))}
 }
 if invalid{return Err(fail("Les tags relus ne correspondent pas. Original conservé."))}
 if result["duration"].as_i64().unwrap_or(0).abs_diff(before["duration"].as_i64().unwrap_or(0))>2000||audio(temp,&ff,true)?!=audio(&path,&ff,true)?{return Err(fail("Le contrôle audio ou les tags ont échoué. Original conservé."))}
 let hash=sha256_file(temp)?;
 let mut backup=tempfile::Builder::new().prefix(".impulsion-original-").tempfile_in(dir)?;std::io::copy(&mut fs::File::open(&path)?,&mut backup)?;backup.as_file().sync_all()?;
 if sha256_file(backup.path())?!=old{return Err(fail("Copie de secours incorrecte."))}
 let (_,saved)=backup.keep().map_err(AppError::internal)?;
 c.execute("INSERT INTO journal VALUES(?,?,?,?,?)",params![id,path.to_string_lossy(),saved.to_string_lossy(),old,hash])?;
 if player.lock().unwrap().state.id==id{return Err(fail("Le titre est actif. Original conservé."))}
 staged.commit(&path,&edit.revision)?;
 if sha256_file(&path)?!=hash{return Err(fail("Contrôle final impossible. Copie de secours conservée dans le dossier du titre."))}
 adopt(&db,&id,&path,&hash)?;
 if sha256_file(&saved)?==old{fs::remove_file(saved)?}Ok(Value::Null)
 }).await.map_err(AppError::internal)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn atomic_backup() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("test.json");
        atomic(&file, b"ancien").unwrap();
        atomic(&file, b"nouveau").unwrap();
        assert_eq!(fs::read(file).unwrap(), b"nouveau");
    }
}
#[tauri::command]
pub fn diagnostic(
    db: tauri::State<Db>,
    action: String,
    component: Option<String>,
    kind: Option<String>,
) -> Result<String> {
    let c = db.conn()?;
    if action == "clear" {
        c.execute("DELETE FROM diagnostic", [])?;
        return Ok(String::new());
    }
    if action == "record" {
        let class = match component.as_deref() {
            Some("audio") => "audio",
            Some("scan") => "scan",
            Some("import") => "import",
            _ => "application",
        };
        let code = match kind.as_deref() {
            Some("NETWORK_ERROR") => "réseau",
            Some("FILE_ACCESS_DENIED") => "accès",
            Some("INVALID_MEDIA") => "format",
            Some("PLAYBACK") => "lecture",
            _ => "opération interrompue",
        };
        c.execute(
            "INSERT INTO diagnostic VALUES(unixepoch(),?,?)",
            [class, code],
        )?;
        c.execute("DELETE FROM diagnostic WHERE rowid NOT IN (SELECT rowid FROM diagnostic ORDER BY rowid DESC LIMIT 300)",[])?;
        return Ok(String::new());
    }
    let mut q=c.prepare("SELECT datetime(at,'unixepoch','localtime')||' · '||component||' · '||kind FROM diagnostic ORDER BY rowid DESC")?;
    let rows = q
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.join("\r\n"))
}
