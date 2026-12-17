import {
  addServer,
  defaultApiOrigin,
  DESKTOP_API_KEY,
  DESKTOP_SERVER,
  HOME_SERVER,
  loadServerBook,
  normalizeServerAddress,
  removeServer,
  resolveApiOrigin,
  saveServerBook,
  selectServer,
  SERVER_BOOK_KEY,
  usePageServer,
} from './api-origin';

describe('resolveApiOrigin', () => {
  const page = { protocol: 'https:', hostname: 'mini.tailnet.ts.net' };

  beforeEach(() => {
    localStorage.removeItem(SERVER_BOOK_KEY);
    localStorage.removeItem(DESKTOP_API_KEY);
  });

  it('uses the page protocol and hostname on port 8080', () => {
    expect(defaultApiOrigin(page)).toBe('https://mini.tailnet.ts.net:8080');
    expect(resolveApiOrigin(null, page)).toBe('https://mini.tailnet.ts.net:8080');
    expect(resolveApiOrigin({ apiUrl: '   ' }, page)).toBe('https://mini.tailnet.ts.net:8080');
  });

  it('uses apiPort from config.json when apiUrl is empty', () => {
    expect(resolveApiOrigin({ apiPort: 8090 }, page)).toBe('https://mini.tailnet.ts.net:8090');
    expect(resolveApiOrigin({ apiUrl: '', apiPort: '8090' }, page)).toBe(
      'https://mini.tailnet.ts.net:8090',
    );
    expect(resolveApiOrigin({ apiPort: 'nope' }, page)).toBe('https://mini.tailnet.ts.net:8080');
    expect(resolveApiOrigin({ apiPort: 70000 }, page)).toBe('https://mini.tailnet.ts.net:8080');
  });

  it('points the desktop window at the home server', () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    try {
      expect(resolveApiOrigin(null, page)).toBe(DESKTOP_SERVER);
      expect(resolveApiOrigin({ apiUrl: 'http://music.local:9090/' }, page)).toBe('http://music.local:9090');
    } finally {
      Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    }
  });

  it('lets config.json replace the origin and drops a trailing slash', () => {
    expect(resolveApiOrigin({ apiUrl: 'http://music.local:9090/' }, page)).toBe(
      'http://music.local:9090',
    );
  });

  it('uses a saved server ahead of config.json', () => {
    const book = selectServer(loadServerBook(false), 'home');
    expect(book).not.toBeNull();
    saveServerBook(book!);
    expect(resolveApiOrigin({ apiUrl: '/musica' }, page)).toBe(HOME_SERVER);
  });
});

describe('server book', () => {
  beforeEach(() => {
    localStorage.removeItem(SERVER_BOOK_KEY);
    localStorage.removeItem(DESKTOP_API_KEY);
  });

  it('fills in the port and the /musica path for a bare IP', () => {
    expect(normalizeServerAddress('192.168.1.79')).toBe(HOME_SERVER);
    expect(normalizeServerAddress('100.91.0.24:8088')).toBe(DESKTOP_SERVER);
    expect(normalizeServerAddress('http://100.91.0.24:8088/musica/')).toBe(DESKTOP_SERVER);
    expect(normalizeServerAddress('nope no spaces')).toBeNull();
    expect(normalizeServerAddress('no vale')).toBeNull();
  });

  it('starts with Casa and Tailscale, and Tailscale is the app default', () => {
    const browser = loadServerBook(false);
    expect(browser.persisted).toBe(false);
    expect(browser.selectedId).toBeNull();
    expect(browser.servers.map((server) => server.name)).toEqual(['Casa', 'Tailscale']);
    expect(loadServerBook(true).selectedId).toBe('tailscale');
  });

  it('keeps a previously saved address and selects it', () => {
    localStorage.setItem(DESKTOP_API_KEY, 'http://10.0.0.8:9090/musica');
    const book = loadServerBook(true);
    expect(book.selectedId).toBe('saved');
    expect(book.servers[0]).toMatchObject({ name: 'Guardado', url: 'http://10.0.0.8:9090/musica' });
  });

  it('adds a named server, selects it, and will not drop the last one', () => {
    const start = loadServerBook(true);
    const added = addServer(start, 'Estudio', '10.1.1.5', 1);
    expect(added.error).toBeNull();
    expect(added.book.servers.at(-1)).toMatchObject({ name: 'Estudio', url: 'http://10.1.1.5:8088/musica' });
    expect(added.book.selectedId).toBe(added.book.servers.at(-1)?.id);
    saveServerBook(added.book);
    expect(loadServerBook(false).selectedId).toBe(added.book.selectedId);

    const one = { persisted: true, selectedId: 'only', servers: [{ id: 'only', name: 'Solo', url: HOME_SERVER }] };
    expect(removeServer(one, 'only', true)).toBeNull();
    const removed = removeServer(added.book, 'home', true);
    expect(removed?.servers.some((server) => server.id === 'home')).toBe(false);
  });

  it('returns the browser to the page address', () => {
    const picked = selectServer(loadServerBook(false), 'tailscale');
    saveServerBook(usePageServer(picked!));
    expect(loadServerBook(false).selectedId).toBeNull();
    expect(resolveApiOrigin({ apiUrl: '/musica' }, { protocol: 'http:', hostname: '192.168.1.79' })).toBe('/musica');
  });
});
