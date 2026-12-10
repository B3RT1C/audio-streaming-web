import { expect, Page, test } from '@playwright/test';

/** The page talks to port 8080. Answer that API here so the smoke does not depend on a running server. */
async function stubApi(page: Page): Promise<void> {
  await page.route('http://127.0.0.1:8080/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith('/discover/setup')
      ? {
          spotify: false,
          youtube: false,
          soundcloud: false,
          spotifyLogin: false,
          youtubeLogin: false,
          soundcloudLogin: false,
        }
      : path.endsWith('/loudness/status')
        ? { analyzed: 0, failed: 0, pending: 0 }
        : path.endsWith('/stats/summary')
          ? { plays: 0, listenedSeconds: 0, distinctAudios: 0, distinctArtists: 0, from: null, to: null }
          : path.includes('/tag-types')
            ? [{ id: 1, key: 'free', name: 'Libre', system: true, color: '#888888', count: 0 }]
            : [];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(json),
    });
  });
}

test('la biblioteca, buscar y los ajustes abren', async ({ page }) => {
  await stubApi(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Biblioteca' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reproducir' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anterior' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeVisible();

  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page.getByRole('heading', { name: 'Buscar' })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Buscar canciones, artistas, playlists o etiquetas' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Periodo' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Desactivadas' })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Veces escuchada' })).toBeVisible();

  await page.getByRole('button', { name: 'Playlists' }).click();
  await expect(page.getByRole('heading', { name: 'Playlists' })).toBeVisible();

  await page.getByRole('button', { name: 'Artistas' }).click();
  await expect(page.getByRole('heading', { name: 'Artistas' })).toBeVisible();

  await page.getByRole('button', { name: 'Ajustes' }).click();
  await expect(page.getByRole('heading', { name: 'Más' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cuando suena otra cosa' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Cuando suena otra música' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Cuando entra una llamada' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Cuando suena una notificación' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Spotify, YouTube y SoundCloud' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Configurar' }).first()).toBeVisible();
});
