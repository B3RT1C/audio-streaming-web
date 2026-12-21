import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Track } from '../../models/track';
import { PlayerService } from '../../services/player.service';
import { PlayerBar } from './player-bar';

describe('PlayerBar', () => {
  const track = { id: 1, name: 'a.mp3', path: 'p', extension: 'mp3', title: 'Uno', artist: 'Ana', tags: [] } as unknown as Track;

  function setup(volumeSupported: boolean, playlistCount = 0) {
    TestBed.configureTestingModule({
      imports: [PlayerBar],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const player = TestBed.inject(PlayerService);
    player.volumeSupported.set(volumeSupported);
    player.playTracks([track], 1);
    player.setVolume(0.5);
    const fixture = TestBed.createComponent(PlayerBar);
    fixture.componentRef.setInput('playlistCount', playlistCount);
    fixture.detectChanges();
    player.fullView.set(true);
    fixture.detectChanges();
    return { fixture, player };
  }

  function menuButton(root: HTMLElement, label: string): HTMLButtonElement {
    return [...root.querySelectorAll('.track-sheet button')].find((node) =>
      (node as HTMLButtonElement).textContent?.trim() === label,
    ) as HTMLButtonElement;
  }

  it('has a volume slider and mute button in the full player, in sync with the bar', () => {
    const { fixture, player } = setup(true);
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('.full-volume .mute') as HTMLButtonElement;
    expect(root.querySelector('.full-volume input[type="range"]')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Volumen');
    button.click();
    fixture.detectChanges();
    const slider = root.querySelector('.full-volume input[type="range"]') as HTMLInputElement;
    expect(slider).not.toBeNull();
    expect(root.querySelector('.full-volume .volume-value')?.textContent).toContain('50%');
    slider.value = '0.2';
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(player.volume()).toBe(0.2);
    expect((root.querySelector('.desk .volume input') as HTMLInputElement).value).toBe('0.2');
    button.click();
    fixture.detectChanges();
    expect(player.volume()).toBe(0);
    expect(button.getAttribute('aria-label')).toBe('Activar sonido');
    (root.querySelector('.desk .volume .mute') as HTMLButtonElement).click();
    expect(player.volume()).toBe(0.2);
  });

  it('opens the full player from empty space on the desk, including when nothing is playing', () => {
    const { fixture, player } = setup(true);
    player.fullView.set(false);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('.desk') as HTMLElement).click();
    fixture.detectChanges();
    expect(player.fullView()).toBe(true);

    player.fullView.set(false);
    fixture.detectChanges();
    (root.querySelector('.desk .play-lg') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(player.fullView()).toBe(false);

    player.playTracks([]);
    player.fullView.set(false);
    fixture.detectChanges();
    expect(player.current()).toBeNull();
    (root.querySelector('.desk') as HTMLElement).click();
    fixture.detectChanges();
    expect(player.fullView()).toBe(true);
    expect(root.querySelector('.full')).not.toBeNull();
  });

  it('opens the artist from the full player without a shuffle label', () => {
    const { fixture, player } = setup(true);
    player.toggleShuffle();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const line = root.querySelector('.full-copy .byline') as HTMLElement;
    expect(line.querySelector('.shuffle-flag')).toBeNull();
    expect(root.querySelector('.mode-note')).toBeNull();
    const artist = line.querySelector('.artist-link') as HTMLButtonElement;
    expect(artist.textContent?.trim()).toBe('Ana');
    const opened: string[] = [];
    fixture.componentInstance.openArtist.subscribe((name) => opened.push(name));
    artist.click();
    fixture.detectChanges();
    expect(opened).toEqual(['Ana']);
    expect(player.fullView()).toBe(false);
  });

  it('hides the full-player volume where the platform cannot change it', () => {
    const { fixture } = setup(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('.full-volume')).toBeNull();
  });

  it('scrolls a long queue to the current song when the full player opens', async () => {
    TestBed.configureTestingModule({
      imports: [PlayerBar],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const player = TestBed.inject(PlayerService);
    const many = Array.from({ length: 200 }, (_, i) => ({ ...track, id: i + 1, title: `T${i + 1}` }) as Track);
    player.playTracks(many, 150);
    const fixture = TestBed.createComponent(PlayerBar);
    fixture.detectChanges();
    fixture.componentInstance.open();
    fixture.detectChanges();
    fixture.componentInstance.toggleQueue(new Event('click'));
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.componentInstance.scrollQueueToStart();
    const list = (fixture.nativeElement as HTMLElement).querySelector('.queue-scroll') as HTMLElement;
    expect(fixture.componentInstance.queueStart()).toBe(147);
    expect(list.scrollTop).toBe(147 * 58);
  });

  it('asks for each cover with a single size parameter, so the thumbnails and the full picture load', () => {
    const { fixture } = setup(true);
    const root = fixture.nativeElement as HTMLElement;
    const sources = Array.from(root.querySelectorAll('img.cover')).map((img) => img.getAttribute('src') ?? '');
    expect(sources.length).toBeGreaterThan(1);
    for (const src of sources) {
      expect(src.split('?').length).toBe(2);
      expect(src).toMatch(/\/audios\/1\/cover\?size=(128|512)$/);
    }
  });

  it('shows a playlist count badge on the lists icon when the song is in playlists', () => {
    const { fixture } = setup(true, 0);
    const root = fixture.nativeElement as HTMLElement;
    const lists = root.querySelector('.full-head .lists') as HTMLButtonElement;
    expect(lists.querySelector('.lists-badge')).toBeNull();
    expect(lists.getAttribute('aria-label')).toBe('Listas de la canción');

    fixture.componentRef.setInput('playlistCount', 3);
    fixture.detectChanges();
    expect(lists.querySelector('.lists-badge')?.textContent?.trim()).toBe('3');
    expect(lists.getAttribute('aria-label')).toBe('Listas de la canción, en 3 listas');

    fixture.componentRef.setInput('playlistCount', 1);
    fixture.detectChanges();
    expect(lists.querySelector('.lists-badge')?.textContent?.trim()).toBe('1');
    expect(lists.getAttribute('aria-label')).toBe('Listas de la canción, en 1 lista');
  });

  it('opens track options from the full player and archives the current song', () => {
    const { fixture, player } = setup(true);
    const root = fixture.nativeElement as HTMLElement;
    const archived: Track[] = [];
    fixture.componentInstance.archiveTrack.subscribe((item) => archived.push(item));

    const more = root.querySelector('.full-head button.more') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe('Más opciones');
    more.click();
    fixture.detectChanges();
    expect(root.querySelector('.track-sheet')).not.toBeNull();
    expect(root.textContent).toContain('Desactivar');
    expect(root.textContent).toContain('Editar');
    expect(root.textContent).toContain('Listas');
    expect(root.textContent).toContain('Añadir a la cola');

    menuButton(root, 'Desactivar').click();
    fixture.detectChanges();
    expect(archived.map((item) => item.id)).toEqual([track.id]);
    expect(root.querySelector('.track-sheet')).toBeNull();
    expect(player.current()?.id).toBe(track.id);
  });

  it('offers Activar when the current song is already archived', () => {
    const { fixture, player } = setup(true);
    player.syncCatalog([{ ...track, archived: true }]);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    (root.querySelector('.full-head button.more') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Activar');
    expect(root.textContent).not.toContain('Desactivar');
  });

  it('exposes the same track options from the desktop bar', () => {
    const { fixture } = setup(true);
    const root = fixture.nativeElement as HTMLElement;
    const edited: Track[] = [];
    fixture.componentInstance.editTrack.subscribe((item) => edited.push(item));
    (root.querySelector('.desk-right button.more') as HTMLButtonElement).click();
    fixture.detectChanges();
    menuButton(root, 'Editar').click();
    expect(edited.map((item) => item.id)).toEqual([track.id]);
  });
});
