async function request(url, options) {
  const res = await fetch(url, options);
  if (res.status === 204) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body;
}

export const searchSource = (source, q, signal) =>
  request(`/api/search/${source}?q=${encodeURIComponent(q)}`, { signal });

export const getMedia = (type, id) => request(`/api/media/${type}/${encodeURIComponent(id)}`);

export const getLibrary = () => request('/api/library');

export const saveEntry = (type, id, entry) =>
  request(`/api/library/${type}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });

export const removeEntry = (type, id) =>
  request(`/api/library/${type}/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const getSteamStatus = () => request('/api/steam/status');
export const syncSteam = () => request('/api/steam/sync', { method: 'POST' });
export const undoSteamSync = () => request('/api/steam/undo', { method: 'POST' });
export const disconnectSteam = () => request('/api/steam', { method: 'DELETE' });
