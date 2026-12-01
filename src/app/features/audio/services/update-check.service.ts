import { DestroyRef, inject, Injectable, signal } from '@angular/core';

/** Matches the hashed entry script Angular writes into index.html. */
const MAIN_SCRIPT = /main-[A-Za-z0-9]+\.js/;

export function mainScriptOf(html: string): string | null {
  return MAIN_SCRIPT.exec(html)?.[0] ?? null;
}

/**
 * A tab left open keeps running the version it loaded. Every few minutes, and when the tab comes
 * back to the front, this re-reads index.html (never cached) and flags when a newer build is deployed.
 */
@Injectable({ providedIn: 'root' })
export class UpdateCheckService {
  static readonly EVERY_MS = 10 * 60 * 1000;
  readonly updateAvailable = signal(false);
  private readonly running: string | null = currentMainScript();
  private started = false;
  private lastCheck = 0;

  start(destroyRef = inject(DestroyRef)): void {
    if (this.started || typeof window === 'undefined' || !this.running) {
      return;
    }
    this.started = true;
    const timer = setInterval(() => void this.check(), UpdateCheckService.EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - this.lastCheck > 60_000) {
        void this.check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  async check(fetcher: typeof fetch = fetch, running: string | null = this.running): Promise<boolean> {
    this.lastCheck = Date.now();
    if (!running) {
      return false;
    }
    try {
      const response = await fetcher(document.baseURI, { cache: 'no-store' });
      if (!response.ok) {
        return false;
      }
      const latest = mainScriptOf(await response.text());
      const newer = latest != null && latest !== running;
      if (newer) {
        this.updateAvailable.set(true);
      }
      return newer;
    } catch {
      return false;
    }
  }

  reload(): void {
    location.reload();
  }
}

function currentMainScript(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const script = document.querySelector<HTMLScriptElement>('script[src*="main-"]');
  return script ? mainScriptOf(script.src) : null;
}
