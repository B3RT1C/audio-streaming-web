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

/** Home server used by the desktop window when config.json leaves apiUrl empty. */
export const DESKTOP_SERVER = 'http://192.168.1.79:8088/musica';
export const DESKTOP_API_KEY = 'audio-streaming.desktop-api';

export function inDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function desktopServer(): string {
  try {
    const saved = localStorage.getItem(DESKTOP_API_KEY)?.trim();
    if (saved) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // Storage blocked: the built-in home server still applies.
  }
  return DESKTOP_SERVER;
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

/** Resolves the API origin. A non-empty `apiUrl` wins; a trailing slash is stripped. */
export function resolveApiOrigin(
  file: RuntimeConfigFile | null | undefined,
  locationLike: LocationLike,
): string {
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
