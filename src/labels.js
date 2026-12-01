export const TYPES = [
  { key: 'movie', label: 'Movies', singular: 'Movie' },
  { key: 'tv', label: 'TV', singular: 'TV' },
  { key: 'book', label: 'Books', singular: 'Book' },
  { key: 'game', label: 'Games', singular: 'Game' },
];

export const STATUSES = ['planned', 'ongoing', 'finished', 'dropped'];

const VERB = { movie: 'watch', tv: 'watch', book: 'read', game: 'play' };
const ONGOING = { movie: 'Watching', tv: 'Watching', book: 'Reading', game: 'Playing' };

export function statusLabel(status, type) {
  if (status === 'planned') return `Plan to ${VERB[type]}`;
  if (status === 'ongoing') return ONGOING[type];
  if (status === 'finished') return 'Finished';
  return 'Dropped';
}

export const typeLabel = (type) => TYPES.find((t) => t.key === type)?.singular || type;
