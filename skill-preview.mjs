import { SITES, siteFromUrl, parseEntryUrl, entryKey } from './core.mjs';

const gemCategory = /^(?:(?:active |support |spirit )?skill gems?|(?:support|spirit) gems?|lineage supports?|skills?|(?:主动|主動)?技能(?:宝石|寶石)?|(?:辅助|輔助|精魂|精神|灵魂|靈魂)(?:技能|宝石|寶石))$/iu;
const equipmentCategory = /^(?:(?:unique|equipment|weapons?|armou?r|helmets?|body armou?rs?|gloves?|boots?|shields?|quivers?|focus(?:es)?|bucklers?|belts?|rings?|amulets?|jewels?|flasks?|charms?|swords?|axes?|maces?|staves|staff|wands?|sceptres?|daggers?|claws?|bows?|crossbows?|spears?|quarterstaves|fishing rods?|warstaves?|rune daggers?)|(?:传奇|傳奇|装備|装备|裝備|武器|护甲|護甲|头盔|頭盔|头部|頭部|胸甲|手套|靴子|盾牌|箭袋|法器|圆盾|圓盾|腰带|腰帶|戒指|项链|項鏈|护身符|護身符|珠宝|珠寶|药剂|藥劑|药水|藥水|护符|護符|剑|劍|斧|锤|錘|长杖|長杖|法杖|权杖|權杖|匕首|爪|弓|弩|十字弓|长矛|長矛|细杖|細杖))(?:\s|$)/iu;
const currencyCategory = /^(?:(?:stackable\s*)?currency|(?:可堆[叠疊]\s*)?通[货貨])$/iu;
const nonItemCategory = /^(?:passives?(?: skills?)?|ascendanc(?:y|ies)|quests?|monsters?|divination cards?|uncut .* gems?|天赋|天賦|被动技能|被動技能|任务|任務|怪物|命运卡|命運卡|未切割.*)$/iu;
const allowedTags = new Set(['a', 'b', 'br', 'div', 'em', 'hr', 'i', 'img', 'li', 'ol', 'p', 'small',
  'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul']);
const popupSelector = 'div.newItemPopup:not([class*="monster" i]):has(.itemHeader .itemName)';
const fields = [
  ['description', '.secDescrText, .flavourText'],
  ['quality', '.quality-text'],
  ['effect', '.explicitMod, .qualityMod, .secondaryQualityMod, .implicitMod'],
  ['stat', '.property, .hybridProperty, .requirements'],
  ['note', '.reminderText'],
];

export function skillCategory(entry) {
  const categories = categoriesOf(entry);
  if (!categories.length) return 'unknown';
  return categories.some(value => gemCategory.test(value)) ? 'skill' : 'other';
}

function categoriesOf(entry) {
  return Object.values(entry.descriptions || {})
    .map(value => typeof value === 'string' ? value.trim().replace(/\s*[(（].*$/u, '') : '')
    .filter(Boolean);
}

export function previewCategory(entry) {
  const categories = categoriesOf(entry);
  if (categories.some(value => gemCategory.test(value))) return 'skill';
  if (categories.some(value => equipmentCategory.test(value))) return 'equipment';
  if (categories.some(value => currencyCategory.test(value))) return 'currency';
  return categories.length && categories.every(value => nonItemCategory.test(value)) ? 'other' : 'unknown';
}

export function skillLinkKey(url) {
  const entry = parseEntryUrl(url);
  return entry && `${entry.site}:${entryKey(entry.path)}`;
}

export function nativeHoverUrl(raw, skillUrl) {
  const entry = parseEntryUrl(skillUrl);
  if (!entry || typeof raw !== 'string' || !raw) return null;
  const { host, cdn } = SITES[entry.site];
  try {
    let url;
    if (raw.startsWith('?')) url = new URL(`/${entry.lang}/hover${raw}`, skillUrl);
    else if (/^\/cache[12]\//.test(raw)) url = new URL(raw, `https://${cdn}`);
    else url = new URL(raw, skillUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.host === host && url.pathname === `/${entry.lang}/hover` &&
        (url.searchParams.get('s') || (url.searchParams.get('t') === 'deferred' && url.searchParams.get('n')))) {
      return url.href;
    }
    const [, locale] = url.pathname.match(/^\/cache[12]\/(cn|tw|us)\/Poe_Data_\w+_hover\/[0-9a-f]+$/i) || [];
    return url.host === cdn && locale === entry.lang ? url.href : null;
  } catch {
    return null;
  }
}

export function indexNativeHovers(html, sourceUrl) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const index = new Map();
  for (const link of template.content.querySelectorAll('a[href][data-hover]')) {
    try {
      const href = new URL(link.getAttribute('href'), sourceUrl).href;
      const key = skillLinkKey(href);
      if (key && !index.has(key)) index.set(key, link.getAttribute('data-hover'));
    } catch {
      // Some links point to a local fragment or contain a malformed URL.
    }
  }
  return index;
}

function visibleText(node) {
  if (!node) return '';
  const copy = node.cloneNode(true);
  copy.querySelectorAll('.secondary.collapse, .d-none, [hidden], script, style, template')
    .forEach(item => item.remove());
  for (const lineBreak of copy.querySelectorAll('br')) lineBreak.replaceWith('\n');
  return copy.textContent.split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n');
}

export function previewAssetUrl(value, sourceUrl) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, sourceUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const allowed = Object.values(SITES).some(site => [site.cdn, site.host].includes(url.host))
      || url.host === 'web.poecdn.com';
    return allowed && /\.(?:webp|png|jpe?g|gif|avif|svg)$/i.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

function readIcon(card, sourceUrl) {
  const imageBox = card.parentElement?.querySelector(':scope > .itemboximage');
  const candidates = imageBox?.querySelectorAll('img') || [];
  const image = [...candidates].find(item => item.matches('.gemSkill, .supportIcon')) || candidates[0];
  const src = image?.getAttribute('src');
  if (!src) return '';
  return previewAssetUrl(src, sourceUrl) || '';
}

function findPopup(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;
  return root.querySelector(`.tab-content > .tab-pane.active ${popupSelector}`)
    || root.querySelector(popupSelector);
}

function previewLink(value, sourceUrl) {
  if (!value) return null;
  try {
    const url = new URL(value, sourceUrl);
    return siteFromUrl(url.href) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function safeCopy(node, sourceUrl) {
  if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent);
  if (node.nodeType !== Node.ELEMENT_NODE || !allowedTags.has(node.localName)) return null;
  const result = document.createElement(node.localName);
  if (node.className && typeof node.className === 'string') {
    result.className = node.className.split(/\s+/u).filter(name => /^[\w-]+$/.test(name)).join(' ');
  }
  if (node.hasAttribute('title')) result.title = node.getAttribute('title');
  if (node.hasAttribute('hidden')) result.hidden = true;
  if (node.localName === 'img') {
    const src = previewAssetUrl(node.getAttribute('src'), sourceUrl);
    if (!src) return null;
    result.src = src;
    result.alt = node.getAttribute('alt') || '';
    result.referrerPolicy = 'no-referrer';
  }
  if (node.localName === 'a') {
    const href = previewLink(node.getAttribute('href'), sourceUrl);
    if (href) {
      result.href = href;
      result.target = '_blank';
      result.rel = 'noopener noreferrer';
    }
  }
  const hover = nativeHoverUrl(node.getAttribute('data-hover'), sourceUrl);
  if (hover) result.dataset.hover = hover;
  for (const child of node.childNodes) {
    const safe = safeCopy(child, sourceUrl);
    if (safe) result.append(safe);
  }
  return result;
}

export function parseNativePreview(html, sourceUrl) {
  if (!siteFromUrl(sourceUrl) || !html) return null;
  const card = findPopup(html);
  if (!card) return null;
  const wrapper = document.createElement('div');
  wrapper.className = 'd-flex flex-wrap';
  if (card.closest('.tab-pane#Deferred')) wrapper.dataset.poedbDeferred = '';
  wrapper.append(safeCopy(card, sourceUrl));
  const image = card.parentElement?.querySelector(':scope > .itemboximage');
  if (image) wrapper.append(safeCopy(image, sourceUrl));
  return wrapper.outerHTML;
}

export function parseSkillPreview(html, sourceUrl) {
  const site = siteFromUrl(sourceUrl);
  if (!site || !html) return null;
  const card = findPopup(html);
  if (!card) return null;
  const [nameNode, typeNode] = card.querySelectorAll(':scope > .itemHeader > .itemName');
  const name = visibleText(nameNode);
  const content = card.querySelector(':scope > .content');
  if (!name || !content) return null;

  const sections = [];
  let heading = '';
  for (const part of content.children) {
    if (part.matches('.hybridHeader')) heading = visibleText(part.querySelector('.ItemType'));
    if (!part.matches('.Stats')) continue;

    const lines = [];
    for (const child of part.children) {
      const kind = fields.find(([, selector]) => child.matches(selector))?.[0];
      if (!kind || child.matches('.d-none, [hidden]')) continue;
      const text = visibleText(child);
      if (text) lines.push({ kind, text: text.slice(0, 800) });
    }
    if (lines.length) sections.push({ heading, lines });
    heading = '';
  }
  if (card.classList.contains('CurrencyPopup')) {
    const instruction = visibleText(content.querySelector(':scope > .default.fst-italic'));
    if (instruction) sections.push({ heading: '', lines: [{ kind: 'note', text: instruction.slice(0, 800) }] });
  }
  if (!sections.length) return null;
  return { name, type: visibleText(typeNode), image: readIcon(card, sourceUrl),
    url: sourceUrl, site: SITES[site].name, sections };
}
