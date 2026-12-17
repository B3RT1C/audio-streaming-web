interface CreditChunk {
  name: string;
  /** Separator that stood before this name. Empty on the first chunk. */
  sep: string;
}

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase();
}

function isSeparator(token: string): boolean {
  return /^(?:,|&|\/|feat\.?|ft\.?|featuring|x)$/i.test(token.trim());
}

function startsLikeName(part: string): boolean {
  return /^[\p{Lu}\p{N}]/u.test(part);
}

/** Splits a credit, keeping "Tyler, the Creator" together. */
function looseChunks(text: string): CreditChunk[] {
  const bits = text.split(/(\s*,\s*|\s+&\s+|\s+\/\s+|\s+feat\.?\s+|\s+ft\.?\s+|\s+featuring\s+|\s+x\s+)/gi);
  const chunks: CreditChunk[] = [];
  let sep = '';
  for (const bit of bits) {
    if (!bit) {
      continue;
    }
    if (isSeparator(bit)) {
      sep = bit;
      continue;
    }
    const name = bit.trim();
    if (!name) {
      continue;
    }
    const comma = sep.trim() === ',';
    if (chunks.length > 0 && comma && !startsLikeName(name)) {
      const previous = chunks[chunks.length - 1];
      previous.name = `${previous.name}${sep}${name}`.replace(/\s+/g, ' ').trim();
    } else {
      chunks.push({ name, sep: chunks.length === 0 ? '' : sep });
    }
    sep = '';
  }
  return chunks;
}

function phrase(chunks: readonly CreditChunk[], from: number, to: number): string {
  let out = chunks[from]?.name ?? '';
  for (let index = from + 1; index <= to; index += 1) {
    out += `${chunks[index].sep}${chunks[index].name}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function knownIndex(known: readonly string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const name of known) {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (trimmed) {
      index.set(fold(trimmed), trimmed);
    }
  }
  return index;
}

function hasProperKnown(chunks: readonly CreditChunk[], index: Map<string, string>): boolean {
  for (let start = 0; start < chunks.length; start += 1) {
    for (let end = start; end < chunks.length; end += 1) {
      if (start === 0 && end === chunks.length - 1) {
        continue;
      }
      if (index.has(fold(phrase(chunks, start, end)))) {
        return true;
      }
    }
  }
  return false;
}

function dedupe(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const name of names) {
    const key = fold(name);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(name);
  }
  return unique;
}

/**
 * Names a listener can open from one song credit.
 * "Ana, Bruno" and "Ana feat. Bruno" are two artists. A catalogued band such as
 * "Earth, Wind & Fire" stays one name. A comma followed by a lowercase word stays
 * in the same name ("Tyler, the Creator").
 */
export function artistChoices(credit: string, known: readonly string[] = []): string[] {
  const text = credit.trim().replace(/\s+/g, ' ');
  if (!text) {
    return [];
  }
  const chunks = looseChunks(text);
  if (chunks.length < 2) {
    return [text];
  }
  const index = knownIndex(known);
  const full = phrase(chunks, 0, chunks.length - 1);
  const band = index.get(fold(full));
  if (band && full.includes(',') && full.includes('&') && !hasProperKnown(chunks, index)) {
    return [band];
  }
  const names: string[] = [];
  let cursor = 0;
  while (cursor < chunks.length) {
    let end = cursor;
    let label = index.get(fold(chunks[cursor].name)) ?? chunks[cursor].name;
    for (let probe = chunks.length - 1; probe > cursor; probe -= 1) {
      if (cursor === 0 && probe === chunks.length - 1) {
        continue;
      }
      const hit = index.get(fold(phrase(chunks, cursor, probe)));
      if (hit) {
        end = probe;
        label = hit;
        break;
      }
    }
    names.push(label);
    cursor = end + 1;
  }
  const unique = dedupe(names);
  return unique.length > 0 ? unique : [text];
}
