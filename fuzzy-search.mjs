import { collapse, entryKey, searchCatalog } from './core.mjs';
import { charactersByReading } from './pinyin-readings.mjs';
import { traditionalBySimplified } from './chinese-variants.mjs';

const han = /\p{Script=Han}/u;
const latin = /^[a-z0-9]+$/u;
const profiles = new WeakMap();
const tokensByCharacter = new Map();
let readingsByCharacter;
let simplifiedByCharacter;

function characterReadings(character) {
  if (!readingsByCharacter) {
    readingsByCharacter = new Map();
    for (const [key, characters] of Object.entries(charactersByReading)) {
      const readings = key.split(' ');
      for (const char of characters) readingsByCharacter.set(char, readings);
    }
  }
  return readingsByCharacter.get(character);
}

function tokens(value) {
  return Array.from(value, character => {
    if (!tokensByCharacter.has(character)) {
      tokensByCharacter.set(character, { character, simplified: simplifiedCharacter(character), readings: characterReadings(character) });
    }
    return tokensByCharacter.get(character);
  });
}

function simplifiedCharacter(character) {
  if (!simplifiedByCharacter) {
    simplifiedByCharacter = new Map();
    for (const [simplified, traditional] of Object.entries(traditionalBySimplified)) {
      for (const char of traditional) simplifiedByCharacter.set(char, simplified);
    }
  }
  return simplifiedByCharacter.get(character) ?? character;
}

function sameVariant(a, b) {
  return a.simplified === b.simplified;
}

function sameSound(a, b) {
  return sameVariant(a, b) || Boolean(a.readings && b.readings &&
    a.readings.some(reading => b.readings.includes(reading)));
}

function catalogProfiles(catalog) {
  if (!profiles.has(catalog)) {
    profiles.set(catalog, catalog.searchable.map(item => {
      const labels = [...new Set([...item.labels, item.slug])];
      return {
        entry: item.entry,
        chinese: labels.filter(label => han.test(label)).map(tokens),
        english: labels.filter(label => latin.test(label)).map(label => Array.from(label)),
      };
    }));
  }
  return profiles.get(catalog);
}

function tokenMatch(query, name, equal) {
  for (let start = 0; start <= name.length - query.length; start++) {
    if (query.every((token, offset) => equal(token, name[start + offset]))) {
      return start === 0 ? (query.length === name.length ? 0 : 1) : 2;
    }
  }
  return Infinity;
}

// Pinyin can start at any character boundary. Track all readings of polyphonic
// characters without constructing every possible romanized name in advance.
function pinyinMatch(query, name) {
  for (let start = 0; start < name.length; start++) {
    let offsets = new Set([0]);
    for (let index = start; index < name.length && offsets.size; index++) {
      const next = new Set();
      const token = name[index];
      for (const reading of token.readings ?? [token.character]) {
        for (const offset of offsets) {
          if (query.startsWith(reading, offset)) next.add(offset + reading.length);
        }
      }
      if (next.has(query.length)) {
        return start === 0 ? (index === name.length - 1 ? 0 : 1) : 2;
      }
      offsets = next;
    }
  }
  return Infinity;
}

// Substring edit distance also accepts an adjacent transposition. A zero-cost
// first row lets the best matching substring start anywhere inside the name.
function substringDistance(query, name, equal, maxEdits) {
  if (query.length > name.length + maxEdits) return Infinity;
  if (query.filter(token => name.some(other => equal(token, other))).length < query.length - maxEdits) return Infinity;
  let older = new Uint16Array(name.length + 1);
  let previous = new Uint16Array(name.length + 1);
  let current = new Uint16Array(name.length + 1);
  for (let i = 1; i <= query.length; i++) {
    current[0] = i;
    for (let j = 1; j <= name.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
        previous[j - 1] + Number(!equal(query[i - 1], name[j - 1])));
      if (i > 1 && j > 1 && equal(query[i - 1], name[j - 2]) && equal(query[i - 2], name[j - 1])) {
        current[j] = Math.min(current[j], older[j - 2] + 1);
      }
    }
    [older, previous, current] = [previous, current, older];
  }
  return Math.min(...previous);
}

function findMatches(items, compare, excluded, limit, bestOnly = false) {
  const matches = [];
  for (const item of items) {
    if (excluded.has(entryKey(item.entry.path))) continue;
    const match = compare(item);
    if (match) matches.push({ entry: item.entry, ...match });
  }
  matches.sort((a, b) => a.score - b.score || a.length - b.length ||
    a.entry.path.length - b.entry.path.length || a.entry.path.localeCompare(b.entry.path));
  return (bestOnly && matches.length ? matches.filter(match => match.score === matches[0].score) : matches)
    .slice(0, limit).map(match => match.entry);
}

function bestMatch(names, compare, maxScore) {
  let best = null;
  for (const name of names) {
    const score = compare(name);
    if (score <= maxScore && (!best || score < best.score || (score === best.score && name.length < best.length))) {
      best = { score, length: name.length };
    }
  }
  return best;
}

export function fuzzySearchCatalog(catalog, query, limit = 24) {
  const direct = searchCatalog(catalog, query, limit);
  if (direct.length >= limit) return direct;

  const normalized = collapse(query);
  const chineseQuery = han.test(normalized);
  const romanized = collapse(query.normalize('NFKD').toLowerCase().replaceAll('u\u0308', 'v').replace(/\p{M}/gu, ''));
  const length = Array.from(normalized).length;
  if (length < (chineseQuery ? 1 : 3) || length > 40 || (!chineseQuery && !latin.test(romanized))) return direct;
  // A single Chinese character can match its simplified or traditional form,
  // but matching every homophone of that character would overwhelm the results.
  if (chineseQuery && length === 1 && simplifiedCharacter(normalized) === normalized &&
      !Object.hasOwn(traditionalBySimplified, normalized)) return direct;

  const items = catalogProfiles(catalog);
  const excluded = new Set(direct.map(entry => entryKey(entry.path)));
  const queryTokens = chineseQuery ? tokens(normalized) : Array.from(normalized);
  const phonetic = findMatches(items, item => bestMatch(item.chinese, name => {
    if (!chineseQuery) return pinyinMatch(romanized, name);
    const variant = tokenMatch(queryTokens, name, sameVariant);
    if (variant < Infinity || length === 1) return variant;
    return 3 + tokenMatch(queryTokens, name, sameSound);
  }, 5),
  excluded, limit - direct.length);
  if (direct.length || phonetic.length) return [...direct, ...phonetic];

  // Only broaden to edit-distance results when literal and phonetic search did
  // not find anything. This keeps short, popular terms from filling with noise.
  if (length < (chineseQuery ? 3 : 4)) return [];
  const maxEdits = length >= (chineseQuery ? 6 : 8) ? 2 : 1;
  const equal = chineseQuery ? sameSound : (a, b) => a === b;
  return findMatches(items, item => bestMatch(chineseQuery ? item.chinese : item.english,
    name => substringDistance(queryTokens, name, equal, maxEdits), maxEdits), excluded, limit, true);
}
