function normalize(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е');
}

export function playlistMatches(tracks, query) {
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  return tracks.flatMap((track, index) => {
    const label = normalize(track.title) + ' ' + normalize(track.artist);
    return words.every(word => label.includes(word)) ? [{ track, index }] : [];
  });
}
