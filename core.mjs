export const LANGS = ['cn', 'tw', 'us'];
export const LANGUAGE = { cn: '简中', tw: '繁中', us: 'EN' };
export const SITES = {
  poe1: { host: 'poedb.tw', cdn: 'cdn.poedb.tw', name: 'PoEDB', prefix: 'autocomplete' },
  poe2: { host: 'poe2db.tw', cdn: 'cdn.poe2db.tw', name: 'PoE2DB', prefix: 'autocompletecb' },
};
export const FONT_SIZES = [14, 15, 16, 18, 20, 22];
export const DEFAULTS = { fontSize: 15, bilingualModifiers: false, recordHistory: true, followSite: true, site: 'poe2' };

function getUrl(value, base) {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

function cleanPath(value) {
  if (typeof value !== 'string') return '';
  const input = value.trim().split(/[?#]/, 1)[0];
  if (/^(?:\/\/|[\w+.-]+:)/.test(input)) return '';
  try {
    const path = input.replace(/^\/+|\/+$/g, '').replace(/^(?:cn|tw|us)\//, '')
      .split('/').map(segment => decodeURIComponent(segment)).join('/');
    return path && !path.split('/').some(segment => !segment || segment === '.' || segment === '..')
      && !/[\\\u0000-\u001f]/.test(path) ? path : '';
  } catch {
    return '';
  }
}

export function siteFromUrl(value) {
  const url = getUrl(value);
  if (url?.protocol !== 'https:') return null;
  return Object.keys(SITES).find(site => SITES[site].host === url.host) || null;
}

export function parseEntryUrl(value) {
  const site = siteFromUrl(value);
  if (!site) return null;
  const url = new URL(value);
  const match = url.pathname.match(/^\/(cn|tw|us)\/(.+)$/);
  const path = match && cleanPath(match[2]);
  return path ? { site, lang: match[1], path } : null;
}

export function entryUrl(site, lang, path) {
  if (!Object.hasOwn(SITES, site) || !LANGS.includes(lang)) return null;
  if (!path) return `https://${SITES[site].host}/${lang}/`;
  if (typeof path !== 'string' || /[\\\u0000-\u001f]/.test(path) ||
      path.split('/').some(segment => !segment || segment === '.' || segment === '..')) return null;
  return `https://${SITES[site].host}/${lang}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export function headerUrl(value, site) {
  const config = SITES[site];
  const url = getUrl(value, `https://${config.host}/`);
  return url?.protocol === 'https:' && [config.host, config.cdn].includes(url.host)
    && /^\/js\/poedb_header(?:\.[a-z0-9_-]+)?\.js$/i.test(url.pathname) ? url.href : null;
}

export function catalogFiles(script, site) {
  const { prefix, cdn } = SITES[site];
  const files = {};
  for (const lang of LANGS) {
    const basename = `${prefix}_${lang}`;
    const mapping = script.match(new RegExp(`["']${basename}\\.json["']\\s*:\\s*["'](?:/?json/)?(${basename}\\.[a-z0-9_-]+\\.json)["']`, 'i'));
    const filename = mapping?.[1] || script.match(new RegExp(`\\b${basename}\\.[a-z0-9_-]+\\.json\\b`, 'i'))?.[0];
    if (filename) files[lang] = `https://${cdn}/json/${filename}`;
  }
  return files;
}

const collapse = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const entryKey = path => path.normalize('NFC').toLowerCase();
export const favoriteStorageKey = site => `favorites:${site}`;

export function buildCatalog(rows) {
  const entries = new Map();
  for (const lang of LANGS) {
    for (const row of rows[lang] || []) {
      const path = cleanPath(row?.value);
      const name = typeof row?.label === 'string' ? row.label.trim() : '';
      if (!path || !name) continue;
      const key = entryKey(path);
      const entry = entries.get(key) ?? { path, names: {}, paths: {}, descriptions: {} };
      if (!entries.has(key)) entries.set(key, entry);
      if (entry.names[lang]) continue;
      entry.names[lang] = name;
      entry.paths[lang] = path;
      if (typeof row.desc === 'string') entry.descriptions[lang] = row.desc.trim();
      if (lang === 'us') entry.path = path;
    }
  }
  let searchable;
  return {
    entries,
    get searchable() {
      return searchable ??= Array.from(entries.values(), entry => ({
        entry,
        labels: Object.values(entry.names).map(collapse),
        slug: collapse(entry.path),
        text: [...Object.values(entry.names), entry.path, ...Object.values(entry.descriptions)].map(collapse),
      }));
    },
  };
}

export function findEntry(catalog, path) {
  return catalog?.entries.get(entryKey(path)) ?? null;
}

export function findEntryInRows(rows, path) {
  if (!rows) return null;
  const key = entryKey(path);
  const matched = {};
  for (const lang of LANGS) {
    const item = rows[lang]?.find(row => {
      if (typeof row?.label !== 'string' || !row.label.trim()) return false;
      const candidate = cleanPath(row.value);
      return candidate && entryKey(candidate) === key;
    });
    if (item) matched[lang] = [item];
  }
  return findEntry(buildCatalog(matched), path);
}

export function searchCatalog(catalog, query, limit = 24) {
  const normalized = collapse(query);
  if (!normalized) return [];
  const terms = query.normalize('NFKC').split(/\s+/u).map(collapse).filter(Boolean);
  const results = [];
  for (const item of catalog.searchable) {
    let score;
    if (item.labels.includes(normalized)) score = 0;
    else if (item.slug === normalized) score = 1;
    else if (item.labels.some(label => label.startsWith(normalized))) score = 2;
    else if (item.labels.some(label => label.includes(normalized))) score = 3;
    else if (terms.every(term => item.text.some(value => value.includes(term)))) score = 4;
    else continue;
    results.push({ entry: item.entry, score });
  }
  return results.sort((a, b) => a.score - b.score || a.entry.path.length - b.entry.path.length
    || a.entry.path.localeCompare(b.entry.path)).slice(0, limit).map(result => result.entry);
}

export function titleName(title) {
  const name = (title || '').replace(/\s+-\s+(?:PoE2?DB|流亡2?[编編]年史|Path of Exile Wiki)(?=\s|,|$).*$/iu, '')
    .trim();
  if (!name || /^(?:PoE2?DB\b|流亡2?[编編]年史|Path of Exile Wiki|404\b|Not Found\b|Access Denied\b|Just a moment\b|找不到|頁面不存在|页面不存在)/iu.test(name)) return '';
  return name;
}

export function mergeHistory(items, item, at = Date.now(), limit = 30) {
  const key = entryKey(item.path);
  const previous = items.find(entry => entryKey(entry.path) === key);
  const updated = { ...previous, ...item, names: { ...previous?.names, ...item.names }, at };
  if (previous?.paths || item.paths) updated.paths = { ...previous?.paths, ...item.paths };
  return [updated, ...items.filter(entry => entryKey(entry.path) !== key)].slice(0, limit);
}

export function updateFavorites(items, entry, selected) {
  const key = entryKey(entry.path);
  const index = items.findIndex(item => entryKey(item.path) === key);
  if (selected) return index === -1 ? [entry, ...items] : items;
  return index === -1 ? items : items.filter((_, position) => position !== index);
}

export function tradeUrl(site, lang, name = '', league = '') {
  if (!Object.hasOwn(SITES, site) || !LANGS.includes(lang)) return null;
  const mode = site === 'poe2' ? 'trade2' : 'trade';
  if (lang === 'cn') return site === 'poe2' ? 'https://poe.game.qq.com/trade2/search/poe2/' : null;
  if (lang === 'tw') return `https://pathofexile.tw/${mode}`;
  const base = `https://www.pathofexile.com/${mode}`;
  if (!name || !league.trim()) return base;
  const game = site === 'poe2' ? 'poe2/' : '';
  const url = new URL(`${base}/search/${game}${encodeURIComponent(league.trim())}`);
  url.searchParams.set('q', JSON.stringify({ query: { status: { option: 'online' }, term: name }, sort: { price: 'asc' } }));
  return url.href;
}
