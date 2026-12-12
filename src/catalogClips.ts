// Official clips whose durations were checked against the Spotify recordings.
const clips = new Map<string, readonly [string, number]>([
  ["https://open.spotify.com/track/2diEeH1DjfrYGRlXENLkdY", ["hhuvQGoGNWw", 151]],
  ["https://open.spotify.com/track/2iVvukpWd7OX1n1LwUF5Rs", ["yBv8gz7QZLY", 252]],
  ["https://open.spotify.com/track/5OKD9w28JZVx73hSgseMkW", ["Ek1uwR3CXgE", 222]],
  ["https://open.spotify.com/track/3Ah9K0YN40oprf2ktMbszS", ["yPF1tuI510U", 164]],
]);

export function catalogClip(trackUrl: string) {
  if (trackUrl === "https://open.spotify.com/track/0lbVB3ktcJkLZwX3GkiNi9") {
    return { url: "https://www.dailymotion.com/video/x2h2ma3", duration: 219, publisher: "Ed Banger Records", title: "DJ Mehdi - Signatune (Thomas Bangalter Edit)" };
  }
  const clip = clips.get(trackUrl);
  if (!clip) return undefined;
  const [id, duration] = clip;
  return { url: `https://www.youtube.com/watch?v=${id}`, duration };
}
