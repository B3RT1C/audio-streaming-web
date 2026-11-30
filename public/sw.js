/*
 * Service worker for the music app.
 * - Audio saved with «Descargar sin conexión» (Cache Storage OFFLINE_CACHE) is served from the
 *   device, including Range requests so seeking works.
 * - The app shell and the library/playlist lists are network-first, with the last good copy kept
 *   so the app still opens without a connection.
 * Browsers only run this on HTTPS or localhost.
 */
const OFFLINE_CACHE = 'audio-offline-v1';
const SHELL_CACHE = 'audio-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (/\/audios\/\d+$/.test(url.pathname)) {
    event.respondWith(fromOfflineAudio(request));
    return;
  }
  if (isShellRequest(request, url)) {
    event.respondWith(networkFirst(request));
  }
});

function isShellRequest(request, url) {
  if (request.mode === 'navigate') {
    return true;
  }
  if (/\.(js|css|json|webmanifest|ico|png|svg|woff2?)$/.test(url.pathname)) {
    return true;
  }
  // Library and playlist lists, so the app has something to show offline.
  return /\/(audios|playlists)(\/\d+)?$/.test(url.pathname) && !/\/audios\/\d+$/.test(url.pathname);
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request.mode === 'navigate' ? './' : request, response.clone()).catch(() => undefined);
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request.mode === 'navigate' ? './' : request);
    if (cached) {
      return cached;
    }
    throw error;
  }
}

async function fromOfflineAudio(request) {
  const cache = await caches.open(OFFLINE_CACHE);
  const cached = await cache.match(request.url);
  if (!cached) {
    return fetch(request);
  }
  const range = request.headers.get('range');
  if (!range) {
    return cached;
  }
  const blob = await cached.blob();
  const match = /bytes=(\d*)-(\d*)/.exec(range);
  const size = blob.size;
  let start = match && match[1] ? Number(match[1]) : 0;
  let end = match && match[2] ? Number(match[2]) : size - 1;
  if (match && !match[1] && match[2]) {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  }
  end = Math.min(end, size - 1);
  if (start > end || start >= size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': cached.headers.get('Content-Type') || blob.type || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
