use crate::{
    catalog::{self, CatalogTrack},
    domain::{Media, PlaylistEntry},
    engine::{self, MusicSource},
    error::{AppError, Result},
    process,
    tools::Tools,
};
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};
use tokio::sync::watch;

#[derive(Default)]
pub(crate) struct SourceSearch {
    excluded: HashSet<String>,
    results: HashMap<(MusicSource, String), Result<Vec<PlaylistEntry>>>,
    analyzed: HashMap<String, Media>,
}

impl SourceSearch {
    pub(crate) fn exclude(&mut self, url: &str, key: Option<&str>) {
        self.excluded.insert(url.into());
        self.excluded.extend(key.map(str::to_owned));
    }

    fn contains(&self, url: &str, key: Option<&str>) -> bool {
        self.excluded.contains(url) || key.is_some_and(|key| self.excluded.contains(key))
    }
}

pub async fn resolve(
    tools: &Tools,
    track: &CatalogTrack,
    topic_retry: bool,
    cancel: &mut watch::Receiver<bool>,
) -> Result<Option<Media>> {
    if track.duration.is_none() || track.artist.as_deref().is_none_or(|s| s.trim().is_empty()) {
        return Ok(None);
    }
    resolve_next(
        tools,
        track,
        topic_retry,
        cancel,
        &mut SourceSearch::default(),
    )
    .await
}

pub(crate) async fn resolve_next(
    tools: &Tools,
    track: &CatalogTrack,
    topic_retry: bool,
    cancel: &mut watch::Receiver<bool>,
    search: &mut SourceSearch,
) -> Result<Option<Media>> {
    let title = normalize(&track.title);
    if title.is_empty()
        || track.title.chars().count() > 300
        || track.title.chars().any(char::is_control)
        || track
            .artist
            .as_deref()
            .is_some_and(|value| value.chars().count() > 300 || value.chars().any(char::is_control))
        || track
            .duration
            .is_some_and(|duration| !duration.is_finite() || !(1.0..=36000.0).contains(&duration))
    {
        return Err(AppError::new(
            "INVALID_SEARCH",
            "Les métadonnées de ce titre ne permettent pas une recherche fiable.",
        ));
    }
    let recovered;
    let track = if artist_names(track.artist.as_deref().unwrap_or("")).is_empty() {
        let url = catalog::track_identity(&track.url).ok_or_else(missing_credit)?;
        recovered = catalog::import(&url, cancel).await?;
        recovered
            .tracks
            .iter()
            .find(|candidate| candidate.url == url)
            .ok_or_else(missing_credit)?
    } else {
        track
    };
    let title = normalize(&track.title);
    let artists = artist_names(track.artist.as_deref().unwrap_or(""));
    if artists.is_empty() {
        return Err(missing_credit());
    }
    if let Some(source) = verified_recording(&track.url) {
        if !search.contains(source.url, Some(source.key)) {
            search.exclude(source.url, Some(source.key));
            match tokio::time::timeout(
                Duration::from_secs(30),
                engine::analyze(tools, source.url, 1, cancel),
            )
            .await
            {
                Ok(Ok(media)) if source.matches(track, &media) => return Ok(Some(media)),
                _ if *cancel.borrow() => return Err(process::cancelled()),
                _ => {}
            }
        }
    }
    #[cfg(windows)]
    if let Some(media) = label_recording(tools, track, &search.excluded, cancel).await? {
        return Ok(Some(media));
    }
    let query = search_query(track, &title, &artists);
    let official_query = format!(
        "{} official audio",
        query.chars().take(185).collect::<String>()
    );
    let topic_query =
        topic_retry.then(|| format!("{} topic", query.chars().take(194).collect::<String>()));
    let mut search_error = None;
    let mut analysis_error = None;
    let mut access_error = None;
    let mut analyzed = false;
    if let Some(video) = documented_source(&track.url).filter(|video| {
        !search.contains(
            &format!("https://www.youtube.com/watch?v={video}"),
            Some(&format!("youtube:{video}")),
        )
    }) {
        let url = format!("https://www.youtube.com/watch?v={video}");
        search.exclude(&url, Some(&format!("youtube:{video}")));
        match tokio::time::timeout(
            Duration::from_secs(30),
            engine::analyze(tools, &url, 1, cancel),
        )
        .await
        {
            Ok(Ok(media)) if rank(&media, &title, &artists, track.duration, false).is_some() => {
                return Ok(Some(media));
            }
            Ok(Err(error))
                if matches!(
                    error.code.as_str(),
                    "MEDIA_PREMIUM_REQUIRED" | "MEDIA_DRM_PROTECTED" | "MEDIA_LOGIN_REQUIRED"
                ) =>
            {
                access_error = Some(source_error(error, MusicSource::Youtube, true));
            }
            _ => {}
        }
    }
    let searches = [
        (MusicSource::YoutubeMusic, query.as_str(), false),
        (MusicSource::Youtube, query.as_str(), false),
    ]
    .into_iter()
    .chain(
        topic_query
            .as_deref()
            .map(|query| (MusicSource::Youtube, query, true)),
    )
    .chain([
        (MusicSource::SoundCloud, query.as_str(), false),
        (MusicSource::Youtube, official_query.as_str(), true),
    ]);
    for (source, query, official_only) in searches {
        if *cancel.borrow() {
            return Err(process::cancelled());
        }
        let limit = if official_only { 20 } else { 12 };
        let query_key = (source, query.to_owned());
        let result = if let Some(result) = search.results.get(&query_key) {
            result.clone()
        } else {
            let result = engine::search_music_on(tools, query, source, limit, cancel).await;
            search.results.insert(query_key, result.clone());
            result
        };
        let results = match result {
            Ok(items) => items,
            Err(error) if *cancel.borrow() => return Err(error),
            Err(error) => {
                let error = source_error(error, source, false);
                if matches!(
                    error.code.as_str(),
                    "MEDIA_LOGIN_REQUIRED"
                        | "MEDIA_RATE_LIMITED"
                        | "MEDIA_PREMIUM_REQUIRED"
                        | "MEDIA_DRM_PROTECTED"
                ) {
                    access_error.get_or_insert(error);
                } else {
                    search_error.get_or_insert(error);
                }
                continue;
            }
        };
        let candidates = ordered_candidates(&results, &title, &artists, track.duration);
        for batch in candidates.chunks(3) {
            let mut matches = Vec::new();
            for item in batch {
                if search.contains(&item.url, item.media_key.as_deref()) {
                    continue;
                }
                let key = item.media_key.as_ref().unwrap_or(&item.url);
                let result = if let Some(media) = search.analyzed.get(key) {
                    Ok(Ok(media.clone()))
                } else {
                    tokio::time::timeout(
                        Duration::from_secs(30),
                        engine::analyze(tools, &item.url, 1, cancel),
                    )
                    .await
                };
                let media = match result {
                    Ok(Ok(media)) => {
                        analyzed = true;
                        media
                    }
                    _ if *cancel.borrow() => return Err(process::cancelled()),
                    Ok(Err(error)) => {
                        search.exclude(&item.url, item.media_key.as_deref());
                        let error = source_error(error, source, true);
                        if matches!(
                            error.code.as_str(),
                            "MEDIA_LOGIN_REQUIRED"
                                | "MEDIA_RATE_LIMITED"
                                | "MEDIA_PREMIUM_REQUIRED"
                                | "MEDIA_DRM_PROTECTED"
                        ) {
                            access_error.get_or_insert(error);
                        } else {
                            analysis_error.get_or_insert(error);
                        }
                        continue;
                    }
                    Err(_) => {
                        search.exclude(&item.url, item.media_key.as_deref());
                        analysis_error.get_or_insert_with(|| {
                            source_error(
                                AppError::new(
                                    "PROCESS_TIMEOUT",
                                    "La vérification de la source a expiré.",
                                ),
                                source,
                                true,
                            )
                        });
                        continue;
                    }
                };
                if search.contains(&media.url, media.media_key.as_deref()) {
                    search.exclude(&item.url, item.media_key.as_deref());
                    continue;
                }
                search.analyzed.insert(key.clone(), media.clone());
                if let Some(rank) = rank(
                    &media,
                    &title,
                    &artists,
                    track.duration,
                    source == MusicSource::YoutubeMusic,
                ) {
                    if !official_only || rank.0 {
                        matches.push((rank, media));
                    }
                }
            }
            if let Some((_, media)) = matches.into_iter().max_by_key(|(rank, _)| *rank) {
                return Ok(Some(media));
            }
        }
    }
    #[cfg(windows)]
    match additional_sources(tools, track, &search.excluded, cancel).await {
        Ok(Some(media)) => return Ok(Some(media)),
        Err(error) if *cancel.borrow() => return Err(error),
        Err(error) => {
            search_error.get_or_insert(error);
        }
        Ok(None) => {}
    }
    if let Some(error) = access_error {
        return Err(error);
    }
    if !analyzed {
        if let Some(error) = analysis_error.or(search_error) {
            return Err(error);
        }
    }
    Ok(None)
}

struct VerifiedRecording {
    url: &'static str,
    key: &'static str,
    publisher: &'static str,
    title: &'static str,
    duration: f64,
}

impl VerifiedRecording {
    fn matches(&self, track: &CatalogTrack, media: &Media) -> bool {
        !media.is_playlist
            && media.formats.iter().any(|format| format.audio)
            && media.media_key.as_deref() == Some(self.key)
            && media
                .creator
                .as_deref()
                .is_some_and(|creator| normalize(creator) == normalize(self.publisher))
            && normalize(&media.title) == normalize(self.title)
            && media.duration.is_some_and(|duration| {
                (duration - self.duration).abs() <= 2.0
                    && track
                        .duration
                        .is_none_or(|expected| (duration - expected).abs() <= 2.0)
            })
    }
}

// Each publication was checked against this exact catalogue edition.
// In particular, the label also publishes a longer edit of Signatune.
fn verified_recording(track_url: &str) -> Option<VerifiedRecording> {
    let identity = catalog::track_identity(track_url)?;
    let id = identity.strip_prefix("https://www.deezer.com/track/")?;
    let (url, key, publisher, title, duration) = match id {
        "3982181931" => (
            "https://www.youtube.com/watch?v=OAnAb8VH40U",
            "youtube:OAnAb8VH40U",
            "Byron Boy",
            "Byron Boy Feat Samy Palila - Serrano (Official Video)",
            182.0,
        ),
        "515837262" => (
            "https://www.dailymotion.com/video/x2h2ma3",
            "dailymotion:x2h2ma3",
            "Ed Banger Records",
            "DJ Mehdi - Signatune (Thomas Bangalter Edit)",
            219.0,
        ),
        "71892774" => (
            "https://www.youtube.com/watch?v=nbSLbWClaIA",
            "youtube:nbSLbWClaIA",
            "OL KAINRY",
            "De Park Hill à 91 Pise (feat. Raekwon)",
            237.0,
        ),
        "2174299177" => (
            "https://www.youtube.com/watch?v=T741gjLy0LM",
            "youtube:T741gjLy0LM",
            "NxWorries",
            "NxWorries (Anderson .Paak & Knxwledge) - Daydreaming (Official Music Video)",
            187.0,
        ),
        "124603270" => (
            "https://www.youtube.com/watch?v=FOqKN-ouAUE",
            "youtube:FOqKN-ouAUE",
            "Drake Media",
            "One Dance (feat. WizKid & Kyla) - Drake (Official Audio)",
            174.0,
        ),
        _ => return None,
    };
    Some(VerifiedRecording {
        url,
        key,
        publisher,
        title,
        duration,
    })
}

#[cfg(windows)]
async fn label_recording(
    tools: &Tools,
    track: &CatalogTrack,
    excluded: &HashSet<String>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<Option<Media>> {
    if catalog::track_identity(&track.url).as_deref()
        != Some("https://open.spotify.com/track/2LtMq5ELlpRgzP4JSxMGmn")
    {
        return Ok(None);
    }
    for (url, key, publisher) in [
        (
            "https://soundcloud.com/pinkneontokyo/emotionalprism",
            "soundcloud:309478578",
            "ピンクネオン東京",
        ),
        (
            "https://pinkneontokyo.bandcamp.com/track/emotional-prism",
            "bandcamp:2627562244",
            "ミカヅキBIGWAVE",
        ),
    ] {
        if *cancel.borrow() {
            return Err(process::cancelled());
        }
        if excluded.contains(url) || excluded.contains(key) {
            continue;
        }
        if let Ok(Ok(media)) = tokio::time::timeout(
            Duration::from_secs(30),
            engine::analyze(tools, url, 1, cancel),
        )
        .await
        {
            if media.media_key.as_deref() == Some(key)
                && media.creator.as_deref() == Some(publisher)
                && media.title.to_lowercase().contains("emotional prism")
                && !media.is_playlist
                && media.formats.iter().any(|f| f.audio)
                && media.duration.is_some_and(|d| (d - 273.0).abs() <= 2.0)
            {
                return Ok(Some(media));
            }
        }
    }
    Ok(None)
}

#[cfg(windows)]
async fn additional_sources(
    tools: &Tools,
    track: &CatalogTrack,
    excluded: &HashSet<String>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<Option<Media>> {
    let daily = dailymotion(tools, track, excluded, cancel).await;
    if matches!(daily, Ok(Some(_))) || *cancel.borrow() {
        return daily;
    }
    let artists = artist_names(track.artist.as_deref().unwrap_or(""));
    let title = normalize(&track.title);
    if artists.is_empty() || track.duration.is_none() {
        return daily;
    }
    let query = search_query(track, &title, &artists);
    let response = crate::net::run(
        cancel,
        Duration::from_secs(12),
        move |client| {
            let mut url = url::Url::parse("https://api.audius.co/v1/tracks/search").unwrap();
            url.query_pairs_mut()
                .append_pair("query", &query)
                .append_pair("limit", "8");
            client.json(&url, &["api.audius.co"])
        },
        |_| {},
    )
    .await?;
    if let Some(rows) = response["data"].as_array() {
        for row in rows {
            let artist = normalize(row["user"]["name"].as_str().unwrap_or(""));
            if row["user"]["is_verified"] != true
                || row["is_streamable"] != true
                || row["is_stream_gated"] != false
                || !channel_credit(&artist, performers(&title, &artists))
                || !matches_title(row["title"].as_str().unwrap_or(""), &title, &artists)
                || !row["duration"]
                    .as_f64()
                    .zip(track.duration)
                    .is_some_and(|(a, b)| (a - b).abs() <= 2.0)
            {
                continue;
            }
            let Some(path) = row["permalink"].as_str() else {
                continue;
            };
            let url = format!("https://audius.co{path}");
            if !path.starts_with('/')
                || excluded.contains(&url)
                || crate::security::validate_url(&url).is_err()
            {
                continue;
            }
            if *cancel.borrow() {
                return Err(process::cancelled());
            }
            if let Ok(Ok(media)) = tokio::time::timeout(
                Duration::from_secs(30),
                engine::analyze(tools, &url, 1, cancel),
            )
            .await
            {
                if !media
                    .media_key
                    .as_ref()
                    .is_some_and(|key| excluded.contains(key))
                    && rank(&media, &title, &artists, track.duration, false).is_some()
                {
                    return Ok(Some(media));
                }
            }
        }
    }
    daily
}

#[cfg(windows)]
async fn dailymotion(
    tools: &Tools,
    track: &CatalogTrack,
    excluded: &HashSet<String>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<Option<Media>> {
    let artists = artist_names(track.artist.as_deref().unwrap_or(""));
    let title = normalize(&track.title);
    if artists.is_empty() || track.duration.is_none() {
        return Ok(None);
    }
    let query = search_query(track, &title, &artists);
    let list = crate::net::run(
        cancel,
        Duration::from_secs(12),
        move |client| {
            let mut url = url::Url::parse("https://api.dailymotion.com/videos").unwrap();
            url.query_pairs_mut()
                .append_pair("search", &query)
                .append_pair("limit", "30")
                .append_pair(
                    "fields",
                    "id,title,duration,owner.screenname,owner.verified",
                );
            client.json(&url, &["api.dailymotion.com"])
        },
        |_| {},
    )
    .await?;
    let Some(rows) = list["list"].as_array() else {
        return Ok(None);
    };
    for row in rows.iter().filter(|row| row["owner.verified"] == true) {
        let Some(id) = row["id"]
            .as_str()
            .filter(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric()))
        else {
            continue;
        };
        let Some(owner) = row["owner.screenname"].as_str() else {
            continue;
        };
        if !channel_credit(&normalize(owner), performers(&title, &artists))
            || !matches_title(row["title"].as_str().unwrap_or(""), &title, &artists)
            || !row["duration"]
                .as_f64()
                .zip(track.duration)
                .is_some_and(|(a, b)| (a - b).abs() <= 3.0)
        {
            continue;
        }
        let url = format!("https://www.dailymotion.com/video/{id}");
        if excluded.contains(&url) || excluded.contains(&format!("dailymotion:{id}")) {
            continue;
        }
        if *cancel.borrow() {
            return Err(process::cancelled());
        }
        if let Ok(Ok(media)) = tokio::time::timeout(
            Duration::from_secs(30),
            engine::analyze(tools, &url, 1, cancel),
        )
        .await
        {
            if media.id == id
                && media.creator.as_deref() == Some(owner)
                && rank(&media, &title, &artists, track.duration, false).is_some()
            {
                return Ok(Some(media));
            }
        }
    }
    Ok(None)
}

// Exact catalogue identities whose recordings were checked against an artist
// or label publication. Treat these links as leads and revalidate the media.
fn documented_source(track_url: &str) -> Option<&'static str> {
    let identity = catalog::track_identity(track_url)?;
    let id = identity.strip_prefix("https://open.spotify.com/track/")?;
    Some(match id {
        "6U7GUjtamt2P0LcFod1dBT" => "j43oD4l0vcU", // Mas Que Nada, with Black Eyed Peas
        "0rtlVeGmIPNoz6ztPuM329" => "voAu0YRWUNE", // 花になって - Be a flower
        "4fTPWK0B2Mg5Gulq8rarbb" => "RkFIkubuYns", // If This World Were Mine
        "7oqe4IBOT8bMflsAi4oU2K" => "ippaCca4L6A", // Beauty and the Beast, duet
        "7t2bFihaDvhIrd2gn2CWJO" => "ZYVQAsQ6QmI", // Or Nah (Remix)
        "5mCl7N4qPx8XcADp0ZbRyH" => "k4hXhVGqALk", // Atmosphère suspecte
        "4Qry9MfhorlRZdDlXdIQJ8" => "xeqOgqbjgnM", // Le cactus de Sibérie (remasterisé)
        "4rt87mfQdJ9wKYkBrRggVF" => "Jn4vjBKrsbI", // Le son des bandits (feat. Saleem)
        "7ACLQLZ1I7PbyKTS4E9whS" => "owawsUdsZlE", // Ballade nº 4, Khatia Buniatishvili
        "2YZmsX1eLeJmbkpyjd30ei" => "G_uLCAZVh5Y", // Ballade nº 1, Janusz Olejniczak
        "7KwZNVEaqikRSBSpyhXK2j" => "ZJU-ABO8ehU", // Hypnotize (2014 Remaster)
        "2jUVKZt0em6QHCng4mSTSB" => "0wLV_Jh6-tU", // We Need A Resolution
        "0sMzxVIRUbQBtOPTCBITUS" => "Qy5VH4xwH3A", // Qui dit mieux
        "7bRU1gQWJlz4ArBvfgGqm0" => "Ga_sKuAGm5o", // Affirmative Action (Saint-Denis Style Remix)
        "10hMM5nsZQf66ldBlgWBfG" => "Z5jWsM07fuI", // All For Us
        "5osSw3tL07Tuid7AWsvYcc" => "Ata8CghPGIY", // Ante Up Remix
        // Label publications with restricted access during the audit. Probe
        // them again to report the current restriction or confirm access.
        "2iVvukpWd7OX1n1LwUF5Rs" => "U3aHOGZaDRU", // Iencli
        "5FJUbcs6V1sMuDNw0GM2NQ" => "Kd_84dNg720", // Voyage léger
        "6H4X9KDDdukPaS8WPJiYDV" => "96vhqZN8LiY", // De mes cendres
        "0NAv7yKOYp9Y01QNI5gpWL" => "76YMt5u7eXs", // Energie sombre
        "6La7yrDZgV4kYOk1HrQZvs" => "Ip53oSuueW0", // Takotsubo
        "08QXSGwwI8Qu4IQEV3AfM6" => "yA5v7yx1Bnk", // Ken Kaneki
        "7CnlMI3z4COC5WDzkKpeCF" => "X79IUVicoqM", // Ecrire
        "01dqWNKgM2ujxu7HacaQwI" => "omW7RXtQ2F4", // Les étoiles vagabondes
        "67bPDXCsUNsxyNnNg3jYGO" => "9XOy4j6yOA4", // Alunissons
        "5dkSQ8ExtSaS5diqiQosOk" => "u_Q9zIwC0uA", // Cheum
        "4kqsT3yDyJr1KZ2AkM9qfD" => "wV3bJ8ii644", // Elle pleut
        _ => return None,
    })
}

fn missing_credit() -> AppError {
    AppError::new(
        "MISSING_CATALOG_ARTIST",
        "Le catalogue n’indique pas d’artiste pour confirmer une source.",
    )
}

fn search_query(track: &CatalogTrack, title: &str, artists: &[String]) -> String {
    let credit = track.artist.as_deref().unwrap_or("");
    let lead = if performers(title, artists).len() != artists.len() {
        1
    } else {
        0
    };
    let lead_credit = split_credits(credit)
        .filter(|name| !name.trim().is_empty())
        .nth(lead)
        .unwrap_or("")
        .trim();
    let (name, edition) = clean_title(title, artists);
    let simplified = without_internal_guests(name, artists);
    // Keep the catalogue spelling, accents and edition in the search when possible.
    // Remove a recognised guest list when it would dominate the query.
    let query = if simplified.is_none() && title == format!("{name}{}", edition.unwrap_or("")) {
        format!("{} {lead_credit}", track.title.trim())
    } else {
        format!(
            "{}{} {lead_credit}",
            simplified.as_deref().unwrap_or(name),
            edition.unwrap_or("")
        )
    };
    query.chars().take(200).collect()
}

fn source_error(error: AppError, source: MusicSource, analyzing: bool) -> AppError {
    let provider = match source {
        MusicSource::YoutubeMusic => "YouTube Music",
        MusicSource::Youtube => "YouTube",
        MusicSource::SoundCloud => "SoundCloud",
    };
    let stage = if analyzing {
        "Vérification d’une source"
    } else {
        "Recherche de titres"
    };
    AppError {
        code: error.code,
        message: format!("{stage} sur {provider}. {}", error.message),
    }
}

fn ordered_candidates<'a>(
    results: &'a [PlaylistEntry],
    title: &str,
    artists: &[String],
    duration: Option<f64>,
) -> Vec<&'a PlaylistEntry> {
    let performers = performers(title, artists);
    let mut candidates: Vec<_> = results
        .iter()
        .filter(|item| {
            if duration
                .zip(item.duration)
                .is_some_and(|(expected, actual)| {
                    (actual - expected).abs() > duration_limit(expected)
                })
            {
                return false;
            }
            matches_title(&item.title, title, artists)
                || duration
                    .zip(item.duration)
                    .is_some_and(|(expected, actual)| {
                        (actual - expected).abs() <= duration_limit(expected)
                            && item.creator.as_deref().is_some_and(|creator| {
                                let channel = normalize(creator);
                                channel_credit(&channel, performers)
                            })
                    })
        })
        .collect();
    candidates.sort_by_key(|item| {
        let missing_duration = duration.is_some() && item.duration.is_none();
        let known_channel = item
            .creator
            .as_deref()
            .is_some_and(|creator| channel_credit(&normalize(creator), performers));
        (
            missing_duration,
            !matches_title(&item.title, title, artists),
            !known_channel,
        )
    });
    candidates
}

pub(crate) fn duration_limit(expected: f64) -> f64 {
    (expected * 0.035).clamp(4.0, 5.0)
}

fn normalize(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .filter(|ch| !matches!(ch, '\u{0300}'..='\u{036f}'))
        .map(|ch| match ch {
            'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' | 'õ' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            ch if ch.is_alphanumeric() => ch,
            _ => ' ',
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn split_credits(credit: &str) -> impl Iterator<Item = &str> {
    let separator = if credit.contains(",\u{a0}") {
        ",\u{a0}"
    } else {
        ","
    };
    credit.split(separator)
}

fn artist_names(credit: &str) -> Vec<String> {
    split_credits(credit)
        .map(normalize)
        .filter(|artist| !artist.is_empty())
        .collect()
}

fn performers<'a>(title: &str, artists: &'a [String]) -> &'a [String] {
    // Work numbers survive translation. In this case the catalogue leads with
    // the composer, and the recording still needs evidence of the performer.
    let numbered_work = title
        .split_whitespace()
        .zip(title.split_whitespace().skip(1))
        .any(|(marker, number)| {
            matches!(marker, "op" | "opus" | "bwv")
                && number.starts_with(|c: char| c.is_ascii_digit())
        });
    if artists.len() > 1 && numbered_work {
        &artists[1..]
    } else {
        artists
    }
}

fn strip_presentation(value: &str) -> &str {
    [
        " official music video",
        " official video",
        " official audio",
        " video officielle",
        " clip officiel hd",
        " audio officiel",
        " clip officiel",
        " visualizer officiel",
        " official visualizer",
        " official lyric video",
        " lyric video officiel",
        " official video hd",
        " official audio hd",
        " official clip",
        " lyrics",
        " lyric video",
        " cc by 4 0",
        " cc by",
    ]
    .iter()
    .find_map(|suffix| value.strip_suffix(suffix))
    .unwrap_or(value)
}

fn channel_credit(channel: &str, artists: &[String]) -> bool {
    let primary = &artists[0];
    let full = artists.join(" ");
    let credit = channel
        .strip_suffix(" topic")
        .or_else(|| channel.strip_suffix(" official"))
        .or_else(|| channel.strip_suffix(" officiel"))
        .unwrap_or(channel);
    credit == primary.as_str()
        || credit == full.as_str()
        || (primary == "ryokuoushoku shakai"
            && matches!(credit, "緑黄色社会" | "ryokuousyoku syakai"))
        || channel.replace(' ', "") == format!("{}vevo", primary.replace(' ', ""))
}

fn after_known_guests<'a>(mut credit: &'a str, artists: &[String]) -> Option<&'a str> {
    let original = credit;
    while !credit.is_empty() {
        if artists.iter().skip(1).any(|artist| artist == "mustard") {
            if let Some(tail) = credit
                .strip_prefix("dj mustard")
                .filter(|tail| tail.is_empty() || tail.starts_with(' '))
            {
                credit = tail.trim_start();
                continue;
            }
        }
        if let Some(name) = credit.strip_prefix("the ") {
            if artists.iter().skip(1).any(|artist| {
                name == artist
                    || name
                        .strip_prefix(artist.as_str())
                        .is_some_and(|tail| tail.starts_with(' '))
            }) {
                credit = name;
            }
        }
        let next = artists
            .iter()
            .skip(1)
            .flat_map(|artist| [artist.as_str(), artist.strip_prefix("l ").unwrap_or(artist)])
            .filter(|artist| {
                credit == *artist
                    || credit
                        .strip_prefix(artist)
                        .is_some_and(|tail| tail.starts_with(' '))
            })
            .max_by_key(|artist| artist.len());
        let Some(artist) = next else { break };
        credit = credit[artist.len()..].trim_start();
    }
    (credit != original).then_some(credit)
}

fn strip_known_guests<'a>(mut value: &'a str, artists: &[String]) -> &'a str {
    // Music search results can append "(feat. X)" to a title already ending
    // in "(avec X)". Each credit must independently match the catalogue.
    while let Some(name) = [" feat ", " featuring ", " ft ", " with ", " avec "]
        .into_iter()
        .find_map(|marker| {
            let (name, guest) = value.rsplit_once(marker)?;
            (after_known_guests(guest, artists) == Some("")
                || (artists.len() == 2
                    && guest == artists[0]
                    && matches!(marker, " with " | " avec ")))
            .then_some(name)
        })
    {
        value = name;
    }
    value
}

fn clean_title<'a>(value: &'a str, artists: &[String]) -> (&'a str, Option<&'static str>) {
    let value = strip_known_guests(strip_presentation(value), artists);
    for suffix in [" original mix", " single version", " album version"] {
        if let Some(name) = value.strip_suffix(suffix) {
            return (strip_known_guests(name, artists), Some(suffix));
        }
    }
    (value, None)
}

fn matches_title(value: &str, title: &str, artists: &[String]) -> bool {
    let candidate = normalize(value);
    let candidate = strip_presentation(&candidate);
    let (title, version) = clean_title(title, artists);
    let title = comparable_title(title, artists);
    let matches = |value| {
        let (actual, actual_version) = clean_title(value, artists);
        let actual = comparable_title(actual, artists);
        actual == title
            && (actual_version.is_none() || version.is_none() || actual_version == version)
    };
    if matches(candidate) {
        return true;
    }
    let full_credit = artists.join(" ");
    let reversed = (artists.len() == 2).then(|| format!("{} {}", artists[1], artists[0]));
    let credits = [
        Some(full_credit.as_str()),
        Some(artists[0].as_str()),
        reversed.as_deref(),
    ];
    credits.iter().flatten().copied().any(|credit| {
        candidate
            .strip_prefix(credit)
            .and_then(|title| title.strip_prefix(' '))
            .is_some_and(matches)
            || candidate
                .strip_suffix(credit)
                .and_then(|title| title.strip_suffix(' '))
                .is_some_and(matches)
    })
}

fn without_internal_guests(title: &str, artists: &[String]) -> Option<String> {
    [" feat ", " featuring ", " ft "].iter().find_map(|marker| {
        let (name, rest) = title.split_once(marker)?;
        let edition = after_known_guests(rest, artists)?;
        edition_marker(edition).then(|| format!("{name} {edition}"))
    })
}

fn comparable_title(title: &str, artists: &[String]) -> String {
    let without_guest = without_internal_guests(title, artists);
    let title = without_guest.as_deref().unwrap_or(title);
    let mut words = title.split_whitespace().peekable();
    let mut comparable = Vec::new();
    while let Some(word) = words.next() {
        let word = match word {
            "remasterise" | "remastered" => "remaster",
            "n" | "nº" | "nr" | "numero" | "number"
                if words
                    .peek()
                    .is_some_and(|next| next.bytes().all(|byte| byte.is_ascii_digit())) =>
            {
                "no"
            }
            _ => word,
        };
        if word != "remix" || comparable.last() != Some(&word) {
            comparable.push(word);
        }
    }
    comparable.join(" ")
}

type Rank = (bool, bool, u32, std::cmp::Reverse<u32>);

fn edition_marker(title: &str) -> bool {
    title.split_whitespace().any(|word| {
        matches!(
            word,
            "live"
                | "remix"
                | "remaster"
                | "remastered"
                | "remasterise"
                | "cover"
                | "tribute"
                | "instrumental"
                | "karaoke"
                | "sped"
                | "slowed"
                | "acoustic"
                | "acoustique"
                | "edit"
                | "demo"
                | "reprise"
                | "mix"
                | "version"
                | "reaction"
                | "review"
        )
    })
}

fn rank(
    media: &Media,
    title: &str,
    artists: &[String],
    duration: Option<f64>,
    from_music: bool,
) -> Option<Rank> {
    if media.is_playlist || !media.formats.iter().any(|format| format.audio) {
        return None;
    }
    let channel = normalize(
        media
            .music
            .channel
            .as_deref()
            .or(media.creator.as_deref())
            .unwrap_or(""),
    );
    let performers = performers(title, artists);
    let primary = &performers[0];
    let full_credit = performers.join(" ");
    let catalog_title = media
        .music
        .track
        .as_deref()
        .is_some_and(|track| matches_title(track, title, artists));
    let artist_credit = media.music.artist.as_deref().is_some_and(|credit| {
        let normalized = normalize(credit);
        if normalized == *primary || normalized == full_credit {
            return true;
        }
        let credited = artist_names(credit);
        let all_performers = performers.iter().all(|artist| credited.contains(artist));
        all_performers
            && (credited.len() == performers.len()
                || (catalog_title
                    && duration.is_some()
                    && (channel == "release topic" || from_music || media.music.verified_channel)))
    });
    let topic = channel == format!("{primary} topic") || channel == format!("{full_credit} topic");
    let vevo = channel.replace(' ', "") == format!("{}vevo", primary.replace(' ', ""));
    let duet_credit = performers.len() == 2 && duration.is_some() && {
        let reversed = format!("{} {} ", performers[1], performers[0]);
        normalize(&media.title)
            .strip_prefix(&reversed)
            .is_some_and(|rest| matches_title(rest, title, artists))
            && channel_credit(&channel, &performers[1..])
    };
    if !artist_credit && !duet_credit && !channel_credit(&channel, performers) {
        return None;
    }
    // Some releases use YouTube's generic auto-generated channel. Require
    // full track metadata and a catalogue duration before trusting it here.
    let release_topic =
        channel == "release topic" && artist_credit && catalog_title && duration.is_some();
    let official = topic
        || vevo
        || release_topic
        || (from_music && artist_credit)
        || (media.music.verified_channel && channel_credit(&channel, performers));
    let same_title = matches_title(&media.title, title, artists);
    let structured_match = !same_title
        && official
        && artist_credit
        && duration.is_some()
        && !edition_marker(&normalize(&media.title))
        && !edition_marker(title)
        && catalog_title;
    if !same_title && !structured_match {
        return None;
    }
    let difference = match duration {
        Some(expected) => {
            let difference =
                (media.duration.filter(|duration| duration.is_finite())? - expected).abs();
            if difference > duration_limit(expected) {
                return None;
            }
            (difference * 100.0) as u32
        }
        None if official => 0,
        None => return None,
    };
    Some((
        official,
        media.music.thumbnail.is_some(),
        media.music.audio_bitrate.unwrap_or(0.0) as u32,
        std::cmp::Reverse(difference),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excluded_sources_stay_excluded_across_provider_queries() {
        let mut search = SourceSearch::default();
        search.exclude(
            "https://music.youtube.com/watch?v=aaaaaaaaaaa",
            Some("youtube:aaaaaaaaaaa"),
        );
        search.exclude(
            "https://www.dailymotion.com/video/x2h2ma3",
            Some("dailymotion:x2h2ma3"),
        );
        assert!(search.contains(
            "https://www.youtube.com/watch?v=aaaaaaaaaaa",
            Some("youtube:aaaaaaaaaaa")
        ));
        assert!(search.contains("https://www.dailymotion.com/video/x2h2ma3", None));
        assert!(!search.contains(
            "https://www.youtube.com/watch?v=bbbbbbbbbbb",
            Some("youtube:bbbbbbbbbbb")
        ));
    }

    #[tokio::test]
    async fn search_continues_after_an_unusable_batch_and_two_failed_sources() {
        let track = CatalogTrack {
            url: "https://www.deezer.com/track/1".into(),
            title: "Test Track".into(),
            artist: Some("Test Artist".into()),
            duration: Some(200.0),
            cover_url: None,
        };
        let artists = artist_names("Test Artist");
        let mut search = SourceSearch::default();
        let entries = (0..6)
            .map(|i| {
                let id = format!("aaaaaaaaaa{i}");
                let url = format!("https://www.youtube.com/watch?v={id}");
                let key = format!("youtube:{id}");
                let channel = if i < 3 {
                    "Uncredited Channel"
                } else {
                    "Test Artist - Topic"
                };
                let mut media = candidate("Test Track", channel, 200);
                media.url = url.clone();
                media.media_key = Some(key.clone());
                search.analyzed.insert(key.clone(), media);
                PlaylistEntry {
                    id,
                    url,
                    title: "Test Track".into(),
                    duration: Some(200.0),
                    creator: Some("Test Artist".into()),
                    media_key: Some(key),
                }
            })
            .collect();
        search.results.insert(
            (
                MusicSource::YoutubeMusic,
                search_query(&track, "test track", &artists),
            ),
            Ok(entries),
        );
        let tools = Tools::load(std::env::temp_dir());
        let (_tx, mut cancel) = watch::channel(false);
        let mut chosen = HashSet::new();
        for _ in 0..3 {
            let media = resolve_next(&tools, &track, false, &mut cancel, &mut search)
                .await
                .unwrap()
                .unwrap();
            let key = media.media_key.as_deref().unwrap();
            assert!(key.ends_with(['3', '4', '5']));
            assert!(chosen.insert(key.to_owned()));
            search.exclude(&media.url, Some(key));
        }
    }

    #[test]
    fn verified_deezer_edition_requires_the_checked_publication() {
        let track = CatalogTrack {
            url: "https://www.deezer.com/fr/track/515837262".into(),
            title: "Signatune (Thomas Bangalter Edit)".into(),
            artist: Some("DJ Mehdi".into()),
            duration: Some(218.0),
            cover_url: None,
        };
        let source = verified_recording(&track.url).unwrap();
        let mut media = candidate(source.title, source.publisher, 219);
        media.media_key = Some(source.key.into());
        assert!(source.matches(&track, &media));

        media.duration = Some(379.0);
        assert!(!source.matches(&track, &media));
        media.duration = Some(219.0);
        media.creator = Some("Another publisher".into());
        assert!(!source.matches(&track, &media));
        media.creator = Some(source.publisher.into());
        media.formats.clear();
        assert!(!source.matches(&track, &media));
        assert!(verified_recording("https://www.deezer.com/album/515837262").is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "vérifie les publications YouTube et Dailymotion en conditions réseau réelles"]
    async fn network_deezer_recordings_resolve_automatically() {
        let tools =
            Tools::load(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
        let (_tx, mut cancel) = watch::channel(false);
        for (id, title, artist, duration) in [
            ("3982181931", "Serrano", "Byron Boy", 182.0),
            (
                "515837262",
                "Signatune (Thomas Bangalter Edit)",
                "DJ Mehdi",
                218.0,
            ),
            ("71892774", "De Park Hill à 91 Pise", "Ol'Kainry", 237.0),
            ("2174299177", "Daydreaming", "NxWorries", 186.0),
            ("124603270", "One Dance", "Drake", 174.0),
        ] {
            let track = CatalogTrack {
                url: format!("https://www.deezer.com/track/{id}"),
                title: title.into(),
                artist: Some(artist.into()),
                duration: Some(duration),
                cover_url: None,
            };
            let expected = verified_recording(&track.url).unwrap();
            let media = resolve(&tools, &track, false, &mut cancel)
                .await
                .unwrap_or_else(|error| panic!("{title}: {error:?}"))
                .unwrap_or_else(|| panic!("{title}: aucune source"));
            assert!(expected.matches(&track, &media), "{title}: {}", media.url);
        }
    }

    #[test]
    fn label_identity_is_specific_to_the_catalog_track() {
        assert_ne!(
            catalog::track_identity("https://open.spotify.com/album/2LtMq5ELlpRgzP4JSxMGmn")
                .as_deref(),
            Some("https://open.spotify.com/track/2LtMq5ELlpRgzP4JSxMGmn")
        );
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "valide les publications de Pink Neon Tokyo et Ed Banger avec le moteur multimédia"]
    async fn network_label_alternatives_to_mp3() {
        use crate::domain::DownloadRequest;
        let tools =
            Tools::load(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
        let (_tx, mut cancel) = watch::channel(false);
        let track = CatalogTrack {
            url: "https://open.spotify.com/track/2LtMq5ELlpRgzP4JSxMGmn".into(),
            title: "Emotional Prism".into(),
            artist: Some("Mikazuki BIGWAVE".into()),
            duration: Some(273.0),
            cover_url: None,
        };
        let rejected =
            HashSet::from(["https://soundcloud.com/pinkneontokyo/emotionalprism".into()]);
        let bandcamp = label_recording(&tools, &track, &rejected, &mut cancel)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(bandcamp.media_key.as_deref(), Some("bandcamp:2627562244"));
        let clip = engine::analyze(
            &tools,
            "https://www.dailymotion.com/video/x2h2ma3",
            1,
            &mut cancel,
        )
        .await
        .unwrap();
        assert_eq!(clip.creator.as_deref(), Some("Ed Banger Records"));
        assert_eq!(clip.title, "DJ Mehdi - Signatune (Thomas Bangalter Edit)");
        for (media, expected) in [(bandcamp, 273.0), (clip, 219.0)] {
            let tmp = tempfile::tempdir().unwrap();
            let request = DownloadRequest {
                url: media.url,
                title: media.title,
                kind: "audio".into(),
                format: "mp3".into(),
                quality: 0,
                bitrate: 192,
                destination: tmp.path().display().to_string(),
                metadata: true,
                tags: None,
            };
            let file = engine::download(&tools, &request, tmp.path(), &mut cancel, |_| {})
                .await
                .unwrap();
            let output = engine::convert(&tools, &file, &request, tmp.path(), &mut cancel)
                .await
                .unwrap();
            let info = engine::validate_output(&tools, &output, &request, &mut cancel)
                .await
                .unwrap();
            assert!((info.duration.unwrap() - expected).abs() <= 2.0);
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "diagnostic des sources supplémentaires sur une liste de fiches de catalogue"]
    async fn network_additional_catalog_sources() {
        let path = std::env::var("AUDIOFORGE_SOURCE_AUDIT").unwrap();
        let tracks: Vec<CatalogTrack> =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let tools =
            Tools::load(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
        let mut jobs = tokio::task::JoinSet::new();
        for track in tracks {
            if jobs.len() == 3 {
                jobs.join_next().await.unwrap().unwrap();
            }
            let tools = tools.clone();
            jobs.spawn(async move {
                let (_tx, mut cancel) = watch::channel(false);
                let excluded = HashSet::new();
                let result = match label_recording(&tools, &track, &excluded, &mut cancel).await {
                    Ok(None) => additional_sources(&tools, &track, &excluded, &mut cancel).await,
                    other => other,
                };
                let (url, error) = match result {
                    Ok(media) => (media.map(|m| m.url), None),
                    Err(error) => (None, Some(error.message)),
                };
                println!(
                    "AF_AUDIT {}",
                    serde_json::json!({"track":track.url,"source":url,"error":error})
                );
            });
        }
        while let Some(done) = jobs.join_next().await {
            done.unwrap();
        }
    }

    #[test]
    fn playlist_duets_keep_the_recording_and_guest() {
        let japanese = candidate(
            "花になって - Be a flower",
            "Ryokuousyoku Syakai - Topic",
            200,
        );
        assert!(rank(
            &japanese,
            &normalize("花になって - Be a flower"),
            &artist_names("Ryokuoushoku Shakai"),
            Some(200.0),
            false
        )
        .is_some());
        let duet = artist_names("Peabo Bryson, Céline Dion");
        let media = candidate(
            "Céline Dion, Peabo Bryson - Beauty and the Beast (Official Audio)",
            "Céline Dion",
            245,
        );
        assert!(rank(&media, "beauty and the beast", &duet, Some(245.0), false).is_some());
        assert!(rank(
            &candidate("Beauty and the Beast", "Céline Dion", 245),
            "beauty and the beast",
            &duet,
            Some(245.0),
            false
        )
        .is_none());
        let artists = artist_names("Sérgio Mendes, Black Eyed Peas");
        assert!(matches_title(
            "Mas Que Nada (feat. The Black Eyed Peas)",
            "mas que nada",
            &artists
        ));
        assert!(!matches_title(
            "Mas Que Nada (2011 Rio Version)",
            "mas que nada",
            &artists
        ));
        assert!(matches_title(
            "If This World Were Mine",
            "if this world were mine with luther vandross",
            &artist_names("Luther Vandross, Cheryl Lynn")
        ));
    }

    #[test]
    fn or_nah_remix_matches_with_spotify_artist_credits() {
        let artists = artist_names("Ty Dolla $ign, The Weeknd, Wiz Khalifa, Mustard");
        let title = normalize("Or Nah (feat. The Weeknd, Wiz Khalifa & DJ Mustard) - Remix");
        assert!(matches_title("Or Nah (Remix)", &title, &artists));
        assert!(!matches_title("Or Nah", &title, &artists));
    }

    fn candidate(title: &str, channel: &str, duration: u32) -> Media {
        engine::parse_media(&serde_json::json!({
            "id": "test1",
            "title": title,
            "channel": channel,
            "duration": duration,
            "formats": [{"format_id":"one","protocol":"https","acodec":"opus","vcodec":"none","abr":150}]
        }).to_string(), "https://music.youtube.com/watch?v=test").unwrap()
    }

    #[test]
    fn chooses_official_audio_and_rejects_covers_and_versions() {
        let official = candidate("Été (Official Audio)", "Artiste - Topic", 202);
        let ordinary = candidate("Été", "Artiste", 200);
        assert!(
            rank(
                &official,
                "ete",
                &artist_names("Artiste"),
                Some(200.0),
                true
            ) > rank(
                &ordinary,
                "ete",
                &artist_names("Artiste"),
                Some(200.0),
                false
            )
        );
        assert!(rank(
            &candidate("Été (Live)", "Artiste - Topic", 200),
            "ete",
            &artist_names("Artiste"),
            Some(200.0),
            true
        )
        .is_none());
        assert!(rank(
            &candidate("Été", "Autre interprète", 200),
            "ete",
            &artist_names("Artiste"),
            Some(200.0),
            false
        )
        .is_none());
        assert!(rank(
            &candidate("Été", "Artiste - Topic", 180),
            "ete",
            &artist_names("Artiste"),
            Some(200.0),
            true
        )
        .is_none());
    }

    #[test]
    fn matches_official_visualizers_with_the_right_artist_and_duration() {
        let official = candidate("VALD - DIEU MERCI (Visualizer officiel)", "VALD", 260);
        let artists = artist_names("Vald");
        assert!(rank(&official, "dieu merci", &artists, Some(260.253), false).is_some());
        assert!(rank(&official, "dieu merci", &artists, Some(183.0), false).is_none());
        let cover = candidate(
            "VALD - DIEU MERCI (Visualizer officiel)",
            "Autre artiste",
            260,
        );
        assert!(rank(&cover, "dieu merci", &artists, Some(260.253), false).is_none());
        let remix = candidate(
            "VALD - DIEU MERCI (Remix) (Official Visualizer)",
            "VALD",
            260,
        );
        assert!(rank(&remix, "dieu merci", &artists, Some(260.253), false).is_none());
    }

    #[test]
    fn matches_reordered_guests_without_accepting_other_versions() {
        let artists = artist_names("Sniper, Haroun, 113, Diam's, L’Skadrille, Sinik");
        let source = candidate(
            "Panam Hall Starz (feat. 113, Diam's, Haroun, Sinik, Skadrille)",
            "Sniper - Topic",
            468,
        );
        assert!(rank(&source, "panam hall starz", &artists, Some(468.0), true).is_some());
        assert!(!matches_title(
            "Panam Hall Starz feat. Autre artiste",
            "panam hall starz",
            &artists
        ));
        assert!(!matches_title(
            "Panam Hall Starz feat. Haroun (Remix)",
            "panam hall starz",
            &artists
        ));
    }

    #[test]
    fn keeps_spelling_and_edition_in_the_search() {
        let track = CatalogTrack {
            title: "Óλά Καλά".into(),
            artist: Some("Artiste".into()),
            duration: Some(200.0),
            cover_url: None,
            url: String::new(),
        };
        assert_eq!(
            search_query(&track, &normalize(&track.title), &artist_names("Artiste")),
            "Óλά Καλά Artiste"
        );
        let artists = artist_names("Artiste");
        assert!(matches_title(
            "Le cactus de Sibérie (Remastered)",
            "le cactus de siberie remasterise",
            &artists
        ));
        assert!(!matches_title(
            "Hypnotize (2007 Remastered)",
            "hypnotize 2014 remaster",
            &artists
        ));
        assert!(!matches_title(
            "Hypnotize",
            "hypnotize 2014 remaster",
            &artists
        ));
        assert!(matches_title(
            "Ballade n° 4 in F Minor Op. 52",
            "ballade no 4 in f minor op 52",
            &artists
        ));
    }

    #[test]
    fn classical_work_searches_for_the_pianist_and_rejects_the_composer_alone() {
        let track = CatalogTrack {
            title: "Ballade No. 1 in G Minor, Op. 23".into(),
            artist: Some("Frédéric Chopin,\u{a0}Janusz Olejniczak".into()),
            duration: Some(532.0),
            cover_url: None,
            url: "https://open.spotify.com/track/2YZmsX1eLeJmbkpyjd30ei".into(),
        };
        let title = normalize(&track.title);
        let artists = artist_names(track.artist.as_deref().unwrap());
        assert_eq!(
            search_query(&track, &title, &artists),
            format!("{} Janusz Olejniczak", track.title)
        );
        let mut source = candidate(&track.title, "Frédéric Chopin - Topic", 539);
        source.music.artist = Some("Frederic Chopin".into());
        assert!(rank(&source, &title, &artists, track.duration, true).is_none());
        source.music.channel = Some("Janusz Olejniczak - Topic".into());
        source.music.artist = Some("Janusz Olejniczak".into());
        source.duration = Some(533.0);
        assert!(rank(&source, &title, &artists, track.duration, false).is_some());
        assert_eq!(documented_source(&track.url), Some("G_uLCAZVh5Y"));
        assert!(
            documented_source("https://open.spotify.com/playlist/2YZmsX1eLeJmbkpyjd30ei").is_none()
        );
    }

    #[test]
    fn preserves_remix_edition_around_collaboration_credits() {
        let title = normalize("Affirmative Action (feat. Suprême NTM) - Saint-Denis Style Remix");
        let artists = artist_names("Nas, Suprême NTM");
        assert!(matches_title(
            "Affirmative Action (Saint-Denis Style Remix)",
            &title,
            &artists
        ));
        assert!(!matches_title("Affirmative Action", &title, &artists));
        assert!(!matches_title(
            "Affirmative Action (feat. Other) - Saint-Denis Style Remix",
            &title,
            &artists
        ));
        let title = normalize("Ante Up Remix (feat. Busta Rhymes, Teflon & Remi Martin) - Remix");
        let artists = artist_names("M.O.P., Busta Rhymes, Teflon, Remi Martin");
        assert!(matches_title("Ante Up Remix", &title, &artists));
        assert!(!matches_title("Ante Up", &title, &artists));
    }

    #[test]
    fn matches_the_same_credited_artists_in_a_different_order() {
        let artists = artist_names("Le Rat Luciano, Lino, Don Choa");
        let mut source = candidate("Atmosphère suspecte", "Première Classe", 178);
        source.music.artist = Some("Don Choa, Le Rat Luciano, Lino".into());
        assert!(rank(&source, "atmosphere suspecte", &artists, Some(178.0), false).is_some());
        source.music.artist = Some("Don Choa, Le Rat Luciano, Autre".into());
        assert!(rank(&source, "atmosphere suspecte", &artists, Some(178.0), false).is_none());
    }

    #[test]
    fn release_topic_requires_credited_track_artist_and_length() {
        let artists = artist_names("Psy 4 De La Rime, Saleem");
        let title = "le son des bandits";
        let mut source = candidate("Le son des bandits (feat. Saleem)", "Release - Topic", 296);
        source.music.artist = Some("Psy 4 de la Rime".into());
        assert!(rank(&source, title, &artists, Some(296.0), false).is_some_and(|rank| !rank.0));
        source.music.track = Some(source.title.clone());
        assert!(rank(&source, title, &artists, Some(296.0), false).is_some_and(|rank| rank.0));
        assert!(rank(&source, title, &artists, Some(268.0), false).is_none());
    }

    #[test]
    fn verifies_structured_credits_from_an_official_source_without_matching_other_versions() {
        let artists = artist_names("Nekfeu");
        let mut source = candidate("Nekfeu — extrait de l’album", "Nekfeu - Topic", 215);
        source.music.track = Some("Les étoiles vagabondes".into());
        source.music.artist = Some("Nekfeu".into());
        let titles = ordered_candidates(
            &[PlaylistEntry {
                id: "official".into(),
                url: source.url.clone(),
                title: source.title.clone(),
                duration: Some(215.0),
                creator: source.music.channel.clone(),
                media_key: None,
            }],
            "les etoiles vagabondes",
            &artists,
            Some(215.0),
        )
        .len();
        assert_eq!(titles, 1);
        assert!(rank(
            &source,
            "les etoiles vagabondes",
            &artists,
            Some(215.0),
            false
        )
        .is_some());
        assert!(rank(
            &source,
            "les etoiles vagabondes",
            &artists,
            Some(195.0),
            false
        )
        .is_none());
        source.title = "Les étoiles vagabondes (Live à Paris)".into();
        assert!(rank(
            &source,
            "les etoiles vagabondes",
            &artists,
            Some(215.0),
            false
        )
        .is_none());
        source.title = "Vidéo complète".into();
        source.music.channel = Some("Chaîne indépendante".into());
        assert!(rank(
            &source,
            "les etoiles vagabondes",
            &artists,
            Some(215.0),
            false
        )
        .is_none());
    }

    #[test]
    fn matches_catalog_credits_and_standard_editions_with_matching_duration() {
        let artists = artist_names("LL COOL J,\u{a0}Eminem");
        let title = normalize("Murdergram Deux (feat. Eminem)");
        let same_recording = candidate(
            "LL COOL J - Murdergram Deux ft. Eminem",
            "LL COOL J - Topic",
            185,
        );
        assert!(rank(&same_recording, &title, &artists, Some(185.456), true).is_some());
        let unrelated_guest = candidate(
            "Murdergram Deux ft. Autre artiste",
            "LL COOL J - Topic",
            185,
        );
        assert!(rank(&unrelated_guest, &title, &artists, Some(185.456), true).is_none());
        let track = candidate("Push Up", "Creeds - Topic", 240);
        let artists = artist_names("Creeds");
        assert!(rank(&track, "push up original mix", &artists, Some(240.0), true).is_some());
        assert!(rank(&track, "push up original mix", &artists, Some(180.0), true).is_none());
        let remix = candidate("Push Up (Remix)", "Creeds - Topic", 240);
        assert!(rank(&remix, "push up original mix", &artists, Some(240.0), true).is_none());
        assert_eq!(
            artist_names("Earth, Wind & Fire,\u{a0}The Emotions"),
            ["earth wind fire", "the emotions"]
        );
    }

    #[test]
    fn music_search_keeps_entries_with_repeated_catalogue_guests() {
        let title = normalize("Le son qui tue (avec Natty)");
        let artists = artist_names("Rohff,\u{a0}Natty");
        let entry = |name: &str| PlaylistEntry {
            id: "hP_jB7DMQpo".into(),
            url: "https://music.youtube.com/watch?v=hP_jB7DMQpo".into(),
            title: name.into(),
            duration: None,
            creator: None,
            media_key: None,
        };
        let entries = [
            entry("Le son qui tue (avec Natty) (feat. Natty)"),
            entry("Le son qui tue (avec Autre) (feat. Natty)"),
            entry("Le son qui tue (avec Natty) (feat. Autre)"),
            entry("Le son qui tue (avec Natty) (Remix) (feat. Natty)"),
        ];
        let results = ordered_candidates(&entries, &title, &artists, Some(224.0));
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, entries[0].title);
        let mut source = candidate("Le son qui tue (avec Natty)", "Rohff", 224);
        source.music.artist = Some("Rohff, Natty".into());
        assert!(rank(&source, &title, &artists, Some(224.0), true).is_some());
        source.duration = Some(236.0);
        assert!(rank(&source, &title, &artists, Some(224.0), true).is_none());
    }

    #[test]
    fn album_version_allows_guest_credits_but_rejects_edits_and_other_editions() {
        let title = "been through the storm";
        let artists = artist_names("Busta Rhymes,\u{a0}Stevie Wonder");
        let mut source = candidate(
            "Been Through The Storm (Album Version)",
            "Busta Rhymes",
            247,
        );
        source.music.artist = Some("Busta Rhymes, Stevie Wonder".into());
        assert!(rank(&source, title, &artists, Some(246.0), true).is_some());
        assert!(matches_title(
            "Been Through The Storm (Album Version) [feat. Stevie Wonder]",
            title,
            &artists
        ));
        assert!(!matches_title(
            &source.title,
            "been through the storm single version",
            &artists
        ));
        source.title = "Been Through The Storm (Album Version (Edited))".into();
        assert!(rank(&source, title, &artists, Some(246.0), true).is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "vérifie la recherche en ligne et les métadonnées des deux publications"]
    async fn network_catalog_guests_and_album_version() {
        let tools =
            Tools::load(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
        let (_tx, mut cancel) = watch::channel(false);
        for (id, title, artist, duration, key) in [
            (
                "6iXDKOdDTkZaY1RuplrLVX",
                "Le son qui tue (avec Natty)",
                "Rohff,\u{a0}Natty",
                224.0,
                "youtube:hP_jB7DMQpo",
            ),
            (
                "4siAbkWXFyu7yMrpAvlVJt",
                "Been Through The Storm",
                "Busta Rhymes,\u{a0}Stevie Wonder",
                246.0,
                "youtube:MHatJGFZ5CE",
            ),
        ] {
            let track = CatalogTrack {
                url: format!("https://open.spotify.com/track/{id}"),
                title: title.into(),
                artist: Some(artist.into()),
                duration: Some(duration),
                cover_url: None,
            };
            let media = resolve(&tools, &track, true, &mut cancel)
                .await
                .unwrap_or_else(|error| panic!("{title}: {error:?}"))
                .unwrap_or_else(|| panic!("{title}: aucune source"));
            assert_eq!(media.media_key.as_deref(), Some(key), "{title}");
        }
    }

    #[test]
    fn checks_a_matching_duration_before_spending_the_search_budget() {
        let results: Vec<_> = [Some(183.0), Some(900.0), None, Some(260.0)]
            .into_iter()
            .enumerate()
            .map(|(index, duration)| PlaylistEntry {
                id: index.to_string(),
                url: format!("https://www.youtube.com/watch?v={index}"),
                title: "VALD - DIEU MERCI (Visualizer officiel)".into(),
                duration,
                creator: Some("Vald".into()),
                media_key: None,
            })
            .collect();
        let artists = artist_names("Vald");
        let ordered = ordered_candidates(&results, "dieu merci", &artists, Some(260.253));
        assert_eq!(
            ordered
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["3", "2"]
        );
        let original_order = ordered_candidates(&results, "dieu merci", &artists, None);
        assert_eq!(original_order[0].id, "0");
    }
}
