(() => {
  if (!/^\/(?:cn|tw)\/[^/]/u.test(location.pathname)) return;
  const canvas = document.querySelector('#ModifiersCalc #canvas');
  const crafted = document.querySelector('#ModifiersCalc #crafted');
  const staticSelector = '.mod-title[id^="accordion"], table.filters:has(.explicitMod, .mod-value, .ItemClasses, .fa-info-circle), ' +
    '.mutatedMods, #TradeSearch table.filters, :is(table, .flex-grow-1) :is(a.PassiveSkills, a.AlternatePassiveSkills)[href]';
  if (!canvas && !document.querySelector(staticSelector)) return;

  const rowSelector = '.mod-title[data-gengroup][data-bs-target^="#collapseOne"]';
  const modalSelector = '.modal[id^="collapseOne"]';
  const prefix = 'collapseOne';
  const lineClass = 'poedb-mod-en';
  const pendingRows = new Set();
  const pendingStatic = new Set();
  let seen = new WeakSet();
  let idleJob;
  let observer;
  let request;
  let data;
  let enabled = false;

  function addLine(parent, text, tags = [], after = null, inline = false) {
    if (!text || (after ? after.nextElementSibling?.classList.contains(lineClass) : parent.querySelector(':scope > .' + lineClass))) return;
    const line = document.createElement('span');
    line.className = lineClass;
    if (inline) line.classList.add('poedb-mod-inline');
    line.lang = 'en';
    line.dir = 'ltr';
    line.textContent = text;
    for (const tag of tags) {
      const badge = document.createElement('span');
      badge.className = 'poedb-mod-en-tag';
      badge.textContent = tag;
      line.append(' ', badge);
    }
    if (after) after.after(line);
    else parent.append(line);
  }

  function addTranslation(node, display, translation, after = null, inline = false) {
    if (display.text !== translation.text || display.tags.join('\n') !== translation.tags.join('\n')) {
      addLine(node, translation.text, translation.tags, after, inline);
    }
  }

  function renderRow(row) {
    const panel = row.dataset.bsTarget.slice(prefix.length + 1);
    const translations = data.index.panel(panel).summary;
    if (!translations.size) return;
    for (const child of row.querySelectorAll(`:scope > span:not(.float-end, .badge, .${lineClass})`)) {
      const display = data.markup.modifierDisplay(child);
      const translation = translations.get(data.displayKey(display.text, display.tags));
      if (translation) addTranslation(row, display, translation, child);
    }
  }

  function renderTierPopup(modal) {
    const translations = data.index.panel(modal.id.slice(prefix.length)).tiers;
    for (const row of modal.querySelectorAll('table.orig > tbody > tr')) {
      const name = row.cells[1];
      const level = row.cells[2]?.textContent.trim();
      const effect = row.cells[3]?.querySelector(':scope > .d-flex > div:first-child');
      if (!name || !level || !effect) continue;
      const display = data.markup.modifierDisplay(effect);
      const currentName = data.markup.modifierText(name.cloneNode(true));
      const translation = translations.get(data.tierKey(display.text, display.tags, currentName, level));
      if (!translation) continue;
      addTranslation(effect, display, translation);
      if (currentName !== translation.name) addLine(name, translation.name);
    }
  }

  function onModal(event) {
    const modal = event.target;
    if (modal.matches(modalSelector)) renderTierPopup(modal);
  }

  function renderCrafted() {
    for (const effect of crafted.querySelectorAll(':scope > .explicitMod')) {
      const tags = effect.previousElementSibling?.querySelector('.modifier-tags')?.textContent.trim();
      if (tags === undefined) continue;
      const display = data.markup.modifierDisplay(effect);
      display.tags = tags.split(',').map(tag => tag.trim()).filter(Boolean);
      const translation = data.index.preview(data.displayKey(display.text, display.tags));
      if (translation) addTranslation(effect, display, translation);
    }
  }

  function renderStatic([local, english]) {
    addTranslation(local.parent ?? local.effect, local.display, english.display, local.after, local.inline);
    if (local.name && local.display.name !== english.display.name) addLine(local.name, english.display.name);
  }

  function start() {
    for (const pair of data.pairs) pendingStatic.add(pair);
    for (const [local, english] of data.titles) {
      const display = data.markup.modifierDisplay(local, true);
      const translation = data.markup.modifierDisplay(english, true);
      addTranslation(local, display, translation);
    }
    if (canvas && data.index) {
      canvas.addEventListener('show.bs.modal', onModal);
      for (const modal of canvas.querySelectorAll(modalSelector + '.show')) renderTierPopup(modal);
      observer = new MutationObserver(records => {
        const redraw = records.some(record => [...record.addedNodes].some(node =>
          node.nodeType === Node.ELEMENT_NODE && (node.matches(rowSelector) || node.querySelector(rowSelector))));
        if (redraw) queueRows();
        if (crafted && records.some(record => record.target === crafted)) renderCrafted();
      });
      observer.observe(canvas, { childList: true, subtree: true });
      if (crafted) {
        observer.observe(crafted, { childList: true });
        renderCrafted();
      }
      queueRows();
    }
    schedule();
  }

  function queueRows() {
    for (const row of canvas.querySelectorAll(rowSelector)) {
      if (!seen.has(row)) pendingRows.add(row);
    }
    schedule();
  }

  function schedule() {
    if ((pendingRows.size || pendingStatic.size) && idleJob === undefined) {
      idleJob = requestIdleCallback(renderPending, { timeout: 250 });
    }
  }

  function renderPending(deadline) {
    idleJob = undefined;
    let rendered = 0;
    for (const row of pendingRows) {
      pendingRows.delete(row);
      if (!canvas.contains(row)) continue;
      seen.add(row);
      renderRow(row);
      if (++rendered >= 16 || (!deadline.didTimeout && deadline.timeRemaining() <= 1)) break;
    }
    for (const pair of pendingStatic) {
      if (rendered >= 24 || (rendered && !deadline.didTimeout && deadline.timeRemaining() <= 1)) break;
      pendingStatic.delete(pair);
      if (!pair[0].effect.isConnected) continue;
      renderStatic(pair);
      rendered += 1;
    }
    schedule();
  }

  function matchGroupTitles(records, pairs) {
    const choices = new Map();
    for (const row of records) {
      if (row.title) choices.set(row.title, { total: (choices.get(row.title)?.total ?? 0) + 1, matches: [] });
    }
    for (const [local, english] of pairs) {
      if (local.title && english.title) choices.get(local.title).matches.push(english.title);
    }
    return Array.from(choices).flatMap(([title, { total, matches }]) =>
      matches.length === total && matches.every(other => other === matches[0]) ? [[title, matches[0]]] : []);
  }

  async function load() {
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const [lookup, markup] = await Promise.all(['modifier-index.mjs', 'modifier-markup.mjs']
        .map(file => import(chrome.runtime.getURL(file))));
      if (controller.signal.aborted) return;
      const staticRecords = markup.staticModifierRecords(document);
      const source = canvas && [...document.scripts].find(script => /\bnew\s+ModsView\s*\(/u.test(script.textContent));
      const local = source && lookup.extractModifierData(source.textContent);
      if (!local && !staticRecords.length) return;
      const url = new URL(location.href);
      url.pathname = url.pathname.replace(/^\/(?:cn|tw)\//u, '/us/');
      url.hash = '';
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok) return;
      const html = await response.text();
      if (request !== controller || controller.signal.aborted) return;
      const english = local && lookup.extractModifierData(html);
      let pairs = [];
      if (staticRecords.length) {
        const template = document.createElement('template');
        template.innerHTML = html;
        pairs = markup.pairModifierMarkup(staticRecords, markup.staticModifierRecords(template.content));
      }
      data = { markup, pairs, titles: matchGroupTitles(staticRecords, pairs),
        index: english && lookup.indexModifiers(local, english, markup.formatMarkup),
        displayKey: lookup.modifierDisplayKey, tierKey: lookup.modifierTierKey };
      start();
    } catch (error) {
      if (!controller.signal.aborted) console.debug('PoEDB: English modifier data unavailable', error);
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = undefined;
    }
  }

  function applySettings(settings) {
    const next = settings?.bilingual !== false;
    if (enabled === next) return;
    enabled = next;
    if (enabled) {
      if (data) start();
      else void load();
      return;
    }
    request?.abort();
    request = undefined;
    observer?.disconnect();
    canvas?.removeEventListener('show.bs.modal', onModal);
    if (idleJob !== undefined) cancelIdleCallback(idleJob);
    idleJob = undefined;
    seen = new WeakSet();
    pendingRows.clear();
    pendingStatic.clear();
    for (const line of document.querySelectorAll('.' + lineClass)) line.remove();
  }

  let settingsChanged = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    settingsChanged = true;
    applySettings(changes.settings.newValue);
  });
  chrome.storage.local.get('settings').then(({ settings }) => {
    if (!settingsChanged) applySettings(settings);
  });
})();
