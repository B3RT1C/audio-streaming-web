import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Track } from '../../models/track';
import { PlayerService } from '../../services/player.service';
import { PlayerBar } from './player-bar';

describe('PlayerBar', () => {
  const track = { id: 1, name: 'a.mp3', path: 'p', extension: 'mp3', title: 'Uno', artist: 'Ana', tags: [] } as unknown as Track;

  function setup(volumeSupported: boolean) {
    TestBed.configureTestingModule({
      imports: [PlayerBar],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const player = TestBed.inject(PlayerService);
    player.volumeSupported.set(volumeSupported);
    player.playTracks([track], 1);
    player.setVolume(0.5);
    const fixture = TestBed.createComponent(PlayerBar);
    fixture.detectChanges();
    player.fullView.set(true);
    fixture.detectChanges();
    return { fixture, player };
  }

  it('has a volume slider and mute button in the full player, in sync with the bar', () => {
    const { fixture, player } = setup(true);
    const root = fixture.nativeElement as HTMLElement;
    const slider = root.querySelector('.full-volume input[type="range"]') as HTMLInputElement;
    expect(slider).not.toBeNull();
    expect(root.querySelector('.full-volume .volume-value')?.textContent).toContain('50%');
    slider.value = '0.2';
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(player.volume()).toBe(0.2);
    expect((root.querySelector('.desk .volume input') as HTMLInputElement).value).toBe('0.2');
    (root.querySelector('.full-volume .mute') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(player.volume()).toBe(0);
    expect(root.querySelector('.full-volume .mute')?.getAttribute('aria-label')).toBe('Activar sonido');
    (root.querySelector('.desk .volume .mute') as HTMLButtonElement).click();
    expect(player.volume()).toBe(0.2);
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
    await new Promise((resolve) => setTimeout(resolve));
    const list = (fixture.nativeElement as HTMLElement).querySelector('.queue-scroll') as HTMLElement;
    expect(fixture.componentInstance.queueStart()).toBe(147);
    expect(list.scrollTop).toBe(147 * 58);
  });
});
