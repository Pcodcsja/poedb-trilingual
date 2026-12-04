(() => {
  const eventName = 'poedb-language-native-tooltip';
  const instances = new WeakMap();

  function isSiteHover(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return false;
      if (url.host === location.host && /^\/(cn|tw|us)\/hover$/.test(url.pathname)) {
        return !!(url.searchParams.get('s') || (url.searchParams.get('t') === 'deferred' && url.searchParams.get('n')));
      }
      return url.host === `cdn.${location.host}`
        && /^\/cache[12]\/(cn|tw|us)\/Poe_Data_\w+_hover\/[0-9a-f]+$/i.test(url.pathname);
    } catch {
      return false;
    }
  }

  function raiseTooltip(tooltip) {
    const popup = tooltip.popper;
    popup.popover = 'manual';
    popup.showPopover();
    // PoEDB normally appends keyword tips to the body, below a top-layer preview.
    const appendTo = () => popup;
    const keepKeywordsInLayer = () => {
      for (const link of popup.querySelectorAll('[data-hover]')) {
        const keyword = link._tippy;
        if (keyword && keyword.props.appendTo !== appendTo) keyword.setProps({ appendTo });
      }
    };
    keepKeywordsInLayer();
    const observer = new MutationObserver(() => {
      keepKeywordsInLayer();
      tooltip.popperInstance?.update();
    });
    observer.observe(popup, { childList: true, subtree: true });
    return observer;
  }

  document.addEventListener(eventName, event => {
    const anchor = event.target;
    if (!(anchor instanceof HTMLElement) || !anchor.hasAttribute('data-poedb-native-anchor')) return;
    const { action, beside } = event.detail || {};
    if (action === 'hide') {
      instances.get(anchor)?.destroy();
      instances.delete(anchor);
      return;
    }
    const template = anchor.querySelector('template[data-poedb-native-content]');
    const hasPreparedContent = !!template?.content.querySelector('.newItemPopup');
    if (action !== 'show' || instances.has(anchor) || (!hasPreparedContent && !isSiteHover(anchor.dataset.hover))
        || typeof window.tippy_hover !== 'function') return;

    try {
      // Use the website's initializer and keep its content, theme and nested tooltips.
      window.tippy_hover(anchor);
      const tooltip = anchor._tippy;
      if (!tooltip) return;
      instances.set(anchor, tooltip);
      const placement = beside ? 'left-start' : 'bottom';
      const boundary = beside ? document.body : 'clippingParents';
      let keywordObserver;
      const options = {
        trigger: 'manual',
        hideOnClick: false,
        placement,
        onDestroy: () => keywordObserver?.disconnect(),
        popperOptions: {
          strategy: 'fixed',
          modifiers: [
            { name: 'preventOverflow', options: { altAxis: true, boundary, padding: 12, tether: !beside } },
            { name: 'flip', options: { boundary, fallbackPlacements: beside ? ['left', 'top', 'bottom'] : ['top', 'right', 'left'] } },
          ],
        },
      };
      if (hasPreparedContent) {
        const content = document.createElement('div');
        content.append(template.content.cloneNode(true));
        options.content = content;
        options.onShow = instance => {
          if (typeof Tippy !== 'undefined' && typeof Tippy.initContent === 'function') Tippy.initContent(instance);
        };
      }
      tooltip.setProps(options);
      tooltip.popper.classList.add('poedb-native-skill-tooltip');
      tooltip.popper.classList.toggle('poedb-preview-beside', beside);
      tooltip.popper.dataset.poedbNativeFor = anchor.id;
      tooltip.show();
      keywordObserver = raiseTooltip(tooltip);
      anchor.dataset.poedbNativeReady = 'true';
    } catch {
      instances.get(anchor)?.destroy();
      instances.delete(anchor);
    }
  });
})();
