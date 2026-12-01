// Talks to the public APIs and normalises everything into one shape.
//   Movies / TV : TMDB (search, details) + OMDb (IMDb, Rotten Tomatoes, Metacritic scores)
//   Books       : Open Library
//   Games       : Steam store

const TMDB = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';
const UA = { 'User-Agent': 'personal-media-library/1.0' };

export async function getJson(url, timeout = 9000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: UA });
  // Only the host goes in the message, so API keys in the URL never leak.
  if (!res.ok) {
    throw Object.assign(new Error(`${new URL(url).hostname} responded ${res.status}`), { upstreamStatus: res.status });
  }
  return res.json();
}

const notFound = (message) => Object.assign(new Error(message), { status: 404 });

const tmdbKey = () => {
  if (!process.env.TMDB_API_KEY) throw new Error('TMDB_API_KEY is missing from .env');
  return process.env.TMDB_API_KEY;
};
const yearOf = (s) => (s ? String(s).match(/\d{4}/)?.[0] ?? null : null);
const stripHtml = (s) => (s ? String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '');
const compact = (arr) => arr.filter((x) => x && x.value !== undefined && x.value !== null && x.value !== '');

// ---------------------------------------------------------------- search

async function searchScreen(q) {
  const data = await getJson(
    `${TMDB}/search/multi?api_key=${tmdbKey()}&include_adult=false&query=${encodeURIComponent(q)}`
  );
  return data.results
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .slice(0, 8)
    .map((r) => ({
      type: r.media_type,
      id: String(r.id),
      title: r.title || r.name,
      year: yearOf(r.release_date || r.first_air_date),
      thumb: r.poster_path ? `${TMDB_IMG}/w92${r.poster_path}` : null,
    }));
}

async function searchBooks(q) {
  const data = await getJson(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=6` +
      '&fields=key,title,author_name,first_publish_year,cover_i'
  ).catch((err) => {
    // Open Library answers 422 for queries it can't parse (e.g. only emoji): that's "no results", not an outage.
    if (err.upstreamStatus === 422) return { docs: [] };
    throw err;
  });
  return data.docs.map((d) => ({
    type: 'book',
    id: d.key.replace('/works/', ''),
    title: d.title,
    year: d.first_publish_year ? String(d.first_publish_year) : null,
    subtitle: d.author_name?.slice(0, 2).join(', ') || null,
    thumb: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-S.jpg` : null,
  }));
}

async function searchGames(q) {
  const data = await getJson(
    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=US`
  );
  return (data.items || []).slice(0, 6).map((g) => ({
    type: 'game',
    id: String(g.id),
    title: g.name,
    year: null,
    thumb: g.tiny_image || null,
  }));
}

export const SEARCHERS = { screen: searchScreen, book: searchBooks, game: searchGames };

// ---------------------------------------------------------------- details

async function omdbRatings(imdbId) {
  if (!imdbId || !process.env.OMDB_API_KEY) return [];
  try {
    const o = await getJson(`https://www.omdbapi.com/?apikey=${process.env.OMDB_API_KEY}&i=${imdbId}`);
    if (o.Response === 'False') return [];
    const find = (src) => o.Ratings?.find((r) => r.Source === src)?.Value;
    const votes = o.imdbVotes && o.imdbVotes !== 'N/A' ? `${o.imdbVotes} votes` : null;
    return compact([
      o.imdbRating && o.imdbRating !== 'N/A' && { source: 'IMDb', value: `${o.imdbRating}/10`, note: votes },
      find('Rotten Tomatoes') && { source: 'Rotten Tomatoes', value: find('Rotten Tomatoes') },
      find('Metacritic') && { source: 'Metacritic', value: find('Metacritic') },
    ]);
  } catch {
    return []; // ratings are a bonus; never fail the page over them
  }
}

async function screenDetails(type, id) {
  // Digits only: anything else would be spliced into the TMDB path (e.g. "../configuration").
  if (!/^\d+$/.test(id)) throw notFound(`Unknown ${type === 'movie' ? 'movie' : 'TV'} id`);
  const d = await getJson(`${TMDB}/${type}/${id}?api_key=${tmdbKey()}&append_to_response=credits,external_ids`);
  const imdbId = d.imdb_id || d.external_ids?.imdb_id;
  const ratings = await omdbRatings(imdbId);
  if (d.vote_count > 0) {
    ratings.push({ source: 'TMDB', value: `${d.vote_average.toFixed(1)}/10`, note: `${d.vote_count.toLocaleString('en-US')} votes` });
  }
  const isMovie = type === 'movie';
  const creator = isMovie
    ? d.credits?.crew?.filter((c) => c.job === 'Director').map((c) => c.name).join(', ')
    : d.created_by?.map((c) => c.name).join(', ');
  const cast = d.credits?.cast?.slice(0, 6).map((c) => c.name).join(', ');
  const runtime = isMovie && d.runtime ? `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}m` : null;

  return {
    type,
    id: String(id),
    title: d.title || d.name,
    year: yearOf(d.release_date || d.first_air_date),
    poster: d.poster_path ? `${TMDB_IMG}/w500${d.poster_path}` : null,
    creator: creator || null,
    creatorLabel: isMovie ? 'Directed by' : 'Created by',
    genres: d.genres?.map((g) => g.name) || [],
    overview: d.overview || '',
    facts: compact([
      { label: 'Released', value: d.release_date || d.first_air_date },
      { label: 'Runtime', value: runtime },
      !isMovie && { label: 'Seasons', value: d.number_of_seasons },
      !isMovie && { label: 'Episodes', value: d.number_of_episodes },
      !isMovie && { label: 'Status', value: d.status },
      { label: 'Cast', value: cast },
    ]),
    ratings,
    links: compact([
      imdbId && { label: 'IMDb', value: `https://www.imdb.com/title/${imdbId}/` },
      { label: 'TMDB', value: `https://www.themoviedb.org/${type}/${id}` },
    ]),
  };
}

async function bookDetails(id) {
  if (!/^OL\d+W$/.test(id)) throw notFound('Unknown book id');
  const [work, search] = await Promise.all([
    getJson(`https://openlibrary.org/works/${id}.json`),
    getJson(
      `https://openlibrary.org/search.json?q=key:/works/${id}&limit=1` +
        '&fields=author_name,first_publish_year,cover_i,ratings_average,ratings_count,number_of_pages_median,subject'
    ).catch(() => ({ docs: [] })),
  ]);
  if (!work.title) throw notFound('Open Library has no details for this book');
  const doc = search.docs?.[0] || {};
  const coverId = doc.cover_i || work.covers?.find((c) => c > 0);
  const description = typeof work.description === 'string' ? work.description : work.description?.value;
  const subjects = (doc.subject || work.subjects || []).filter((s) => s.length < 30).slice(0, 6);

  return {
    type: 'book',
    id,
    title: work.title,
    year: doc.first_publish_year ? String(doc.first_publish_year) : yearOf(work.first_publish_date),
    poster: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : null,
    creator: doc.author_name?.join(', ') || null,
    creatorLabel: 'By',
    genres: subjects,
    overview: (description || '').split(/\n-{3,}|\(\[source\]|\[source\]/)[0].trim(),
    facts: compact([
      { label: 'First published', value: doc.first_publish_year },
      { label: 'Pages', value: doc.number_of_pages_median },
    ]),
    ratings: compact([
      doc.ratings_count > 0 && {
        source: 'Open Library',
        value: `${doc.ratings_average.toFixed(1)}/5`,
        note: `${doc.ratings_count.toLocaleString('en-US')} ratings`,
      },
    ]),
    links: [{ label: 'Open Library', value: `https://openlibrary.org/works/${id}` }],
  };
}

async function gameDetails(id) {
  if (!/^\d+$/.test(id)) throw notFound('Unknown game id');
  const details = await getJson(`https://store.steampowered.com/api/appdetails?appids=${id}&l=english&cc=us`);
  const d = details?.[id]?.data;
  if (!d) throw notFound('Steam has no details for this game');
  return {
    type: 'game',
    id,
    title: d.name,
    year: yearOf(d.release_date?.date),
    poster: `https://cdn.akamai.steamstatic.com/steam/apps/${id}/library_600x900.jpg`,
    posterFallback: d.header_image || null,
    creator: d.developers?.join(', ') || null,
    creatorLabel: 'Developed by',
    genres: d.genres?.map((g) => g.description) || [],
    overview: stripHtml(d.short_description),
    facts: compact([
      { label: 'Released', value: d.release_date?.coming_soon ? `${d.release_date.date} (coming soon)` : d.release_date?.date },
      { label: 'Publisher', value: d.publishers?.join(', ') },
      {
        label: 'Platforms',
        value: Object.entries(d.platforms || {}).filter(([, v]) => v).map(([k]) => ({ windows: 'Windows', mac: 'macOS', linux: 'Linux' }[k] || k)).join(', '),
      },
    ]),
    ratings: compact([
      d.metacritic?.score && { source: 'Metacritic', value: `${d.metacritic.score}/100` },
      d.recommendations?.total && {
        source: 'Steam',
        value: d.recommendations.total.toLocaleString('en-US'),
        note: 'player recommendations',
      },
    ]),
    links: [{ label: 'Steam', value: `https://store.steampowered.com/app/${id}/` }],
  };
}

// Small in-memory cache so revisiting a page doesn't hit the APIs again.
const cache = new Map();
const TTL = 6 * 60 * 60 * 1000;

export async function getDetails(type, id) {
  const key = `${type}:${id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const data =
    type === 'book' ? await bookDetails(id) : type === 'game' ? await gameDetails(id) : await screenDetails(type, id);
  cache.set(key, { at: Date.now(), data });
  return data;
}
