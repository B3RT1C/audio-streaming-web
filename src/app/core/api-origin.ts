/** Page location fields used to build the default API origin. */
export interface LocationLike {
  protocol: string;
  hostname: string;
}

/**
 * Optional runtime override loaded from `/config.json`.
 * Leave `apiUrl` empty to use the page host on `apiPort` (8080 when unset).
 */
export interface RuntimeConfigFile {
  apiUrl?: string | null;
  apiPort?: number | string | null;
}

export const DEFAULT_API_PORT = 8080;

/** Mini PC over Tailscale, used by the app until a saved server is chosen. */
export const DESKTOP_SERVER = 'http://100.91.0.24:8088/musica';
/** Mini PC on the home Wi-Fi. */
export const HOME_SERVER = 'http://192.168.1.79:8088/musica';
export const DESKTOP_API_KEY = 'audio-streaming.desktop-api';
export const SERVER_BOOK_KEY = 'audio-streaming.servers';

export interface SavedServer {
  id: string;
  name: string;
  url: string;
}

export interface ServerBook {
  /** False until the list is written. Until then the browser keeps the page address. */
  persisted: boolean;
  /** Null means the browser uses the page it was opened from. */
  selectedId: string | null;
  servers: SavedServer[];
}

export function inDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const BUILTIN_SERVERS: readonly SavedServer[] = [
  { id: 'home', name: 'Casa', url: HOME_SERVER },
  { id: 'tailscale', name: 'Tailscale', url: DESKTOP_SERVER },
];

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Turns an IP, host:port or full address into the server the app can call. */
export function normalizeServerAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(text) ? text : `http://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  const hostOk = /^[a-z0-9.-]+$/i.test(url.hostname) || /^[a-f0-9:]+$/i.test(url.hostname);
  if (!hostOk || url.username || url.password || url.hostname.includes('%')) {
    return null;
  }
  if (!url.port) {
    url.port = '8088';
  }
  const path = url.pathname.replace(/\/+$/, '');
  const suffix = path && path !== '/' ? path : '/musica';
  return `${url.protocol}//${url.host}${suffix}`;
}

function readLegacyUrl(storage: Storage | null): string | null {
  try {
    return normalizeServerAddress(storage?.getItem(DESKTOP_API_KEY) ?? '');
  } catch {
    return null;
  }
}

function parseBook(raw: string): ServerBook | null {
  try {
    const parsed = JSON.parse(raw) as { selectedId?: unknown; servers?: unknown };
    if (!Array.isArray(parsed.servers)) {
      return null;
    }
    const servers: SavedServer[] = [];
    for (const item of parsed.servers) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const row = item as { id?: unknown; name?: unknown; url?: unknown };
      const url = typeof row.url === 'string' ? normalizeServerAddress(row.url) : null;
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      const name = typeof row.name === 'string' ? row.name.trim() : '';
      if (!url || !id || !name || servers.some((server) => server.id === id || server.url === url)) {
        continue;
      }
      servers.push({ id, name: name.slice(0, 40), url });
    }
    if (servers.length === 0) {
      return null;
    }
    const selectedId = typeof parsed.selectedId === 'string' ? parsed.selectedId : null;
    return {
      persisted: true,
      selectedId: servers.some((server) => server.id === selectedId) ? selectedId : null,
      servers,
    };
  } catch {
    return null;
  }
}

/** Saved list, or Casa and Tailscale when nothing has been stored yet. */
export function loadServerBook(inApp: boolean, storage: Storage | null = safeStorage()): ServerBook {
  try {
    const raw = storage?.getItem(SERVER_BOOK_KEY);
    const stored = raw ? parseBook(raw) : null;
    if (stored) {
      return stored;
    }
  } catch {
    // Fall through to the built-in list.
  }
  const servers = BUILTIN_SERVERS.map((server) => ({ ...server }));
  const legacy = inApp ? readLegacyUrl(storage) : null;
  let selectedId: string | null = inApp ? 'tailscale' : null;
  if (legacy) {
    const found = servers.find((server) => server.url === legacy);
    if (found) {
      selectedId = found.id;
    } else {
      servers.unshift({ id: 'saved', name: 'Guardado', url: legacy });
      selectedId = 'saved';
    }
  }
  return { persisted: false, selectedId, servers };
}

export function saveServerBook(book: ServerBook, storage: Storage | null = safeStorage()): void {
  if (!storage) {
    return;
  }
  const selected = book.servers.find((server) => server.id === book.selectedId) ?? null;
  try {
    storage.setItem(
      SERVER_BOOK_KEY,
      JSON.stringify({
        selectedId: selected?.id ?? null,
        servers: book.servers,
      }),
    );
    if (selected) {
      storage.setItem(DESKTOP_API_KEY, selected.url);
    } else {
      storage.removeItem(DESKTOP_API_KEY);
    }
  } catch {
    // The choice applies for this page load only.
  }
}

/** The server the user picked, or null when the browser should keep the page address. */
export function readActiveServerUrl(storage: Storage | null = safeStorage()): string | null {
  try {
    const raw = storage?.getItem(SERVER_BOOK_KEY);
    const stored = raw ? parseBook(raw) : null;
    return stored?.servers.find((server) => server.id === stored.selectedId)?.url ?? null;
  } catch {
    return null;
  }
}

export function selectServer(book: ServerBook, id: string): ServerBook | null {
  if (!book.servers.some((server) => server.id === id)) {
    return null;
  }
  return { ...book, persisted: true, selectedId: id };
}

export function usePageServer(book: ServerBook): ServerBook {
  return { ...book, persisted: true, selectedId: null };
}

export function removeServer(book: ServerBook, id: string, inApp: boolean): ServerBook | null {
  if (book.servers.length <= 1) {
    return null;
  }
  const servers = book.servers.filter((server) => server.id !== id);
  let selectedId = book.selectedId === id ? null : book.selectedId;
  if (book.selectedId === id && inApp) {
    selectedId = servers[0]?.id ?? null;
  }
  return { persisted: true, selectedId, servers };
}

export function addServer(
  book: ServerBook,
  name: string,
  address: string,
  now: number = Date.now(),
): { book: ServerBook; error: string | null } {
  const url = normalizeServerAddress(address);
  if (!url) {
    return { book, error: 'Esa dirección no vale. Prueba con la IP, por ejemplo 192.168.1.79.' };
  }
  const existing = book.servers.find((server) => server.url === url);
  if (existing) {
    return { book: { ...book, persisted: true, selectedId: existing.id }, error: null };
  }
  let label = name.trim().slice(0, 40);
  if (!label) {
    try {
      label = new URL(url).hostname;
    } catch {
      label = 'Servidor';
    }
  }
  const server = { id: `s${now.toString(36)}`, name: label, url };
  return {
    book: { persisted: true, selectedId: server.id, servers: [...book.servers, server] },
    error: null,
  };
}

function desktopServer(): string {
  return readActiveServerUrl() ?? readLegacyUrl(safeStorage()) ?? DESKTOP_SERVER;
}

export function defaultApiOrigin(locationLike: LocationLike, port: number = DEFAULT_API_PORT): string {
  const protocol = locationLike.protocol || 'http:';
  const hostname = locationLike.hostname || 'localhost';
  return `${protocol}//${hostname}:${port}`;
}

/** A valid TCP port from config, or the default. */
export function configuredPort(value: number | string | null | undefined): number {
  const port = typeof value === 'string' ? Number(value.trim()) : value;
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536
    ? port
    : DEFAULT_API_PORT;
}

/** Resolves the API origin. A saved server wins, then a non-empty `apiUrl`; a trailing slash is stripped. */
export function resolveApiOrigin(
  file: RuntimeConfigFile | null | undefined,
  locationLike: LocationLike,
): string {
  const chosen = readActiveServerUrl();
  if (chosen) {
    return chosen;
  }
  const override = file?.apiUrl?.trim();
  if (override) {
    return override.replace(/\/+$/, '');
  }
  if (inDesktopApp()) {
    return desktopServer();
  }
  return defaultApiOrigin(locationLike, configuredPort(file?.apiPort));
}

export function currentLocation(): LocationLike {
  if (typeof location === 'undefined' || !location.hostname) {
    return { protocol: 'http:', hostname: 'localhost' };
  }
  return { protocol: location.protocol || 'http:', hostname: location.hostname };
}
