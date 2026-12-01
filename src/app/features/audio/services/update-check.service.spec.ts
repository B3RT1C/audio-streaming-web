import { TestBed } from '@angular/core/testing';
import { mainScriptOf, UpdateCheckService } from './update-check.service';

describe('UpdateCheckService', () => {
  it('reads the hashed entry script from index.html', () => {
    expect(mainScriptOf('<script src="main-ZU2SI5JQ.js" type="module"></script>')).toBe('main-ZU2SI5JQ.js');
    expect(mainScriptOf('<html></html>')).toBeNull();
  });

  it('flags a newer deployed build and ignores the same one or errors', async () => {
    const service = TestBed.inject(UpdateCheckService);
    const answer = (html: string, ok = true) =>
      (async () => ({ ok, text: async () => html })) as unknown as typeof fetch;
    expect(await service.check(answer('<script src="main-AAA.js">'), 'main-AAA.js')).toBe(false);
    expect(service.updateAvailable()).toBe(false);
    expect(await service.check(answer('', false), 'main-AAA.js')).toBe(false);
    expect(await service.check((async () => { throw new Error('offline'); }) as unknown as typeof fetch, 'main-AAA.js')).toBe(false);
    expect(await service.check(answer('<script src="main-BBB.js">'), 'main-AAA.js')).toBe(true);
    expect(service.updateAvailable()).toBe(true);
  });
});
