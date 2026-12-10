import { defaultApiOrigin, DESKTOP_SERVER, resolveApiOrigin } from './api-origin';

describe('resolveApiOrigin', () => {
  const page = { protocol: 'https:', hostname: 'mini.tailnet.ts.net' };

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
});
