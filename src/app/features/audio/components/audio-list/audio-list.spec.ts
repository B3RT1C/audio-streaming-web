import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Track } from '../../models/track';
import { AudioList } from './audio-list';

describe('AudioList', () => {
  let fixture: ComponentFixture<AudioList>;

  const track: Track = {
    id: 3,
    name: 'file.mp3',
    path: '',
    extension: 'mp3',
    title: 'Canción',
    secondaryTitle: 'Song',
    artist: 'Artista',
    album: 'Álbum',
    durationSeconds: 125,
    trackNumber: 2,
    tags: ['Live'],
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AudioList],
    }).compileComponents();

    fixture = TestBed.createComponent(AudioList);
    fixture.componentRef.setInput('entries', [{ audioId: track.id, track }]);
    fixture.detectChanges();
  });

  it('shows title, secondary title, artist, album and duration', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Canción');
    expect(text).toContain('Song');
    expect(text).toContain('Artista');
    expect(text).toContain('Álbum');
    expect(text).toContain('2:05');
    expect(fixture.nativeElement.querySelector('.tag-chip')).toBeNull();
  });

  it('opens the artist list instead of playing when the song names several', () => {
    const played: Track[] = [];
    const credits: string[] = [];
    fixture.componentInstance.selected.subscribe((track) => played.push(track));
    fixture.componentInstance.artist.subscribe((credit) => credits.push(credit));
    fixture.componentRef.setInput('entries', [{ audioId: track.id, track: { ...track, artist: 'Ana, Bruno' } }]);
    fixture.detectChanges();
    const sub = fixture.nativeElement.querySelector('.sub') as HTMLElement;
    expect(sub.classList.contains('artist-choice')).toBe(true);
    sub.click();
    expect(credits).toEqual(['Ana, Bruno']);
    expect(played).toEqual([]);
  });

  it('renders only a window of a multi-thousand library', () => {
    const entries = Array.from({ length: 7000 }, (_, index) => ({
      audioId: index + 1,
      track: { ...track, id: index + 1, title: `Tema ${index + 1}`, secondaryTitle: null, tags: [] as string[] },
    }));
    fixture.componentRef.setInput('entries', entries);
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.tracks li');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(80);
    expect(fixture.nativeElement.textContent).toContain('Tema 1');
    expect(fixture.nativeElement.textContent).not.toContain('Tema 7000');
  });

  it('keeps a very long title intact in the tooltip and leaves the row actions in place', () => {
    const solid = 'Anticonstitucionalmente'.repeat(8);
    const spaced = 'La canción más larga del catálogo de verano '.repeat(4).trim();
    fixture.componentRef.setInput('entries', [
      {
        audioId: 1,
        track: { ...track, title: solid, secondaryTitle: spaced, artist: solid, album: spaced, tags: [`${solid} live`] },
      },
    ]);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.title')?.getAttribute('title')).toBe(solid);
    expect(root.querySelector('.alt')?.getAttribute('title')).toBe(spaced);
    expect(root.querySelector('.sub')?.getAttribute('title')).toBe(`${solid} · ${spaced}`);
    expect(root.querySelector('.tag-chip')).toBeNull();
    expect(root.textContent).toContain(solid);
    expect(root.textContent).toContain(spaced);
    expect(root.querySelector('button[aria-label="Más opciones"]')).not.toBeNull();
    expect(root.querySelector('.dur')?.textContent).toContain('2:05');
  });

  it('asks before deleting a track from the library', () => {
    const more = fixture.nativeElement.querySelector('button[aria-label="Más opciones"]') as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    const button = [...fixture.nativeElement.querySelectorAll('button')].find((node) =>
      (node as HTMLButtonElement).textContent?.includes('Borrar'),
    ) as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Borrar canción');
    const deleted: Track[] = [];
    fixture.componentInstance.delete.subscribe((item) => deleted.push(item));
    const cancel = [...fixture.nativeElement.querySelectorAll('button')].find((node) =>
      (node as HTMLButtonElement).textContent?.includes('Cancelar'),
    ) as HTMLButtonElement;
    cancel.click();
    fixture.detectChanges();
    expect(deleted).toEqual([]);
    expect(fixture.nativeElement.textContent).not.toContain('Borrar canción');

    (fixture.nativeElement.querySelector('button[aria-label="Más opciones"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const again = [...fixture.nativeElement.querySelectorAll('button')].find((node) =>
      (node as HTMLButtonElement).textContent?.trim() === 'Borrar',
    ) as HTMLButtonElement;
    again.click();
    fixture.detectChanges();
    const accept = [...fixture.nativeElement.querySelectorAll('button')].find((node) =>
      (node as HTMLButtonElement).textContent?.includes('Sí, borrar'),
    ) as HTMLButtonElement;
    accept.click();
    expect(deleted.map((item) => item.id)).toEqual([track.id]);
  });

  it('marks an archived song as dimmed and offers to restore it', () => {
    fixture.componentRef.setInput('entries', [{ audioId: track.id, track: { ...track, archived: true } }]);
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('.tracks li') as HTMLElement;
    expect(row.classList.contains('archived')).toBe(true);
    (fixture.nativeElement.querySelector('button[aria-label="Más opciones"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const archived: Track[] = [];
    fixture.componentInstance.archive.subscribe((item) => archived.push(item));
    const button = [...fixture.nativeElement.querySelectorAll('button')].find((node) =>
      (node as HTMLButtonElement).textContent?.includes('Activar'),
    ) as HTMLButtonElement;
    button.click();
    expect(archived.map((item) => item.id)).toEqual([track.id]);
  });
});
