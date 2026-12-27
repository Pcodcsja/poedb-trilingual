import { LANGS, SITES, DEFAULTS, FONT_SIZES, parseEntryUrl, siteFromUrl, entryUrl, headerUrl, catalogFiles,
  buildCatalog, findEntry, findEntryInRows, titleName, mergeHistory, favoriteStorageKey, updateFavorites, entryKey } from './core.mjs';
import { fuzzySearchCatalog } from './fuzzy-search.mjs';
import { nativeHoverUrl } from './skill-preview.mjs';

const MAX_AGE = 3 * 24 * 60 * 60 * 1000;
const CATALOG_CACHE = 'poedb-catalog-v1';
const catalogMemory = new Map();
const catalogReads = new Map();
const catalogRequests = new Map();
const retryAfter = new Map();
const titleRequests = new Map();
const pageNames = new Map();
const previewResponses = new Map();
const popupEnd = /class\s*=\s*["'][^"']*\bitemboximage\b[^"']*["'][^>]*>[\s\S]*?<\/div\s*>/i;
const bodyEnd = /<\/body\s*>/i;
const titleEnd = /<\/title\s*>/i;
const han = /\p{Script=Han}/u;
let writeQueue = Promise.resolve();

async function request(url, type, refresh = false, stopAt = null, timeout = 45_000, priority = 'auto', maxChars = 256_000) {
  const response = await fetch(url, {
    credentials: 'omit',
    cache: refresh ? 'reload' : 'default',
    signal: AbortSignal.timeout(timeout),
    priority,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (type === 'json') return response.json();
  if (!stopAt || !response.body) return { text: await response.text(), url: response.url };

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  try {
    while (text.length < maxChars) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += chunk.value;
      if (typeof stopAt === 'function' ? stopAt(text) : stopAt.test(text)) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return { text, url: response.url };
}

const cacheKey = site => `https://${SITES[site].cdn}/__poedb_extension_cache__/catalog-v1`;

async function readCatalog(site) {
  if (catalogMemory.has(site)) return catalogMemory.get(site);
  if (!catalogReads.has(site)) catalogReads.set(site, (async () => {
    try {
      const cache = await caches.open(CATALOG_CACHE);
      const response = await cache.match(cacheKey(site));
      const data = response ? await response.json() : null;
      if (!catalogMemory.has(site)) catalogMemory.set(site, data);
      return catalogMemory.get(site);
    } catch (error) {
      console.warn('读取词条缓存失败', error);
      return null;
    }
  })());
  try {
    return await catalogReads.get(site);
  } finally {
    catalogReads.delete(site);
  }
}

function catalogIndex(data) {
  data.index ??= buildCatalog(data.rows);
  data.count = data.index.entries.size;
  return data.index;
}

function previewResponse(url, stopAt = null, includeVariants = false) {
  const cacheKey = includeVariants ? 'variants:' + url : url;
  const cached = previewResponses.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.request;
  if (previewResponses.size >= 48) previewResponses.delete(previewResponses.keys().next().value);
  const pending = request(url, 'text', false, stopAt, 8_000, 'auto', 1_048_576);
  previewResponses.set(cacheKey, { request: pending, expires: Date.now() + 20 * 60_000 });
  void pending.catch(() => {
    if (previewResponses.get(cacheKey)?.request === pending) previewResponses.delete(cacheKey);
  });
  return pending;
}

async function findHeader(site, hint, refresh) {
  if (hint) return hint;
  const { text } = await request(entryUrl(site, 'us'), 'text', refresh, /<script\b[^>]+\/js\/poedb_header[^>]+>/i);
  for (const match of text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const url = headerUrl(match[1], site);
    if (url) return url;
  }
  throw new Error('站点首页缺少索引入口');
}

function status(data) {
  const languages = LANGS.filter(lang => data?.dates[lang]);
  const updatedAt = languages.length ? Math.min(...languages.map(lang => data.dates[lang])) : 0;
  return {
    languages,
    updatedAt,
    stale: !!updatedAt && Date.now() - updatedAt >= MAX_AGE,
    count: data?.count || 0,
  };
}

async function updateCatalog(site, hint, previous, force) {
  try {
    const header = await findHeader(site, hint, force);
    const { text } = await request(header, 'text', force);
    const files = catalogFiles(text, site);
    const outcomes = await Promise.allSettled(LANGS.map(async lang => {
      if (!files[lang]) throw new Error(`缺少 ${lang} 索引地址`);
      if (!force && previous?.files?.[lang] === files[lang] && previous.rows?.[lang]?.length) {
        return previous.rows[lang];
      }
      const rows = await request(files[lang], 'json', force);
      if (!Array.isArray(rows) || !rows.some(row => row?.label && row?.value)) {
        throw new Error(`${lang} 索引格式无效`);
      }
      return rows;
    }));
    const rows = { ...previous?.rows };
    const dates = { ...previous?.dates };
    const versions = { ...previous?.files };
    const now = Date.now();
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'fulfilled') {
        const lang = LANGS[i];
        rows[lang] = outcome.value;
        dates[lang] = now;
        versions[lang] = files[lang];
      }
    });
    if (outcomes.every(outcome => outcome.status === 'rejected')) {
      throw new Error(outcomes.map(outcome => outcome.reason.message).join(' / '));
    }
    if (outcomes.some(outcome => outcome.status === 'rejected')) retryAfter.set(site, now + 60_000);
    else retryAfter.delete(site);

    const result = { rows, dates, header, files: versions };
    catalogIndex(result);
    catalogMemory.set(site, result);
    try {
      const cache = await caches.open(CATALOG_CACHE);
      await cache.put(cacheKey(site), Response.json({ rows, dates, header, files: versions, count: result.count }));
    } catch (error) {
      console.warn('保存词条缓存失败', error);
    }
    return { data: result, warning: outcomes.some(outcome => outcome.status === 'rejected') ? '部分语种索引更新失败' : '' };
  } catch (error) {
    retryAfter.set(site, Date.now() + 60_000);
    if (previous) return { data: previous, warning: '索引更新失败，正在使用缓存' };
    console.warn('加载词条索引失败', error);
    return { data: null, warning: '暂时无法连接词条索引' };
  }
}

async function loadCatalog(site, hint, { force = false, useCached = false } = {}) {
  const previous = await readCatalog(site);
  const cached = status(previous);
  if (!force && cached.languages.length === LANGS.length && !cached.stale && (!hint || previous.header === hint)) {
    return { data: previous, warning: '' };
  }
  if (!force && (retryAfter.get(site) || 0) > Date.now()) {
    return { data: previous, warning: previous ? '部分索引暂时无法更新' : '暂时无法连接词条索引' };
  }
  if (useCached && cached.count) return { data: previous, refreshPending: true };
  const active = catalogRequests.get(site);
  if (active) {
    if (!force || active.force) return active.promise;
    await active.promise;
    return loadCatalog(site, hint, { force });
  }
  const pending = updateCatalog(site, hint, previous, force);
  catalogRequests.set(site, { promise: pending, force });
  try {
    return await pending;
  } finally {
    catalogRequests.delete(site);
  }
}

function decodeTitle(raw) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘' };
  return raw.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, entity) => {
    if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? original;
    const value = entity.slice(1).toLowerCase();
    const code = value.startsWith('x') ? Number.parseInt(value.slice(1), 16) : Number(value);
    return code < 1 || code > 0x10ffff ? original : String.fromCodePoint(code);
  });
}

function remoteEntryName(text, lang) {
  const rawTitle = text.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || '';
  const title = titleName(decodeTitle(rawTitle));
  if (lang === 'us' || han.test(title)) return title;
  // Deferred cards can leave the document title in English while the item tab has a localized name.
  const heading = text.match(/<span\b[^>]*\bdata-tabname\s*=\s*(?:"[^"]*"|'[^']*')[^>]*>\s*<\/span\s*>\s*<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/i)?.[1];
  const localized = heading && decodeTitle(heading.replace(/<[^>]*>/gu, '')).trim();
  return localized && han.test(localized) ? localized : title;
}

async function fetchName(site, lang, path, force) {
  const target = entryUrl(site, lang, path);
  if (!target) return null;
  const cached = pageNames.get(target);
  if (!force && cached && Date.now() < cached.expires) return cached.result;
  if (titleRequests.has(target)) return titleRequests.get(target);
  const pending = (async () => {
    try {
      const stopAt = lang === 'us' ? titleEnd : text => han.test(remoteEntryName(text, lang)) || bodyEnd.test(text);
      const { text, url } = await request(target, 'text', force, stopAt, 12_000, 'low');
      const located = parseEntryUrl(url);
      if (located?.site !== site || located.lang !== lang) return null;
      const name = remoteEntryName(text, lang);
      return name ? { name, path: located.path } : null;
    } catch {
      return null;
    }
  })();
  titleRequests.set(target, pending);
  try {
    const result = await pending;
    if (pageNames.size >= 192) pageNames.delete(pageNames.keys().next().value);
    pageNames.set(target, { result, expires: Date.now() + (result ? 30 * 60_000 : 45_000) });
    return result;
  } finally {
    titleRequests.delete(target);
  }
}

function writeStorage(update) {
  const operation = writeQueue.then(update);
  writeQueue = operation.catch(error => console.warn('更新本地设置失败', error));
  return operation;
}

async function settings() {
  const { settings: saved } = await chrome.storage.local.get('settings');
  const { showCard, cardExpanded, itemFontSize, bilingualModifiers, bilingualAffinities, ...current } = saved || {};
  return { ...DEFAULTS, ...current };
}

async function remember(site, kind, entry) {
  return writeStorage(async () => {
    if (!(await settings()).recordHistory) return;
    const key = `history:${site}:${kind}`;
    const stored = await chrome.storage.local.get(key);
    await chrome.storage.local.set({ [key]: mergeHistory(stored[key] || [], entry) });
  });
}

async function resolveEntry(page, message, recordVisit) {
  const { site, path, lang } = page;
  const label = titleName(typeof message.title === 'string' ? message.title.slice(0, 300) : '');
  const hint = headerUrl(message.header, site);
  const refreshed = message.force ? await loadCatalog(site, hint, { force: true }) : null;
  const cached = refreshed ? refreshed.data : await readCatalog(site);
  const stored = cached?.index ? findEntry(cached.index, path) : findEntryInRows(cached?.rows, path);
  const names = { ...stored?.names };
  const paths = { ...stored?.paths, [lang]: path };
  if (label && (!names[lang] || (lang !== 'us' && han.test(label) && !han.test(names[lang])))) names[lang] = label;
  if (!stored && !label) return null;
  const entry = { path: stored?.path || path, lang, names, paths, descriptions: stored?.descriptions || {} };
  if (recordVisit) {
    await remember(site, 'visits', entry);
    return { entry };
  }
  const nameKey = name => entryKey(name).replace(/[\s_]+/gu, ' ').trim();
  const englishKey = nameKey(names.us || path);
  const missing = LANGS.filter(locale => !names[locale] ||
    (locale !== 'us' && !han.test(names[locale]) && nameKey(names[locale]) === englishKey));
  if (message.cachedOnly) {
    for (const locale of missing) delete names[locale];
    return { entry, missingNames: !!missing.length };
  }
  await Promise.all(missing.map(async locale => {
    const matched = await fetchName(site, locale, path, message.force === true);
    if (matched) {
      names[locale] = matched.name;
      paths[locale] = matched.path;
    }
  }));
  return { entry, warning: refreshed?.warning || '' };
}

async function handle(message, sender) {
  if (message.type === 'bilingual-entry') {
    const source = parseEntryUrl(message.target);
    if (sender.frameId !== 0 || !siteFromUrl(sender.url) || !source || source.lang === 'us') return {};
    const target = entryUrl(source.site, 'us', source.path);
    const direct = nativeHoverUrl(message.hoverUrl, message.target);
    if (direct) {
      const hover = new URL(direct);
      // The site's query URL identifies the same variant across languages.
      if (hover.host === SITES[source.site].host) {
        hover.pathname = '/us/hover';
        const page = await previewResponse(hover.href, popupEnd).catch(() => null);
        if (page && nativeHoverUrl(page.url, target)) {
          return { text: page.text, deferred: hover.searchParams.get('t') === 'deferred' };
        }
      }
    }
    const includeVariants = message.includeVariants === true;
    const page = await previewResponse(target, includeVariants ? bodyEnd : popupEnd, includeVariants);
    const result = parseEntryUrl(page.url);
    return result?.site === source.site && result.lang === 'us' &&
      entryKey(result.path) === entryKey(source.path) ? { text: page.text } : {};
  }
  if (message.type === 'page-entry') {
    const page = parseEntryUrl(sender.url);
    if (page && sender.frameId === 0) await resolveEntry(page, { title: message.title }, true);
    return {};
  }

  if (sender.url !== chrome.runtime.getURL('sidepanel.html') || !sender.frameId ||
      sender.tab?.id == null || !siteFromUrl(sender.tab.url)) throw new Error('消息来源无效');
  if (message.type === 'panel-context' || message.type === 'close-panel') {
    const type = message.type === 'close-panel' ? 'close-page-panel' : 'db-page-context';
    return chrome.tabs.sendMessage(sender.tab.id, { type }, { frameId: 0 });
  }
  if (message.type === 'settings') {
    return writeStorage(async () => {
      const current = await settings();
      for (const key of Object.keys(DEFAULTS)) {
        if (typeof DEFAULTS[key] === 'boolean' && typeof message.patch?.[key] === 'boolean') {
          current[key] = message.patch[key];
        }
      }
      if (Object.hasOwn(SITES, message.patch?.site)) current.site = message.patch.site;
      if (FONT_SIZES.includes(message.patch?.fontSize)) current.fontSize = message.patch.fontSize;
      if (typeof message.patch?.league === 'string' && Object.hasOwn(SITES, message.site)) {
        current[`league:${message.site}`] = message.patch.league.trim().slice(0, 80);
      }
      await chrome.storage.local.set({ settings: current });
      return { settings: current };
    });
  }
  if (message.type === 'current') {
    const page = parseEntryUrl(message.url);
    return page ? await resolveEntry(page, message, false) || { entry: null } : { entry: null };
  }
  const { site } = message;
  if (!Object.hasOwn(SITES, site)) throw new Error('数据库无效');
  if (message.type === 'status') return { status: status(await readCatalog(site)) };
  if (message.type === 'preview-home') {
    const url = entryUrl(site, message.lang);
    if (!url) throw new Error('数据库链接无效');
    return previewResponse(url);
  }
  if (message.type === 'skill-hover-source' || message.type === 'show-native-skill') {
    const target = message.path && entryUrl(site, message.lang, message.path);
    if (!target) return {};
    const sameSite = site === siteFromUrl(sender.tab.url);
    if (message.type === 'skill-hover-source') {
      if (!sameSite) return {};
      return chrome.tabs.sendMessage(sender.tab.id, { type: 'db-skill-hover-link', target }, { frameId: 0 });
    }
    const hoverUrl = sameSite ? nativeHoverUrl(message.hoverUrl, target) : null;
    const markup = typeof message.markup === 'string' && message.markup.length <= 150_000 ? message.markup : '';
    if (!hoverUrl && !markup) return {};
    return chrome.tabs.sendMessage(sender.tab.id, {
      type: 'db-show-native-skill', target, hoverUrl, markup, id: message.id, anchor: message.anchor,
    }, { frameId: 0 });
  }
  if (message.type === 'preview-entry' || message.type === 'preview-hover-fragment') {
    const { lang, path } = message;
    const target = path && entryUrl(site, lang, path);
    if (!target) throw new Error('技能链接无效');
    if (message.type === 'preview-hover-fragment') {
      const hover = nativeHoverUrl(message.hoverUrl, target);
      if (!hover) throw new Error('预览链接无效');
      const page = await previewResponse(hover, popupEnd);
      return nativeHoverUrl(page.url, target) ? { text: page.text, url: target } : { text: '', url: target };
    }
    const page = await previewResponse(target, popupEnd);
    const parsed = parseEntryUrl(page.url);
    return parsed?.site === site && parsed.lang === lang ? page : { text: '', url: target };
  }
  if (message.type === 'search' || message.type === 'refresh') {
    const force = message.type === 'refresh';
    const { data, warning, refreshPending } = await loadCatalog(site, headerUrl(message.header, site), {
      force,
      useCached: !force && !message.waitForUpdate,
    });
    const query = typeof message.query === 'string' ? message.query.slice(0, 160) : '';
    const results = data && query ? fuzzySearchCatalog(catalogIndex(data), query) : [];
    return { status: status(data), warning, results, refreshPending };
  }
  if (message.type === 'set-favorite') {
    const { path, names, paths, descriptions, lang } = message.entry || {};
    if (!path || !entryUrl(site, 'us', path) || typeof message.selected !== 'boolean') {
      throw new Error('收藏词条无效');
    }
    const key = favoriteStorageKey(site);
    const entry = { path, names, paths, descriptions };
    if (LANGS.includes(lang)) entry.lang = lang;
    return writeStorage(async () => {
      const stored = await chrome.storage.local.get(key);
      const items = stored[key] || [];
      const updated = updateFavorites(items, entry, message.selected);
      if (updated !== items) await chrome.storage.local.set({ [key]: updated });
      return {};
    });
  }
  if (message.type === 'history-delete' || message.type === 'history-clear') {
    const kind = message.kind === 'recent' ? 'recent' : 'visits';
    const key = `history:${site}:${kind}`;
    await writeStorage(async () => {
      const stored = await chrome.storage.local.get(key);
      const items = message.type === 'history-clear' ? [] : (stored[key] || []).filter(item => item.path !== message.path);
      await chrome.storage.local.set({ [key]: items });
    });
    return {};
  }
  if (message.type === 'record-search') {
    const { entry, lang } = message;
    if (entry?.path && LANGS.includes(lang)) await remember(site, 'recent', { ...entry, lang });
    return {};
  }
  if (message.type === 'open-entry') {
    const { lang, path } = message;
    const row = message.entry;
    const url = entryUrl(site, lang, row?.paths?.[lang] || path);
    if (!url || !path) throw new Error('词条链接无效');
    await chrome.tabs.create({ url, active: true });
    if (message.kind === 'search') await remember(site, 'recent', { ...row, path, lang });
    return {};
  }
  throw new Error('未知操作');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;
  void (async () => {
    try {
      sendResponse(await handle(message, sender));
    } catch (error) {
      sendResponse({ error: error.message });
    }
  })();
  return true;
});

chrome.action.onClicked.addListener(async tab => {
  if (tab.id == null || !siteFromUrl(tab.url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle-page-panel' }, { frameId: 0 });
    await chrome.action.setTitle({ tabId: tab.id, title: '展开或收起网页内三语索引' });
  } catch {
    await chrome.action.setTitle({ tabId: tab.id, title: '刷新编年史网页以载入三语索引' }).catch(console.warn);
  }
});
