import { artistChoices } from './artist-credit';

describe('artistChoices', () => {
  it('keeps a single artist', () => {
    expect(artistChoices('Ana')).toEqual(['Ana']);
    expect(artistChoices('AC/DC')).toEqual(['AC/DC']);
    expect(artistChoices('Lil Nas X')).toEqual(['Lil Nas X']);
    expect(artistChoices('  ')).toEqual([]);
  });

  it('lists each artist in a shared credit', () => {
    expect(artistChoices('Ana, Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana, Bruno, Sol')).toEqual(['Ana', 'Bruno', 'Sol']);
    expect(artistChoices('Ana & Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana / Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana feat. Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana ft Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana featuring Bruno')).toEqual(['Ana', 'Bruno']);
    expect(artistChoices('Ana x Bruno')).toEqual(['Ana', 'Bruno']);
  });

  it('keeps a comma that belongs to one name', () => {
    expect(artistChoices('Tyler, the Creator')).toEqual(['Tyler, the Creator']);
  });

  it('keeps a catalogued band and still splits the guest', () => {
    const known = ['Earth, Wind & Fire', 'Anderson .Paak'];
    expect(artistChoices('Earth, Wind & Fire', known)).toEqual(['Earth, Wind & Fire']);
    expect(artistChoices('Earth, Wind & Fire, Anderson .Paak', known)).toEqual([
      'Earth, Wind & Fire',
      'Anderson .Paak',
    ]);
  });

  it('does not repeat the same name', () => {
    expect(artistChoices('Ana, Ana')).toEqual(['Ana']);
  });
});
