import { expect, test } from '@playwright/test';

test('la biblioteca y el reproductor abren', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Biblioteca' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Secciones' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reproducir' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anterior' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Siguiente' })).toBeVisible();
});
