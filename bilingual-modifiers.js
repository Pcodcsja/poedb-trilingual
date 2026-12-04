(() => {
  if (!/^\/(?:cn|tw)\/[^/]/u.test(location.pathname)) return;
  const canvas = document.querySelector('#ModifiersCalc #canvas');
  if (!canvas) return;

  const rowSelector = '.mod-title[data-gengroup][data-bs-target^="#collapseOne"]';
  const lineClass = 'poedb-mod-en';
  const pendingRows = new Set();
  let seen = new WeakSet();
  let idleJob;
  let observer;
  let request;
  let index;
  let displayKey;
  let enabled = false;

  function textFrom(node) {
    for (const element of node.querySelectorAll('script, style, template, iframe, object, svg')) element.remove();
    for (const br of node.querySelectorAll('br')) br.replaceWith('\n');
    return node.textContent.split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n');
  }

  function format(text, tags) {
    // Parse site markup in an inert template. Only text enters the live document.
    const template = document.createElement('template');
    template.innerHTML = text;
    const description = textFrom(template.content);
    template.innerHTML = tags.join('');
    return { text: description, tags: readTags(template.content) };
  }

  function readTags(node) {
    return [...node.querySelectorAll('.badge')].map(badge => badge.textContent.trim()).filter(Boolean);
  }

  function renderRow(row) {
    const panel = row.dataset.bsTarget.slice('#collapseOne'.length);
    const translations = index(panel);
    if (!translations.size) return;
    for (const child of row.querySelectorAll(`:scope > span:not(.float-end, .badge, .${lineClass})`)) {
      const copy = child.cloneNode(true);
      // The site's ModsView wraps the localized modifier tags in the last span.
      const badgeGroup = copy.lastElementChild;
      if (badgeGroup?.tagName !== 'SPAN') continue;
      const tags = readTags(badgeGroup);
      badgeGroup.remove();
      const translation = translations.get(displayKey(textFrom(copy), tags));
      if (!translation) continue;
      const line = document.createElement('span');
      line.className = lineClass;
      line.lang = 'en';
      line.dir = 'ltr';
      line.textContent = translation.text;
      for (const tag of translation.tags) {
        const badge = document.createElement('span');
        badge.className = 'poedb-mod-en-tag';
        badge.textContent = tag;
        line.append(' ', badge);
      }
      child.after(line);
    }
  }

  function queueRows() {
    for (const row of canvas.querySelectorAll(rowSelector)) {
      if (!seen.has(row)) pendingRows.add(row);
    }
    if (pendingRows.size && idleJob === undefined) {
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
      rendered += 1;
      if (rendered >= 16 || (!deadline.didTimeout && deadline.timeRemaining() <= 1)) break;
    }
    if (pendingRows.size) idleJob = requestIdleCallback(renderPending, { timeout: 250 });
  }

  function start() {
    observer = new MutationObserver(records => {
      const redraw = records.some(record => [...record.addedNodes].some(node =>
        node.nodeType === Node.ELEMENT_NODE && (node.matches(rowSelector) || node.querySelector(rowSelector))
      ));
      if (redraw) queueRows();
    });
    observer.observe(canvas, { childList: true, subtree: true });
    queueRows();
  }

  async function load() {
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const { extractModifierData, indexModifiers, modifierDisplayKey } =
        await import(chrome.runtime.getURL('modifier-index.mjs'));
      const source = [...document.scripts].find(script => /\bnew\s+ModsView\s*\(/u.test(script.textContent));
      const local = source && extractModifierData(source.textContent);
      if (!local || controller.signal.aborted) return;
      const url = new URL(location.href);
      url.pathname = url.pathname.replace(/^\/(?:cn|tw)\//u, '/us/');
      url.hash = '';
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok) return;
      const english = extractModifierData(await response.text());
      if (!english || request !== controller || controller.signal.aborted) return;
      index = indexModifiers(local, english, format);
      displayKey = modifierDisplayKey;
      start();
    } catch (error) {
      if (!controller.signal.aborted) console.debug('PoEDB: English modifier data unavailable', error);
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = undefined;
    }
  }

  function applySettings(settings) {
    const next = settings?.bilingualModifiers === true;
    if (next) {
      const fontSize = Number(settings.fontSize) || 15;
      canvas.style.setProperty('--poedb-mod-scale', String(fontSize / 15));
    }
    if (enabled === next) return;
    enabled = next;
    if (enabled) {
      if (index) start();
      else void load();
      return;
    }
    request?.abort();
    request = undefined;
    observer?.disconnect();
    if (idleJob !== undefined) cancelIdleCallback(idleJob);
    idleJob = undefined;
    seen = new WeakSet();
    pendingRows.clear();
    canvas.style.removeProperty('--poedb-mod-scale');
    for (const line of canvas.querySelectorAll('.' + lineClass)) line.remove();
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
