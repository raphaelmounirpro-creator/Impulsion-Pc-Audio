//! Décodage borné, DSP stéréo et file de trois tampons WinMM.
use crate::{
    error::{AppError, Result},
    tools::Tools,
};
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::Emitter;
use windows::{
    core::{factory, HSTRING},
    Foundation::TypedEventHandler,
    Media::*,
    Win32::{Foundation::HWND, System::WinRT::ISystemMediaTransportControlsInterop},
};
use windows_sys::Win32::Media::Audio::*;

pub type Shared = Arc<Mutex<Player>>;
#[derive(Default)]
pub struct Player {
    pub state: Status,
    pub session: u64,
    pub eq: Mix,
    pub deadline: Option<Instant>,
    pub end_sleep: bool,
    pub controls: Option<SystemMediaTransportControls>,
}
#[derive(Default, Serialize, Clone)]
pub struct Status {
    pub id: String,
    pub playing: bool,
    pub pos: u64,
    pub elapsed: u64,
    pub ended: bool,
    pub error: bool,
    pub level: f32,
    pub remaining: u64,
    pub sleep_end: bool,
    pub smtc: bool,
}
#[derive(Clone, Deserialize, PartialEq)]
pub struct Mix {
    volume: f32,
    enabled: bool,
    gains: [f32; 10],
    pub device: u32,
    #[serde(default)]
    pub boost: f32,
}
impl Default for Mix {
    fn default() -> Self {
        Self {
            volume: 0.65,
            enabled: false,
            gains: [0.; 10],
            device: WAVE_MAPPER,
            boost: 0.,
        }
    }
}
pub fn system(
    hwnd: HWND,
    app: tauri::AppHandle,
) -> windows::core::Result<SystemMediaTransportControls> {
    let api: ISystemMediaTransportControlsInterop = factory::<SystemMediaTransportControls, _>()?;
    let c: SystemMediaTransportControls = unsafe { api.GetForWindow(hwnd)? };
    c.SetIsPlayEnabled(true)?;
    c.SetIsPauseEnabled(true)?;
    c.SetIsNextEnabled(true)?;
    c.SetIsPreviousEnabled(true)?;
    c.ButtonPressed(&TypedEventHandler::<
        SystemMediaTransportControls,
        SystemMediaTransportControlsButtonPressedEventArgs,
    >::new(move |_, args| {
        if let Some(b) = args.as_ref().and_then(|a| a.Button().ok()) {
            use SystemMediaTransportControlsButton as B;
            let action = match b {
                B::Play => "play",
                B::Pause => "pause",
                B::Next => "next",
                B::Previous => "previous",
                _ => return Ok(()),
            };
            let _ = app.emit("transport", action);
        }
        Ok(())
    }))?;
    c.SetIsEnabled(true)?;
    Ok(c)
}
pub fn sync(p: &Player, title: Option<(&str, &str)>) -> windows::core::Result<()> {
    if let Some(c) = &p.controls {
        if let Some((t, a)) = title {
            let u = c.DisplayUpdater()?;
            u.SetType(MediaPlaybackType::Music)?;
            let m = u.MusicProperties()?;
            m.SetTitle(&HSTRING::from(t))?;
            m.SetArtist(&HSTRING::from(a))?;
            u.Update()?;
        }
        c.SetPlaybackStatus(if p.state.playing {
            MediaPlaybackStatus::Playing
        } else {
            MediaPlaybackStatus::Paused
        })?;
    }
    Ok(())
}
#[tauri::command]
pub fn outputs() -> Vec<(u32, String)> {
    let mut out = vec![(WAVE_MAPPER, "Sortie Windows par défaut".into())];
    unsafe {
        for i in 0..waveOutGetNumDevs() {
            let mut c = WAVEOUTCAPSW::default();
            if waveOutGetDevCapsW(i as usize, &mut c, size_of::<WAVEOUTCAPSW>() as u32) == 0 {
                let n = c.szPname;
                out.push((
                    i,
                    String::from_utf16_lossy(&n)
                        .trim_end_matches('\0')
                        .to_string(),
                ))
            }
        }
    }
    out
}
#[tauri::command]
pub fn transport(
    player: tauri::State<'_, Shared>,
    action: String,
    mix: Option<Mix>,
    minutes: Option<i32>,
) -> Result<Status> {
    let mut p = player.lock().map_err(AppError::internal)?;
    match action.as_str() {
        "pause" => p.state.playing = false,
        "resume" if !p.state.id.is_empty() && !p.state.ended && !p.state.error => {
            p.state.playing = true
        }
        "stop" => {
            p.session += 1;
            p.state = Status::default()
        }
        "mix" => {
            if let Some(mut m) = mix {
                m.boost = p.eq.boost;
                p.eq = m
            }
        }
        "timer" => {
            let n = minutes.unwrap_or(0);
            p.end_sleep = n == -1;
            p.deadline = matches!(n, 15 | 30 | 45 | 60)
                .then(|| Instant::now() + Duration::from_secs(n as u64 * 60));
        }
        _ => {}
    }
    if action != "status" {
        let _ = sync(&p, None);
    }
    p.state.remaining = p
        .deadline
        .map_or(0, |t| t.saturating_duration_since(Instant::now()).as_secs());
    p.state.smtc = p.controls.is_some();
    p.state.sleep_end = p.end_sleep;
    Ok(p.state.clone())
}
#[derive(Default, Clone, Copy)]
struct Filter {
    b: [f32; 3],
    a: [f32; 2],
    z: [[f32; 2]; 2],
}
impl Filter {
    fn peak(freq: f32, db: f32) -> Self {
        let w = std::f32::consts::TAU * freq / 48000.;
        let alpha = w.sin() / 2.8;
        let gain = 10f32.powf(db.clamp(-12., 12.) / 40.);
        let d = 1. + alpha / gain;
        let b1 = -2. * w.cos() / d;
        Self {
            b: [(1. + alpha * gain) / d, b1, (1. - alpha * gain) / d],
            a: [b1, (1. - alpha / gain) / d],
            ..Default::default()
        }
    }
    fn sample(&mut self, ch: usize, x: f32) -> f32 {
        let z = &mut self.z[ch];
        let y = x * self.b[0] + z[0];
        z[0] = x * self.b[1] - self.a[0] * y + z[1];
        z[1] = x * self.b[2] - self.a[1] * y;
        y
    }
}
struct Dsp {
    mix: Mix,
    bands: [Filter; 10],
}
impl Dsp {
    fn new(mix: Mix) -> Self {
        Self {
            bands: std::array::from_fn(|i| Filter::peak(31.25 * 2f32.powi(i as i32), mix.gains[i])),
            mix,
        }
    }
    fn pcm(&mut self, b: &mut [u8]) -> f32 {
        let mut level = 0f32;
        let gain =
            self.mix.volume.clamp(0., 1.) * 10f32.powf(self.mix.boost.clamp(-20., 12.) / 20.);
        for (i, s) in b.chunks_exact_mut(2).enumerate() {
            let mut x = i16::from_le_bytes([s[0], s[1]]) as f32;
            if self.mix.enabled {
                for f in &mut self.bands {
                    x = f.sample(i % 2, x)
                }
            }
            x *= gain;
            level = level.max(x.abs());
            s.copy_from_slice(&(x as i16).to_le_bytes())
        }
        level / 32768.
    }
}
pub fn start(shared: Shared, tools: Tools, file: PathBuf, id: String, ms: u64, boost: f32) {
    let session = {
        let mut p = shared.lock().unwrap();
        p.session += 1;
        p.eq.boost = boost;
        p.state = Status {
            id,
            pos: ms,
            playing: true,
            ..Default::default()
        };
        let _ = sync(&p, None);
        p.session
    };
    thread::spawn(move || {
        let result = run(&shared, session, tools, file, ms);
        let mut p = shared.lock().unwrap();
        if session != p.session {
            return;
        }
        p.state.playing = false;
        p.state.level = 0.;
        p.state.error = result.is_err();
        p.state.ended = result.is_ok() && !p.end_sleep;
        p.end_sleep = false;
        let _ = sync(&p, None);
    });
}
struct Output {
    handle: HWAVEOUT,
    headers: Box<[WAVEHDR; 3]>,
    buffers: Box<[[u8; 5760]; 3]>,
}
const SIZE: u32 = size_of::<WAVEHDR>() as _;
impl Drop for Output {
    fn drop(&mut self) {
        // Pinned headers and buffers stay allocated until all requests have returned.
        unsafe {
            waveOutReset(self.handle);
            for h in self.headers.iter_mut() {
                waveOutUnprepareHeader(self.handle, h, SIZE);
            }
            waveOutClose(self.handle);
        }
    }
}
impl Output {
    fn open(device: u32) -> std::result::Result<Self, ()> {
        let fmt = WAVEFORMATEX {
            wFormatTag: 1,
            nChannels: 2,
            nSamplesPerSec: 48000,
            nAvgBytesPerSec: 192000,
            nBlockAlign: 4,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        let mut handle = std::ptr::null_mut();
        if unsafe { waveOutOpen(&mut handle, device, &fmt, 0, 0, 0) } != 0 {
            return Err(());
        }
        let mut o = Self {
            handle,
            headers: Box::default(),
            buffers: Box::new([[0; 5760]; 3]),
        };
        for (i, h) in o.headers.iter_mut().enumerate() {
            h.lpData = o.buffers[i].as_mut_ptr();
            h.dwBufferLength = 5760;
            if unsafe { waveOutPrepareHeader(handle, h, SIZE) } != 0 {
                return Err(());
            }
        }
        Ok(o)
    }
}
fn run(
    shared: &Shared,
    session: u64,
    tools: Tools,
    file: PathBuf,
    ms: u64,
) -> std::result::Result<(), ()> {
    let mix = shared.lock().unwrap().eq.clone();
    let mut out = Output::open(mix.device)?;
    let mut dsp = Dsp::new(mix);
    let mut child = Command::new(tools.verified("ffmpeg").map_err(|_| ())?)
        .creation_flags(0x08000000)
        .args([
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            &format!("{:.3}", ms as f64 / 1000.),
            "-i",
        ])
        .arg(file)
        .args([
            "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "48000", "-f", "s16le", "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ())?;
    let mut reader = child.stdout.take().unwrap();
    let mut active = [false; 3];
    let mut eof = false;
    let mut paused = false;
    let mut bytes = 0u64;
    let mut i = 0;
    let r = loop {
        let mut p = shared.lock().unwrap();
        if p.session != session {
            break Err(());
        }
        if p.deadline.is_some_and(|d| Instant::now() >= d) {
            p.deadline = None;
            p.state.playing = false;
            let _ = sync(&p, None);
        }
        if paused == p.state.playing {
            paused = !paused;
            unsafe {
                if paused {
                    waveOutPause(out.handle);
                } else {
                    waveOutRestart(out.handle);
                }
            }
        }
        if paused {
            drop(p);
            thread::sleep(Duration::from_millis(12));
            continue;
        }
        if p.eq != dsp.mix {
            dsp = Dsp::new(p.eq.clone())
        }
        let h = &mut out.headers[i];
        if active[i] {
            if unsafe { std::ptr::addr_of!(h.dwFlags).read_unaligned() } & WHDR_DONE == 0 {
                drop(p);
                thread::sleep(Duration::from_millis(3));
                continue;
            }
            bytes += h.dwBufferLength as u64;
            p.state.elapsed = bytes / 192;
            p.state.pos = ms + p.state.elapsed;
            active[i] = false;
        }
        drop(p);
        if !eof {
            let b = &mut out.buffers[i];
            let mut n = 0;
            while n < b.len() {
                match reader.read(&mut b[n..]) {
                    Ok(0) | Err(_) => {
                        eof = true;
                        break;
                    }
                    Ok(k) => n += k,
                }
            }
            if n > 0 {
                let level = dsp.pcm(&mut b[..n]);
                shared.lock().unwrap().state.level = level;
                h.dwBufferLength = n as _;
                if unsafe { waveOutWrite(out.handle, h, SIZE) } != 0 {
                    break Err(());
                }
                active[i] = true;
            }
        }
        if eof && !active.contains(&true) {
            break if bytes > 0 && child.wait().is_ok_and(|s| s.success()) {
                Ok(())
            } else {
                Err(())
            };
        }
        i = (i + 1) % 3;
    };
    let _ = child.kill();
    let _ = child.wait();
    r
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boost_1khz() {
        let mut f = Filter::peak(1000., 6.);
        let mut max = 0f32;
        for i in 0..4800 {
            let x = (i as f32 * std::f32::consts::TAU / 48.).sin();
            max = max.max(f.sample(0, x).abs());
            assert_eq!(f.sample(1, 0.), 0.);
        }
        assert!((1.95..2.05).contains(&max))
    }
    #[test]
    #[ignore = "sortie Windows réelle"]
    fn device() {
        let tools = Tools::load(PathBuf::from("binaries"));
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("signal.wav");
        assert!(Command::new(tools.verified("ffmpeg").unwrap())
            .args([
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=1000:duration=2",
                "-loglevel",
                "error"
            ])
            .arg(&f)
            .status()
            .unwrap()
            .success());
        let shared = Shared::default();
        {
            let mut p = shared.lock().unwrap();
            p.eq.enabled = true;
            p.eq.gains[5] = 6.;
            p.eq.volume = 0.1;
        }
        start(shared.clone(), tools, f, "essai".into(), 1250, 0.);
        thread::sleep(Duration::from_secs(3));
        let p = shared.lock().unwrap();
        assert!(p.state.ended);
        assert!((1990..2010).contains(&p.state.pos))
    }
}
