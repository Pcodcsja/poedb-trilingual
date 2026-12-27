(() => {
  const defaultSettings = { fontSize: 15, recordHistory: true, bilingual: true };
  let settings = { ...defaultSettings };
  let currentPath;
  let entryIdle;
  let hoverLinks;
  let sidebar;
  let skillCard;
  let skillAnchor = 0;
  let skillCloseTimer;
  let skillPointerInside = false;
  let activeSkillHover = null;
  let nativePreview;
  let bilingualEntryModule;
  const originalTabLabels = new Map();
  let bilingualRevision = 0;
  const sidebarKey = 'poedb-language-companion:panel-open';
  const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function pageContext() {
    const header = [...document.scripts].find(script => /\/js\/poedb_header(?:\.[\w-]+)?\.js(?:[?#]|$)/i.test(script.src))?.src;
    return { url: location.href, title: currentTitle(), header };
  }

  async function call(type, fields) {
    const reply = await chrome.runtime.sendMessage({ type, ...fields });
    if (!reply || reply.error) throw new Error(reply?.error || '扩展暂时无法响应');
    return reply;
  }

  function mountSidebar() {
    const shell = make('aside');
    shell.id = 'poedb-in-page-sidebar';
    shell.setAttribute('aria-label', 'PoEDB 三语索引');
    shell.popover = 'manual';
    const shadow = shell.attachShadow({ mode: 'open' });
    const stylesheet = make('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = chrome.runtime.getURL('page-panel.css');
    const skillStyles = make('link');
    skillStyles.rel = 'stylesheet';
    skillStyles.href = chrome.runtime.getURL('skill-preview.css');
    skillStyles.addEventListener('load', positionSkillPreview, { once: true });
    const frame = make('iframe');
    frame.id = 'poedb-search-drawer';
    frame.title = 'PoEDB 三语索引侧栏';
    frame.allow = 'clipboard-write';
    frame.hidden = true;
    const launcher = make('button', 'launcher');
    launcher.type = 'button';
    launcher.title = '展开三语索引';
    launcher.setAttribute('aria-label', launcher.title);
    launcher.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M14 5v14"/></svg>';
    launcher.addEventListener('click', () => setSidebarOpen(true));
    launcher.setAttribute('aria-controls', frame.id);
    launcher.setAttribute('aria-expanded', 'false');
    skillCard = make('section', 'skill-preview');
    skillCard.setAttribute('aria-label', '词条预览');
    skillCard.hidden = true;
    keepSkillOpenOnHover(skillCard);
    shadow.append(stylesheet, skillStyles, launcher, frame, skillCard);
    document.body.append(shell);
    shell.showPopover();
    sidebar = { launcher, frame, open: false };

    let savedState = null;
    try {
      savedState = sessionStorage.getItem(sidebarKey);
    } catch {
      // With storage disabled, the page itself determines the default.
    }
    if (savedState === '1' || (savedState === null && primaryItemCard())) {
      setSidebarOpen(true, false);
    }
  }

  function primaryItemCard() {
    const main = document.querySelector('.page-content[role="main"], main, [role="main"]');
    if (!main) return null;
    const card = '.newItemPopup:not([class*="monster" i]):has(> .itemHeader .itemName)';
    const tabs = main.querySelector('.tab-content');
    const tabCard = tabs?.querySelector(':scope > .tab-pane:first-child')?.querySelector(card);
    if (tabCard) return tabCard;
    for (const scope of [main, ...(tabs?.querySelectorAll(':scope > .tab-pane') || [])]) {
      const container = scope.querySelector(':scope > [data-tabname] + h3 + .my-2, :scope > [data-tabname] + .py-2');
      const item = container?.querySelector(':scope > .d-flex > ' + card);
      if (item) return item;
    }
    return main.querySelector(':scope > .d-flex > ' + card);
  }

  function currentTitle() {
    const card = primaryItemCard();
    const deferred = card?.closest('.tab-pane#Deferred');
    const localized = deferred?.parentElement.querySelector(':scope > .tab-pane > [data-tabname] + h3')?.textContent.trim();
    if (localized) return localized;
    const name = card?.querySelector(':scope > .itemHeader .itemName');
    if (!name) return document.title;
    const copy = name.cloneNode(true);
    copy.querySelectorAll('.poedb-entry-en').forEach(line => line.remove());
    return copy.textContent.trim() || document.title;
  }

  function keepSkillOpenOnHover(element) {
    element.addEventListener('pointerenter', () => {
      skillPointerInside = true;
      clearTimeout(skillCloseTimer);
    });
    element.addEventListener('pointerleave', () => {
      skillPointerInside = false;
      scheduleSkillClose();
    });
  }

  function positionSkillPreview() {
    if (!skillCard || skillCard.hidden) return;
    const frame = sidebar.frame.getBoundingClientRect();
    const availableLeft = frame.left - 22;
    const fitsBeside = availableLeft >= 310;
    const width = Math.min(530, fitsBeside ? availableLeft : document.documentElement.clientWidth - 24);
    const left = fitsBeside ? frame.left - width - 10 : (document.documentElement.clientWidth - width) / 2;
    skillCard.style.width = `${width}px`;
    skillCard.style.left = `${left}px`;
    const lowestTop = Math.max(12, window.innerHeight - skillCard.offsetHeight - 12);
    skillCard.style.top = `${Math.min(lowestTop, Math.max(12, frame.top + skillAnchor))}px`;
  }

  function applyPreviewFont() {
    const size = settings.fontSize;
    const scale = Number.isFinite(size) && size >= 14 && size <= 22 ? size / defaultSettings.fontSize : 1;
    skillCard.style.setProperty('--poedb-preview-scale', scale);
    nativePreview?.popup.style.setProperty('--poedb-preview-scale', scale);
    if (settings.bilingual) {
      document.documentElement.style.setProperty('--poedb-entry-scale', scale);
    } else {
      document.documentElement.style.removeProperty('--poedb-entry-scale');
    }
    positionSkillPreview();
  }

  async function appendEntryEnglish(root, target, hoverUrl, detail = false) {
    if (!settings.bilingual || !/^https:\/\/poe2?db\.tw\/(?:cn|tw)\/[^/]/u.test(target)) return;
    const affinities = detail ? root.querySelector('#AffinitiesMods') : null;
    const revision = bilingualRevision;
    const stillVisible = () => revision === bilingualRevision &&
      (detail ? location.pathname === new URL(target).pathname : nativePreview?.popup === root);
    try {
      bilingualEntryModule ??= import(chrome.runtime.getURL('bilingual-entry.mjs'));
      const module = await bilingualEntryModule;
      const card = detail ? module.primaryEntryCard(root) : module.previewEntryCard(root);
      if ((!card && !affinities) || !stillVisible()) return;
      const lang = new URL(target).pathname.split('/')[1];
      const variants = detail ? module.entryVariantCards(card) : null;
      if (variants) {
        for (const [link, label] of module.localizedEntryTabLabels(variants, lang)) {
          if (!originalTabLabels.has(link)) originalTabLabels.set(link, link.textContent);
          link.textContent = label;
        }
      }
      const includeVariants = !!affinities || !!variants && (variants.size > 1 || module.historicalEntryCards(card).size > 0);
      let page = await call('bilingual-entry', { target, hoverUrl, includeVariants });
      if (!page.text || !stillVisible()) return;
      const markup = module.parseEntryMarkup(page.text);
      const englishAffinities = affinities && markup.querySelector('#AffinitiesMods');
      if (affinities?.isConnected && englishAffinities) module.addEnglishAffinityLines(affinities, englishAffinities);
      if (!card?.isConnected) return;
      let english = module.primaryEntryCard(markup) || module.previewEntryCard(markup);
      if (!english && hoverUrl) {
        page = await call('bilingual-entry', { target });
        if (!page.text || !card.isConnected || !stillVisible()) return;
        const fallback = module.parseEntryMarkup(page.text);
        english = module.primaryEntryCard(fallback) || module.previewEntryCard(fallback);
      }
      if (!english) return;
      if (!variants) {
        const localDeferred = !!card.closest('[data-poedb-deferred]') ||
          (!!hoverUrl && new URL(hoverUrl).searchParams.get('t') === 'deferred');
        const englishDeferred = page.deferred || !!english.closest('.tab-pane#Deferred');
        module.addEnglishEntryLines(card, english, { allowRolledValues: localDeferred && englishDeferred });
        return;
      }
      const englishVariants = module.entryVariantCards(english);
      for (const [variant, localCard] of variants) {
        const englishCard = englishVariants.get(variant);
        if (!localCard.isConnected || !englishCard) continue;
        module.addEnglishEntryLines(localCard, englishCard, { allowRolledValues: variant === 'tab:Deferred' });
        const translated = module.historicalEntryCards(englishCard);
        for (const [version, historical] of module.historicalEntryCards(localCard)) {
          const counterpart = translated.get(version);
          if (historical?.isConnected && counterpart) module.addEnglishEntryLines(historical, counterpart);
        }
      }
    } catch {
      // Native page and preview content are already visible.
    }
  }

  function refreshBilingualEntries() {
    bilingualRevision += 1;
    for (const [link, label] of originalTabLabels) link.textContent = label;
    originalTabLabels.clear();
    applyPreviewFont();
    if (!settings.bilingual) {
      for (const line of document.querySelectorAll('.poedb-entry-en')) line.remove();
      return;
    }
    void appendEntryEnglish(document, location.href, null, true);
    if (nativePreview) {
      const { popup, target, hoverUrl } = nativePreview;
      void appendEntryEnglish(popup, target, hoverUrl);
    }
  }

  function closeSkillPreview() {
    clearTimeout(skillCloseTimer);
    skillPointerInside = false;
    const wasVisible = !!nativePreview || (skillCard && !skillCard.hidden);
    if (nativePreview) {
      const { anchor, finish } = nativePreview;
      nativePreview = null;
      anchor.dispatchEvent(new CustomEvent('poedb-language-native-tooltip', { bubbles: true, detail: { action: 'hide' } }));
      anchor.remove();
      finish?.(false);
    }
    if (skillCard) skillCard.hidden = true;
    return !!wasVisible;
  }

  function scheduleSkillClose() {
    clearTimeout(skillCloseTimer);
    if (!skillPointerInside) skillCloseTimer = setTimeout(closeSkillPreview, 300);
  }

  function findSkillHoverLink(target) {
    const entry = new URL(target);
    const pathKey = url => decodeURIComponent(url.pathname.replace(/^\/(cn|tw|us)\//, '').replace(/\/$/, '')).normalize('NFC').toLowerCase();
    const key = pathKey(entry);
    const languagePrefix = entry.pathname.slice(0, 4);
    if (!hoverLinks) {
      hoverLinks = new Map();
      for (const link of document.querySelectorAll('a[href][data-hover]')) {
        try {
          const url = new URL(link.href);
          if (url.origin !== location.origin || !link.dataset.hover) continue;
          const path = pathKey(url);
          const links = hoverLinks.get(path) || new Map();
          const prefix = url.pathname.slice(0, 4);
          if (!links.has(prefix)) links.set(prefix, link.dataset.hover);
          hoverLinks.set(path, links);
        } catch {
          // Unrelated website links may contain malformed percent escapes.
        }
      }
    }
    const links = hoverLinks.get(key);
    return links?.get(languagePrefix) || (links && Array.from(links.values()).find(value => value.startsWith('?')));
  }

  function showNativeSkill(message, response) {
    if (!sidebar?.open || activeSkillHover !== message.id) {
      response({ shown: false });
      return;
    }
    closeSkillPreview();
    const frame = sidebar.frame.getBoundingClientRect();
    const beside = frame.left >= 640;
    const anchor = make('span', 'poedb-native-skill-anchor');
    anchor.id = `poedb-native-skill-anchor-${message.id}`;
    anchor.setAttribute('data-poedb-native-anchor', '');
    anchor.setAttribute('aria-hidden', 'true');
    if (message.hoverUrl) anchor.dataset.hover = message.hoverUrl;
    if (message.markup) {
      const template = make('template');
      template.setAttribute('data-poedb-native-content', '');
      template.innerHTML = message.markup;
      anchor.append(template);
    }
    anchor.style.left = `${beside ? frame.left - 10 : frame.left + frame.width / 2}px`;
    const offset = Number.isFinite(message.anchor) ? message.anchor : 12;
    anchor.style.top = `${Math.max(12, Math.min(window.innerHeight - 34, frame.top + offset))}px`;
    document.body.append(anchor);
    anchor.dispatchEvent(new CustomEvent('poedb-language-native-tooltip', { bubbles: true, detail: { action: 'show', beside } }));
    const popup = document.querySelector(`[data-poedb-native-for="${anchor.id}"]`);
    if (!anchor.dataset.poedbNativeReady || !popup) {
      anchor.dispatchEvent(new CustomEvent('poedb-language-native-tooltip', { bubbles: true, detail: { action: 'hide' } }));
      anchor.remove();
      response({ shown: false });
      return;
    }
    keepSkillOpenOnHover(popup);
    const finish = shown => {
      observer.disconnect();
      clearTimeout(timeout);
      if (nativePreview?.anchor === anchor) nativePreview.finish = null;
      response({ shown });
    };
    const check = () => {
      if (!popup.querySelector('.tippy-content .newItemPopup .itemName')) return;
      finish(true);
      void appendEntryEnglish(popup, message.target, message.hoverUrl);
    };
    const observer = new MutationObserver(check);
    const timeout = setTimeout(closeSkillPreview, 1_800);
    nativePreview = { anchor, finish, popup, target: message.target, hoverUrl: message.hoverUrl };
    applyPreviewFont();
    observer.observe(popup, { childList: true, subtree: true });
    check();
  }

  function displaySkillPreview(message) {
    clearTimeout(skillCloseTimer);
    const preview = message.preview;
    const header = make('header', 'skill-preview-header');
    const text = make('div', 'skill-preview-title');
    text.append(make('h2', '', preview?.name || message.name));
    if (preview?.type) text.append(make('p', '', preview.type));
    header.append(text);
    if (/^https:\/\/(?:cdn\.poe2?db\.tw|web\.poecdn\.com)\//i.test(preview?.image || '')) {
      const image = make('img', 'skill-preview-icon');
      image.src = preview.image;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.remove(), { once: true });
      header.append(image);
    }
    const close = make('button', 'skill-preview-close');
    close.type = 'button';
    close.title = '关闭词条预览';
    close.setAttribute('aria-label', close.title);
    close.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>';
    close.addEventListener('click', () => {
      activeSkillHover = null;
      closeSkillPreview();
    });
    header.append(close);
    const content = make('div', 'skill-preview-content');
    if (message.action !== 'show') {
      const status = make('p', 'skill-preview-status', message.action === 'loading' ? '正在读取词条资料…' : '暂时无法读取预览，可打开词条查看。');
      status.setAttribute('role', 'status');
      content.append(status);
    } else {
      for (const section of preview.sections) {
        const group = make('div', 'skill-preview-group');
        if (section.heading) group.append(make('h3', '', section.heading));
        for (const line of section.lines) group.append(make('p', `skill-preview-line ${line.kind}`, line.text));
        content.append(group);
      }
    }
    skillCard.replaceChildren(header, content);
    if (/^https:\/\/poe2?db\.tw\/(?:cn|tw|us)\//i.test(preview?.url || '')) {
      const footer = make('footer', 'skill-preview-footer');
      const link = make('a', '', `在 ${preview.site} 查看词条`);
      link.href = preview.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.addEventListener('click', closeSkillPreview);
      footer.append(link);
      skillCard.append(footer);
    }
    skillAnchor = Number.isFinite(message.anchor) ? message.anchor : 12;
    skillCard.hidden = false;
    content.scrollTop = 0;
    positionSkillPreview();
  }

  function setSidebarOpen(open, userInitiated = true) {
    if (!sidebar || sidebar.open === open) return;
    const { launcher, frame } = sidebar;
    sidebar.open = open;
    if (open && !frame.hasAttribute('src')) frame.src = chrome.runtime.getURL('sidepanel.html');
    if (!open) {
      activeSkillHover = null;
      closeSkillPreview();
    }
    frame.hidden = !open;
    launcher.hidden = open;
    launcher.setAttribute('aria-expanded', String(open));
    document.documentElement.toggleAttribute('data-poedb-sidebar-open', open);
    if (!userInitiated) return;
    try {
      sessionStorage.setItem(sidebarKey, open ? '1' : '0');
    } catch {
      // The current document keeps its panel state in memory.
    }
    (open ? frame : launcher).focus({ preventScroll: true });
  }

  function scheduleVisit() {
    if (entryIdle != null) cancelIdleCallback(entryIdle);
    entryIdle = null;
    if (!settings.recordHistory || !/^\/(cn|tw|us)\/.+/.test(location.pathname)) return;
    entryIdle = requestIdleCallback(() => {
      entryIdle = null;
      void call('page-entry', { title: currentTitle() }).catch(console.warn);
    }, { timeout: 1_200 });
  }

  function pageChanged() {
    if (currentPath === location.pathname) return;
    currentPath = location.pathname;
    hoverLinks = null;
    activeSkillHover = null;
    closeSkillPreview();
    scheduleVisit();
    refreshBilingualEntries();
  }

  chrome.runtime.onMessage.addListener((message, sender, response) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'db-page-context') response(pageContext());
    if (message.type === 'db-skill-hover-link') response({ value: findSkillHoverLink(message.target) });
    if (message.type === 'db-show-native-skill') {
      showNativeSkill(message, response);
      return true;
    }
    if (message.type === 'toggle-page-panel' || message.type === 'close-page-panel') {
      setSidebarOpen(message.type === 'toggle-page-panel' && !sidebar.open);
      response({});
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const before = settings;
    settings = { ...defaultSettings, ...changes.settings.newValue };
    if (before.fontSize !== settings.fontSize) applyPreviewFont();
    if (before.recordHistory !== settings.recordHistory) scheduleVisit();
    if (before.bilingual !== settings.bilingual) refreshBilingualEntries();
  });
  window.addEventListener('popstate', pageChanged);
  window.addEventListener('resize', positionSkillPreview);
  window.addEventListener('message', event => {
    if (!sidebar?.open || event.origin !== extensionOrigin || event.source !== sidebar.frame.contentWindow
        || event.data?.type !== 'poedb-skill-preview') return;
    const { action, id } = event.data;
    if (action === 'activate' && Number.isSafeInteger(id)) {
      closeSkillPreview();
      activeSkillHover = id;
    } else if (id === activeSkillHover) {
      if (action === 'dismiss' || action === 'leave') {
        activeSkillHover = null;
        if (action === 'dismiss') closeSkillPreview();
        else scheduleSkillClose();
      }
      if (['show', 'loading', 'unavailable'].includes(action)) displaySkillPreview(event.data);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && sidebar?.open && !event.defaultPrevented) {
      if (closeSkillPreview()) {
        activeSkillHover = null;
        event.preventDefault();
      }
      else setSidebarOpen(false);
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) scheduleVisit();
  });
  mountSidebar();
  void (async () => {
    try {
      const data = await chrome.storage.local.get('settings');
      settings = { ...defaultSettings, ...data.settings };
      applyPreviewFont();
      pageChanged();
    } catch (error) {
      console.warn('[PoEDB 三语索引]', error);
    }
  })();
})();
