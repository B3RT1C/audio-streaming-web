import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RuntimeConfigService } from '../../../core/runtime-config.service';
import { LikesService } from './likes.service';

describe('LikesService', () => {
  let http: HttpTestingController;
  let config: RuntimeConfigService;
  let service: LikesService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    config = TestBed.inject(RuntimeConfigService);
    service = TestBed.inject(LikesService);
  });

  afterEach(() => http.verify());

  const flushAsync = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };

  it('loads the liked ids and toggles a song in and out of "Me gusta"', async () => {
    const loaded = service.ensureLoaded();
    http.expectOne(config.url('/playlists')).flush([{ id: 4, name: 'Chill', itemCount: 0 }, { id: 7, name: 'Me gusta', itemCount: 1 }]);
    await flushAsync();
    http.expectOne(config.url('/playlists/7')).flush({
      id: 7,
      name: 'Me gusta',
      items: [{ position: 1, audioId: 11, audio: { id: 11, name: 'a', path: '', extension: 'mp3', title: 'A' } }],
    });
    await loaded;
    expect(service.isLiked(11)).toBe(true);
    expect(service.isLiked(12)).toBe(false);

    const adding = service.toggle(12);
    await flushAsync();
    const add = http.expectOne(config.url('/playlists/7/items'));
    expect(add.request.method).toBe('POST');
    expect(add.request.body).toEqual({ audioId: 12 });
    add.flush({ position: 2, audioId: 12 });
    expect(await adding).toBe(true);
    expect(service.version()).toBe(1);

    const removing = service.toggle(11);
    await flushAsync();
    const del = http.expectOne(config.url('/playlists/7/items/11'));
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
    expect(await removing).toBe(false);
    expect(service.isLiked(11)).toBe(false);
  });

  it('creates "Me gusta" on the first like when it does not exist', async () => {
    const liking = service.toggle(5);
    await flushAsync();
    http.expectOne(config.url('/playlists')).flush([]);
    await flushAsync();
    const create = http.expectOne((req) => req.url === config.url('/playlists') && req.method === 'POST');
    expect(create.request.body).toEqual({ name: 'Me gusta' });
    create.flush({ id: 9, name: 'Me gusta', items: [] });
    await flushAsync();
    http.expectOne(config.url('/playlists/9/items')).flush({ position: 1, audioId: 5 });
    expect(await liking).toBe(true);
  });
});
