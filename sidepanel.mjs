import { DEFAULTS, FONT_SIZES, LANGS, LANGUAGE, SITES, parseEntryUrl, siteFromUrl, entryUrl, tradeUrl,
  entryKey, favoriteStorageKey } from './core.mjs';
import { parseSkillPreview, parseNativePreview, previewCategory, skillLinkKey, nativeHoverUrl, indexNativeHovers } from './skill-preview.mjs';

const $ = selector => document.querySelector(selector);
const buttons = selector => [...document.querySelectorAll(selector)];
const icons = {
  search: '<circle cx="10.5" cy="10.5" r="5.75"/><path d="m15 15 4.2 4.2"/>',
  history: '<path d="M5 9a7.5 7.5 0 1 1 .3 6M5 5v4h4m3-1v4l2.6 1.5"/>',
  settings: '<path d="M4 7h16M4 12h16M4 17h16M8 4.8v4.4m8 .6v4.4m-5 .6v4.4"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m6 0v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="1.5"/><path d="M15 8V5a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2"/>',
  star: '<path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-.9L12 3Z"/>',
  trash: '<path d="M4 7h16m-10 0V4h4v3m4 0-1 13H7L6 7m4 4v5m4-5v5"/>',
};
const localeCodes = { cn: 'zh-CN', tw: 'zh-TW', us: 'en' };
const shortLanguage = { cn: '简', tw: '繁', us: 'EN' };
const queryInput = $('#query');
const fontSizeSelect = $('#font-size');
const state = { site: 'poe2', view: 'search', kind: 'visits', settings: { ...DEFAULTS }, page: null, source: null,
  current: null, currentPending: false, status: {}, searches: {}, refreshing: new Set(), historyExpanded: false };
const favorites = Object.fromEntries(Object.keys(SITES).map(site => [site, new Map()]));
const RECENT_PREVIEW_COUNT = 4;
const FAVORITE_PREVIEW_COUNT = 3;
let searchToken = 0;
let contextToken = 0;
let historyToken = 0;
let searchTimer;
let toastTimer;
let previewHover;
let previewTimer;
let previewSequence = 0;
const previewCache = new Map();
const nativeHoverIndexes = new Map();
const warmingIndexes = new Set();

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

function drawIcon(target, name) {
  target.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

function iconButton(label, icon, action) {
  const button = element('button', 'icon-button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  drawIcon(button, icon);
  button.addEventListener('click', action);
  return button;
}

function makeLink(url, className, label) {
  const link = element('a', className, label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

async function call(type, fields = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...fields });
  if (!response || response.error) throw new Error(response?.error || '扩展暂时无法响应');
  return response;
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    notify(`已复制 ${text}`);
  } catch {
    notify('复制失败，可选中文字手动复制');
  }
}

function shortDate(timestamp) {
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false }).format(timestamp);
}

function localeLink(entry, site, lang, origin, className, label) {
  const path = entry.paths?.[lang] || entry.path;
  const link = makeLink(entryUrl(site, lang, path), className, label);
  link.title = entry.names[lang] ? `打开${LANGUAGE[lang]}：${entry.names[lang]}` : `打开${LANGUAGE[lang]}页面`;
  link.setAttribute('aria-label', link.title);
  link.addEventListener('click', async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      if (origin === 'search') void call('record-search', { site, entry, lang }).catch(console.warn);
      return;
    }
    event.preventDefault();
    try {
      await call('open-entry', { site, path: entry.path, entry, lang, kind: origin });
    } catch {
      notify('打开词条失败，请再试一次');
    }
  });
  if (origin === 'search') link.addEventListener('auxclick', event => {
    if (event.button === 1) void call('record-search', { site, entry, lang }).catch(console.warn);
  });
  return link;
}

function empty(title, detail) {
  const message = element('div', 'empty');
  message.append(element('strong', '', title), element('p', '', detail));
  return message;
}

function primaryName(entry) {
  return entry.names.cn || entry.names.tw || entry.names.us || entry.path.replaceAll('_', ' ');
}

function postPreview(action, fields = {}) {
  if (!state.source?.url) return;
  window.parent.postMessage({ type: 'poedb-skill-preview', action, ...fields }, new URL(state.source.url).origin);
}

function stopPreview(action = 'dismiss') {
  if (!previewHover) return false;
  const { id } = previewHover;
  previewHover = null;
  clearTimeout(previewTimer);
  postPreview(action, { id });
  return true;
}

async function homepageHoverIndex(site, lang) {
  const key = `${site}:${lang}`;
  if (!nativeHoverIndexes.has(key)) {
    const pending = (async () => {
      const page = await call('preview-home', { site, lang });
      return indexNativeHovers(page.text, page.url);
    })();
    nativeHoverIndexes.set(key, pending);
  }
  try {
    return await nativeHoverIndexes.get(key);
  } catch {
    nativeHoverIndexes.delete(key);
    return new Map();
  }
}

async function findNativeHover(site, lang, path) {
  if (site !== state.source?.site) return null;
  const target = entryUrl(site, lang, path);
  if (!target) return null;
  const source = await call('skill-hover-source', { site, lang, path }).catch(() => ({}));
  return nativeHoverUrl(source.value, target);
}

async function loadPreview(site, lang, path) {
  const url = entryUrl(site, lang, path);
  if (!url) return null;
  if (!previewCache.has(url)) {
    if (previewCache.size >= 32) previewCache.delete(previewCache.keys().next().value);
    const pending = (async () => {
      const page = await call('preview-entry', { site, lang, path });
      return { page, markup: parseNativePreview(page.text, page.url) };
    })();
    previewCache.set(url, pending);
  }
  try {
    return await previewCache.get(url);
  } catch (error) {
    previewCache.delete(url);
    throw error;
  }
}

function bindSkillPreview(target, entry, site, lang) {
  const category = previewCategory(entry);
  if (category === 'other') return;
  if (category !== 'unknown') target.dataset.skillPreview = '';
  const start = () => {
    if (previewHover?.target === target) return;
    stopPreview();
    const hover = { target, id: ++previewSequence };
    previewHover = hover;
    previewTimer = setTimeout(async () => {
      const stillHovered = () => previewHover === hover && target.isConnected;
      if (!stillHovered()) return;
      const id = hover.id;
      postPreview('activate', { id });
      const anchor = target.getBoundingClientRect().top;
      const name = entry.names[lang] || primaryName(entry);
      const path = entry.paths?.[lang] || entry.path;
      const loader = setTimeout(() => {
        if (category !== 'unknown' && stillHovered()) postPreview('loading', { id, anchor, name });
      }, 140);
      const showNative = async payload => {
        if ((!payload.hoverUrl && !payload.markup) || !stillHovered()) return false;
        clearTimeout(loader);
        const result = await call('show-native-skill', { site, lang, path, id, anchor, ...payload }).catch(() => ({}));
        return result.shown === true;
      };
      try {
        const direct = await findNativeHover(site, lang, path);
        if (!stillHovered()) return;
        let detail;
        const readDetail = () => detail ??= loadPreview(site, lang, path).catch(() => null);
        if (direct) {
          const preload = setTimeout(() => {
            if (stillHovered()) void readDetail();
          }, 500);
          try {
            if (await showNative({ hoverUrl: direct }) || !stillHovered()) return;
          } finally {
            clearTimeout(preload);
          }
        }
        let result = await readDetail();
        if (!stillHovered()) return;
        if (!result?.markup && category !== 'unknown') {
          const entryPage = entryUrl(site, lang, path);
          const index = await homepageHoverIndex(site, lang);
          const hoverUrl = nativeHoverUrl(index.get(skillLinkKey(entryPage)), entryPage);
          if (hoverUrl && hoverUrl !== direct && stillHovered()) {
            if (site === state.source?.site) {
              if (await showNative({ hoverUrl }) || !stillHovered()) return;
            } else {
              const page = await call('preview-hover-fragment', { site, lang, path, hoverUrl }).catch(() => null);
              if (page?.text) result = { page, markup: parseNativePreview(page.text, page.url) };
            }
          }
        }
        if (await showNative({ markup: result?.markup }) || !stillHovered()) return;
        const preview = result?.page && parseSkillPreview(result.page.text, result.page.url);
        if (preview) postPreview('show', { id, anchor, preview });
        else if (category !== 'unknown') postPreview('unavailable', { id, anchor, name });
      } catch {
        if (category !== 'unknown' && stillHovered()) postPreview('unavailable', { id, anchor, name });
      } finally {
        clearTimeout(loader);
      }
    }, 130);
  };
  target.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') start(); });
  target.addEventListener('focus', () => { if (target.matches(':focus-visible')) start(); });
  target.addEventListener('pointerleave', () => {
    if (previewHover?.target === target && !target.matches(':focus-visible')) stopPreview('leave');
  });
  target.addEventListener('blur', () => {
    if (previewHover?.target === target && !target.matches(':hover')) stopPreview('leave');
  });
  target.addEventListener('click', () => { if (previewHover?.target === target) stopPreview(); });
}

function updateFavoriteButton(button) {
  const { favoriteSite, favoriteKey, favoriteName } = button.dataset;
  const selected = favorites[favoriteSite].has(favoriteKey);
  const label = `${selected ? '取消收藏' : '收藏'} ${favoriteName}`;
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-label', label);
  button.title = label;
}

function favoriteButton(entry, site) {
  const key = entryKey(entry.path);
  const name = primaryName(entry);
  const button = iconButton('', 'star', async () => {
    const selected = !favorites[site].has(key);
    button.disabled = true;
    try {
      await call('set-favorite', { site, entry, selected });
      notify(selected ? `已收藏 ${name}` : `已取消收藏 ${name}`);
    } catch {
      notify('收藏更新失败，请再试一次');
    } finally {
      button.disabled = false;
    }
  });
  button.classList.add('favorite-toggle');
  Object.assign(button.dataset, { favoriteSite: site, favoriteKey: key, favoriteName: name });
  updateFavoriteButton(button);
  return button;
}

function row(entry, site, origin, remove = null) {
  const article = element('article', 'entry');
  const main = element('div', 'entry-main');
  const primary = primaryName(entry);
  const description = entry.descriptions?.cn || entry.descriptions?.tw || entry.descriptions?.us;
  const otherNames = [...new Set(LANGS.map(lang => entry.names[lang]).filter(name => name && name !== primary))];
  const secondary = entry.at ? [...otherNames, shortDate(entry.at)] : [...otherNames, description].filter(Boolean);
  const title = element('strong');
  const preferred = entry.names[entry.lang] ? entry.lang : LANGS.find(lang => entry.names[lang]);
  if (origin === 'favorite' && preferred) title.append(localeLink(entry, site, preferred, origin, 'entry-title', primary));
  else title.textContent = primary;
  if (preferred) bindSkillPreview(title.firstElementChild || title, entry, site, preferred);
  main.append(title);
  if (secondary.length) main.append(element('small', '', secondary.join(' · ')));
  const actions = element('div', 'entry-actions');
  for (const lang of LANGS) {
    if (entry.names[lang] || entry.at) actions.append(localeLink(entry, site, lang, origin, 'locale-link', LANGUAGE[lang]));
  }
  actions.append(favoriteButton(entry, site));
  if (remove) actions.append(iconButton(`删除 ${primary}`, 'trash', remove));
  article.append(main, actions);
  return article;
}

function resultCard(entry, site) {
  const card = element('article', 'result-card');
  const heading = element('header', 'result-heading');
  const meta = element('div', 'result-meta');
  const category = entry.descriptions?.cn || entry.descriptions?.tw || entry.descriptions?.us;
  if (category) meta.append(element('span', 'result-category', category));
  meta.append(favoriteButton(entry, site));
  heading.append(element('h3', '', primaryName(entry)), meta);
  card.append(heading);

  for (const lang of LANGS) {
    const item = element('div', 'result-row');
    const tag = element('span', 'result-language', shortLanguage[lang]);
    tag.dataset.language = lang;
    tag.title = LANGUAGE[lang];
    item.append(tag);
    const name = entry.names[lang];
    if (!name) {
      item.append(element('span', 'result-name missing', '暂无名称'));
    } else {
      const label = element('span', 'result-name', name);
      label.lang = localeCodes[lang];
      const copyButton = element('button', 'text-button result-copy', '复制');
      copyButton.type = 'button';
      copyButton.setAttribute('aria-label', `复制${LANGUAGE[lang]}名称：${name}`);
      copyButton.addEventListener('click', () => void copy(name));
      const link = localeLink(entry, site, lang, 'search', 'text-button result-open', '跳转');
      link.setAttribute('aria-label', `跳转至${LANGUAGE[lang]}词条：${name}`);
      bindSkillPreview(label, entry, site, lang);
      bindSkillPreview(link, entry, site, lang);
      item.append(label, copyButton, link);
    }
    card.append(item);
  }
  return card;
}

function renderCurrent() {
  const section = $('#current-section');
  const target = $('#comparison');
  section.hidden = !state.page || state.page.site !== state.site || !!queryInput.value.trim();
  if (section.hidden) return;
  $('#current-source').textContent = SITES[state.page.site].name;
  const favoriteTarget = $('#current-favorite');
  favoriteTarget.replaceChildren();
  if (!state.current) {
    target.replaceChildren(empty('正在读取名称', '将从三种语言的词条页面核对名称。'));
    return;
  }
  const group = document.createDocumentFragment();
  const entry = state.current;
  favoriteTarget.append(favoriteButton(entry, state.site));
  for (const lang of LANGS) {
    const item = element('div', 'locale-row');
    const name = entry.names[lang];
    item.append(element('span', 'locale-tag', LANGUAGE[lang]));
    if (name) {
      const link = localeLink(entry, state.site, lang, 'current', 'locale-name', name);
      link.lang = localeCodes[lang];
      bindSkillPreview(link, entry, state.site, lang);
      if (lang === state.page.lang) link.setAttribute('aria-current', 'true');
      item.append(link, iconButton(`复制${LANGUAGE[lang]}名称`, 'copy', () => void copy(name)));
    } else {
      item.append(element('span', 'empty-name', state.currentPending ? '读取中…' : '暂无名称'));
    }
    group.append(item);
  }
  const trade = element('div', 'trade-links');
  const league = state.settings[`league:${state.site}`];
  for (const [lang, label] of Object.entries({ cn: '国服市集', tw: '台服市集', us: '国际服市集' })) {
    const url = tradeUrl(state.site, lang, entry.names.us, league);
    if (!url) continue;
    const link = makeLink(url, 'chip', label);
    if (entry.names[lang]) {
      link.title = `复制 ${entry.names[lang]} 并打开${label}`;
      link.addEventListener('click', () => void copy(entry.names[lang]));
    }
    const icon = element('span');
    drawIcon(icon, 'external');
    link.append(icon);
    trade.append(link);
  }
  group.append(trade);
  target.replaceChildren(group);
}

function renderStatus() {
  const data = state.status[state.site];
  const loading = state.refreshing.has(state.site);
  const status = $('#data-status');
  const detail = $('#index-detail');
  const languages = data?.languages || [];
  const stateName = loading ? 'loading' : languages.length === 3 && !data.stale ? 'ready' : languages.length ? 'partial' : '';
  status.dataset.state = stateName;
  if (loading) status.textContent = '正在更新索引…';
  else if (!languages.length) status.textContent = '索引未加载';
  else if (data.stale) status.textContent = '使用旧索引';
  else {
    const available = languages.map(lang => LANGUAGE[lang]).join(' / ');
    status.textContent = data.count ? `${available} · ${data.count.toLocaleString('zh-CN')} 条` : available;
  }
  detail.textContent = data?.updatedAt ? `索引更新时间 ${shortDate(data.updatedAt)} · ${languages.length}/3 语种` : '使用搜索框时加载三语索引';
  $('#refresh').disabled = loading;
  $('#refresh').textContent = loading ? '更新中…' : '更新索引';
}

function setView(view) {
  stopPreview();
  state.view = view;
  for (const id of ['search', 'history', 'settings']) $(`#${id}-view`).hidden = view !== id;
  for (const button of buttons('[data-view]')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('#settings-button').setAttribute('aria-pressed', String(view === 'settings'));
  if (view === 'history') {
    void renderHistory();
    renderFavorites();
  }
  if (view === 'search') {
    renderCurrent();
    void renderCatalog();
  }
}

async function readItems(site, kind) {
  const key = `history:${site}:${kind}`;
  return (await chrome.storage.local.get(key))[key] || [];
}

function showNotice(text, retry = false) {
  const notice = $('#catalog-message');
  notice.replaceChildren(text);
  notice.hidden = !text;
  if (retry) {
    const button = element('button', 'text-button', '重试');
    button.type = 'button';
    button.addEventListener('click', () => void refresh());
    notice.append(' ', button);
  }
}

async function renderCatalog(keepResults = false) {
  const site = state.site;
  const query = queryInput.value.trim();
  const list = $('#catalog');
  list.classList.toggle('search-results', !!query);
  $('#clear-query').hidden = !queryInput.value;
  $('#search-shortcut').hidden = !!queryInput.value;
  $('#catalog-heading').textContent = query ? '搜索结果' : '最近打开';
  $('#result-count').textContent = '';
  showNotice('');
  renderFavoritePreview();
  if (!query) {
    const items = await readItems(site, 'recent');
    if (site !== state.site || queryInput.value.trim()) return;
    if (items.length) {
      list.replaceChildren(...items.slice(0, 8).map(item => row(item, site, 'recent')));
      return;
    }
    const view = empty('还没有搜索记录', '试试这些词条');
    const samples = element('div', 'chip-list');
    for (const sample of ['火球', '神圣石', 'Chaos Orb']) {
      const button = element('button', 'chip', sample);
      button.type = 'button';
      button.addEventListener('click', () => {
        queryInput.value = sample;
        queryInput.focus();
        queueSearch(0);
      });
      samples.append(button);
    }
    view.append(samples);
    list.replaceChildren(view);
    return;
  }
  const result = state.searches[site];
  if (result?.query !== query) {
    list.replaceChildren();
    showNotice('正在搜索词条…');
    return;
  }
  if (result.refreshPending) showNotice('正在更新索引…');
  else if (result.warning) showNotice(result.warning, true);
  const items = result.results;
  $('#result-count').textContent = items.length ? `显示 ${items.length} 条` : '';
  if (keepResults) return;
  if (previewHover && list.contains(previewHover.target)) stopPreview();
  list.replaceChildren(...items.map(item => resultCard(item, site)));
  if (!items.length && result.status.count && !result.refreshPending) {
    list.append(empty('暂无匹配词条', '试试拼音、其他语种或更短的关键词。'));
  }
}

async function renderHistory() {
  const id = ++historyToken;
  const { site, kind } = state;
  const items = await readItems(site, kind);
  if (id !== historyToken || state.view !== 'history') return;
  $('#clear-history').disabled = items.length === 0;
  const more = $('#history-more');
  more.hidden = items.length <= RECENT_PREVIEW_COUNT;
  more.setAttribute('aria-expanded', String(state.historyExpanded));
  more.textContent = state.historyExpanded ? '收起记录' : `查看全部 ${items.length} 条`;
  const visibleItems = state.historyExpanded ? items : items.slice(0, RECENT_PREVIEW_COUNT);
  const target = $('#history');
  target.replaceChildren(...visibleItems.map(entry => row(entry, site, 'history', async () => {
    try {
      await call('history-delete', { site, kind, path: entry.path });
      notify('已删除这条记录');
    } catch {
      notify('删除失败，请再试一次');
    }
  })));
  if (!items.length) {
    const tip = !state.settings.recordHistory ? '可以在设置中开启记录。' :
      kind === 'visits' ? '被访问的数据库词条会显示在这里。' : '从搜索结果打开的词条会显示在这里。';
    target.append(empty('暂无记录', tip));
  }
}

function renderFavoritePreview() {
  const section = $('#favorite-preview');
  const site = state.site;
  section.hidden = !!queryInput.value.trim() || !favorites[site].size;
  const target = $('#favorite-preview-list');
  const hadFocus = target.contains(document.activeElement);
  if (previewHover && target.contains(previewHover.target)) stopPreview();
  const saved = section.hidden ? [] : [...favorites[site].values()].slice(0, FAVORITE_PREVIEW_COUNT);
  target.replaceChildren(...saved.map(entry => row(entry, site, 'favorite')));
  if (hadFocus) (section.hidden ? queryInput : $('#favorite-preview-heading')).focus({ preventScroll: true });
}

function renderFavorites() {
  const target = $('#favorites');
  const hadFocus = target.contains(document.activeElement);
  const saved = [...favorites[state.site].values()];
  target.replaceChildren(...saved.map(entry => row(entry, state.site, 'favorite')));
  if (!saved.length) target.append(empty('暂无收藏', '点击词条旁的星标即可收藏。'));
  if (hadFocus) $('#favorites-heading').focus({ preventScroll: true });
}

function loadFavorites(site, items = []) {
  favorites[site] = new Map(items.map(item => [entryKey(item.path), item]));
}

function applySettings() {
  for (const input of buttons('[data-setting]')) input.checked = !!state.settings[input.dataset.setting];
  const fontSize = FONT_SIZES.includes(state.settings.fontSize) ? state.settings.fontSize : DEFAULTS.fontSize;
  fontSizeSelect.value = fontSize;
  document.documentElement.style.fontSize = `${fontSize}px`;
  $('#league').value = state.settings[`league:${state.site}`] || '';
  $('#league-game').textContent = state.site === 'poe2' ? 'PoE 2' : 'PoE 1';
}

async function updateSettings(patch, site = state.site) {
  try {
    const response = await call('settings', { patch, site });
    state.settings = response.settings;
    applySettings();
    return true;
  } catch {
    applySettings();
    notify('设置保存失败，请再试一次');
    return false;
  }
}

async function syncStatus(site) {
  if (state.status[site]) return;
  try {
    const response = await call('status', { site });
    state.status[site] ??= response.status;
    renderStatus();
  } catch {
    notify('无法读取索引状态');
  }
}

function selectSite(site, persist = false) {
  stopPreview();
  const changed = state.site !== site;
  state.site = site;
  if (changed) state.historyExpanded = false;
  for (const button of buttons('[data-site]')) button.setAttribute('aria-pressed', String(button.dataset.site === site));
  const database = $('#database-link');
  database.href = entryUrl(site, 'cn');
  database.firstElementChild.textContent = SITES[site].name;
  applySettings();
  renderStatus();
  renderCurrent();
  void syncStatus(site);
  if (state.view === 'history') {
    void renderHistory();
    renderFavorites();
  }
  if (changed && queryInput.value.trim()) queueSearch(0);
  else if (state.view === 'search') void renderCatalog();
  if (persist) void updateSettings({ site });
}

function queueSearch(delay = 180) {
  stopPreview();
  clearTimeout(searchTimer);
  const id = ++searchToken;
  void renderCatalog();
  renderCurrent();
  if (queryInput.value.trim()) searchTimer = setTimeout(() => void search(id), delay);
}

function searchContext(site) {
  return { site, header: state.source?.site === site ? state.source.header : undefined };
}

async function warmSearch() {
  const { site, source } = state;
  const status = state.status[site];
  if (!source || warmingIndexes.has(site) || (status?.languages?.length === LANGS.length && !status.stale)) return;
  warmingIndexes.add(site);
  try {
    const response = await call('search', { ...searchContext(site), waitForUpdate: true });
    state.status[site] = response.status;
    renderStatus();
  } catch {
    // A failed warm-up can be retried by the actual search.
  } finally {
    warmingIndexes.delete(site);
  }
}

async function search(id) {
  const { site } = state;
  const query = queryInput.value.trim();
  if (!query) return;
  const request = { ...searchContext(site), query };
  const publish = response => {
    const previous = state.searches[site];
    const keepResults = previous?.query === query && !!previous.results.length &&
      JSON.stringify(previous.results) === JSON.stringify(response.results);
    state.status[site] = response.status;
    state.searches[site] = { ...response, query };
    renderStatus();
    void renderCatalog(keepResults);
  };
  let response;
  try {
    response = await call('search', request);
    if (id !== searchToken) return;
    if (response.refreshPending) {
      publish(response);
      response = await call('search', { ...request, waitForUpdate: true });
    }
  } catch {
    response = response
      ? { ...response, refreshPending: false, warning: '索引更新失败，正在使用缓存' }
      : { warning: '搜索失败，请重试', results: [], status: state.status[site] || { count: 0 } };
  }
  if (id === searchToken) publish(response);
}

async function refresh() {
  const { site } = state;
  if (state.refreshing.has(site)) return;
  const query = queryInput.value.trim();
  state.refreshing.add(site);
  renderStatus();
  try {
    const response = await call('refresh', { site, query, header: state.source?.site === site ? state.source.header : undefined });
    state.status[site] = response.status;
    if (site === state.site) {
      if (query && query === queryInput.value.trim()) {
        state.searches[site] = { ...response, query };
        void renderCatalog();
      }
      notify(response.warning || '索引已更新');
      if (state.page?.site === site) void syncPage().catch(console.warn);
    }
  } catch {
    notify('更新索引失败，请再试一次');
  } finally {
    state.refreshing.delete(site);
    renderStatus();
  }
}

async function syncPage(follow = false) {
  const id = ++contextToken;
  const context = await call('panel-context');
  if (id !== contextToken) return;
  const site = siteFromUrl(context.url);
  const page = parseEntryUrl(context.url);
  state.source = { site, url: context.url, header: context.header };
  state.page = page;
  state.current = null;
  state.currentPending = !!page;
  if (site && follow && state.settings.followSite && site !== state.site) selectSite(site);
  renderCurrent();
  if (!page) return;

  try {
    const { entry, missingNames } = await call('current', { ...context, cachedOnly: true });
    if (id !== contextToken) return;
    state.current = entry;
    state.currentPending = !!missingNames;
    if (!entry) state.page = null;
    renderCurrent();
    if (!missingNames) return;
    const completed = await call('current', context);
    if (id !== contextToken) return;
    if (completed.entry) state.current = completed.entry;
  } catch {
    if (id !== contextToken) return;
    if (!state.current) state.page = null;
  }
  state.currentPending = false;
  renderCurrent();
}

async function closePanel() {
  try {
    await call('close-panel');
  } catch {
    notify('无法收起侧栏，请刷新网页后重试');
  }
}

for (const target of buttons('[data-icon]')) drawIcon(target, target.dataset.icon);
for (const size of FONT_SIZES) fontSizeSelect.add(new Option(`${size} px`, size));
fontSizeSelect.addEventListener('change', () => void updateSettings({ fontSize: Number(fontSizeSelect.value) }));
for (const button of buttons('[data-site]')) button.addEventListener('click', () => selectSite(button.dataset.site, true));
for (const button of buttons('[data-view]')) button.addEventListener('click', () => setView(button.dataset.view));
for (const button of buttons('[data-kind]')) button.addEventListener('click', () => {
  state.kind = button.dataset.kind;
  state.historyExpanded = false;
  for (const item of buttons('[data-kind]')) item.setAttribute('aria-pressed', String(item === button));
  void renderHistory();
});
$('#history-more').addEventListener('click', () => {
  state.historyExpanded = !state.historyExpanded;
  void renderHistory();
});
for (const input of buttons('[data-setting]')) input.addEventListener('change', async () => {
  const saved = await updateSettings({ [input.dataset.setting]: input.checked });
  if (saved && input.dataset.setting === 'followSite' && input.checked) void syncPage(true).catch(console.warn);
});
$('#settings-button').addEventListener('click', () => setView(state.view === 'settings' ? 'search' : 'settings'));
$('#close-panel').addEventListener('click', () => void closePanel());
$('#refresh').addEventListener('click', () => void refresh());
$('#clear-query').addEventListener('click', () => {
  queryInput.value = '';
  queryInput.focus();
  queueSearch();
});
$('#league-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (await updateSettings({ league: $('#league').value })) {
    renderCurrent();
    notify('联盟已保存');
  }
});
const historyDialog = $('#confirm-history');
let pendingClear;
$('#clear-history').addEventListener('click', () => {
  pendingClear = { site: state.site, kind: state.kind };
  const label = state.kind === 'visits' ? '访问记录' : '搜索打开记录';
  $('#confirm-message').textContent = `清空 ${SITES[state.site].name} 的${label}？`;
  historyDialog.returnValue = '';
  historyDialog.showModal();
});
historyDialog.addEventListener('close', async () => {
  const target = pendingClear;
  pendingClear = null;
  if (historyDialog.returnValue !== 'clear' || !target) return;
  try {
    await call('history-clear', target);
    notify('记录已清空');
  } catch {
    notify('清空失败，请再试一次');
  }
});
queryInput.addEventListener('focus', () => void warmSearch());
queryInput.addEventListener('input', () => queueSearch());
$('.searchbox').addEventListener('submit', event => {
  event.preventDefault();
  if (queryInput.value.trim()) queueSearch(0);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !historyDialog.open) {
    event.preventDefault();
    if (stopPreview()) return;
    void closePanel();
    return;
  }
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !event.target.closest('input, textarea, [contenteditable]')) {
    event.preventDefault();
    setView('search');
    queryInput.focus();
  }
});
document.addEventListener('scroll', () => stopPreview(), { capture: true, passive: true });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) {
    state.settings = { ...DEFAULTS, ...changes.settings.newValue };
    applySettings();
  }
  for (const site of Object.keys(favorites)) {
    const change = changes[favoriteStorageKey(site)];
    if (!change) continue;
    loadFavorites(site, change.newValue);
    for (const button of buttons(`[data-favorite-site="${site}"]`)) updateFavoriteButton(button);
    if (state.site === site) {
      if (state.view === 'history') renderFavorites();
      if (state.view === 'search' && !queryInput.value.trim()) renderFavoritePreview();
    }
  }
  if (changes[`history:${state.site}:${state.kind}`] && state.view === 'history') void renderHistory();
  if (changes[`history:${state.site}:recent`] && state.view === 'search' && !queryInput.value.trim()) void renderCatalog();
});
try {
  const sites = Object.keys(favorites);
  const stored = await chrome.storage.local.get(['settings', ...sites.map(favoriteStorageKey)]);
  state.settings = { ...DEFAULTS, ...stored.settings };
  for (const site of sites) loadFavorites(site, stored[favoriteStorageKey(site)]);
  selectSite(Object.hasOwn(SITES, state.settings.site) ? state.settings.site : 'poe2');
  setView('search');
  await syncPage(true);
} catch {
  notify('初始化失败，请关闭侧栏后重新打开');
}
