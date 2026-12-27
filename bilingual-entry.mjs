const cardTypes = ['GemPopup', 'CurrencyPopup', 'NormalPopup', 'MagicPopup', 'RarePopup', 'UniquePopup'];
const cardSelector = '.newItemPopup:is(' + cardTypes.map(type => '.' + type).join(', ') + ')';
const fieldTypes = ['property', 'hybridProperty', 'requirements', 'secDescrText', 'implicitMod',
  'explicitMod', 'quality-text', 'qualityMod', 'secondaryQualityMod', 'reminderText', 'enchantMod',
  'craftedMod', 'veiledMod', 'fracturedMod'];
const hidden = '.d-none, .secondary.collapse:not(.show), [hidden]';
const lineClass = 'poedb-entry-en';

export function primaryEntryCard(root) {
  const main = root.querySelector('.page-content[role="main"], main, [role="main"]');
  if (!main) return null;
  const tabs = main.querySelector('.tab-content');
  const tabCard = tabs?.querySelector(':scope > .tab-pane:first-child')?.querySelector(cardSelector);
  if (tabCard) return tabCard;
  // Some entries open on an auxiliary tab before the actual item card.
  for (const scope of [main, ...(tabs?.querySelectorAll(':scope > .tab-pane') || [])]) {
    const container = scope.querySelector(':scope > [data-tabname] + h3 + .my-2, :scope > [data-tabname] + .py-2');
    const card = container?.querySelector(':scope > .d-flex > ' + cardSelector);
    if (card) return card;
  }
  return main.querySelector(':scope > .d-flex > ' + cardSelector);
}

export function previewEntryCard(root) {
  return root.querySelector(cardSelector);
}

export function entryVariantCards(primary) {
  const first = primary?.closest('.tab-pane');
  const variants = new Map();
  if (!primary) return variants;
  variants.set(first?.id === 'Deferred' ? 'tab:Deferred' : 'entry', primary);
  if (!first?.parentElement.matches('.tab-content')) return variants;
  for (const pane of first.parentElement.children) {
    if (pane === first || !pane.matches('.tab-pane[id]')) continue;
    const wrapper = pane.querySelector(':scope > .d-flex, :scope > :is(.my-2, .py-2) > .d-flex');
    const cards = wrapper?.querySelectorAll(':scope > ' + cardSelector);
    if (cards?.length !== 1) continue;
    const key = pane.querySelector(':scope > [data-tabname] + h3') ? 'entry' : 'tab:' + pane.id;
    if (!variants.has(key)) variants.set(key, cards[0]);
  }
  return variants;
}

export function localizedEntryTabLabels(variants, lang) {
  const labels = new Map();
  for (const [key, card] of variants) {
    if (key === 'entry') continue;
    const pane = card.closest('.tab-pane');
    const nav = pane?.parentElement.previousElementSibling;
    const link = [...(nav?.querySelectorAll('a[data-bs-toggle="tab"]') || [])]
      .find(link => link.getAttribute('href') === '#' + pane.id);
    const label = link?.textContent.trim();
    if (!label || link.children.length) continue;
    if (pane.id === 'Deferred' && label === 'Deferred') {
      labels.set(link, lang === 'tw' ? '預覽' : '预览');
      continue;
    }
    const typeLine = card.querySelector(':scope > .itemHeader .typeLine');
    const localizedType = typeLine && textOf(typeLine);
    if (/^[a-z][a-z\s'-]*$/iu.test(label) &&
        label.replace(/[^a-z]/gi, '').toLowerCase() === pane.id.toLowerCase() &&
        /\p{Script=Han}/u.test(localizedType || '')) {
      labels.set(link, localizedType);
    }
  }
  return labels;
}

export function historicalEntryCards(card) {
  const versions = new Map();
  for (const block of card?.closest('.tab-pane')?.children || []) {
    const label = block.firstElementChild?.textContent.trim();
    const version = label?.match(/^(?:Version\s+|版本\s*|v)(\d+(?:\.\d+)+[a-z]?)$/iu)?.[1]?.toLowerCase();
    if (!version) continue;
    const cards = block.querySelectorAll(':scope > .d-flex > ' + cardSelector);
    if (cards.length === 1) versions.set(version, versions.has(version) ? null : cards[0]);
  }
  return versions;
}

export function parseEntryMarkup(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

function groupRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.section, row.kind]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

const numberKey = row => row.numbers.map(String).sort().join('|');
const rolledKinds = new Set(['explicitMod', 'implicitMod', 'enchantMod', 'craftedMod', 'veiledMod', 'fracturedMod']);
const amountPattern = /\(\s*([+\-−]?\d+(?:\.\d+)?)\s*[-–—]\s*([+\-−]?\d+(?:\.\d+)?)\s*\)|([+\-−]?\d+(?:\.\d+)?)[ \t]*[-–—][ \t]*([+\-−]?\d+(?:\.\d+)?)|([+\-−]?\d+(?:\.\d+)?)/gu;
const technicalLabel = text => /^(?:\s*\[[^[\]\n]+\])+\s*$/u.test(text);

function amounts(text) {
  return [...text.matchAll(amountPattern)].map(match => {
    const [, bracketLow, bracketHigh, low, high, single] = match;
    const start = match.index;
    const end = start + match[0].length;
    const number = value => Number(value.replace('−', '-'));
    return { low: number(bracketLow ?? low ?? single), high: bracketHigh || high ? number(bracketHigh ?? high) : null,
      percent: /^\s*[%％]/u.test(text.slice(end)), start, end };
  });
}

function rollMatch(local, english) {
  if (local.label !== english.label || local.values.length !== english.values.length) return null;
  const signature = values => values.map(({ low, high, percent }) => JSON.stringify([low, high, percent])).sort().join('|');
  if (signature(local.values) === signature(english.values)) {
    return { score: local.values.length ? 2 : 0, translation: english.row };
  }
  const substitutions = [];
  for (const [index, value] of local.values.entries()) {
    const source = english.values[index];
    if (value.percent !== source.percent) return null;
    if (value.low === source.low && value.high === source.high) continue;
    if (value.high !== null || source.high === null ||
        value.low < Math.min(source.low, source.high) || value.low > Math.max(source.low, source.high)) return null;
    substitutions.push({ start: source.start, end: source.end, value: value.low });
  }
  const original = english.row.text;
  let text = original;
  for (const { start, end, value } of substitutions.reverse()) {
    text = text.slice(0, start) + value + text.slice(end);
  }
  return { score: 1, translation: { ...english.row, text, original } };
}

function pairRolledRows(local, english) {
  const describe = row => ({ row, label: technicalLabel(row.text), values: amounts(row.text) });
  const left = local.map(describe);
  const right = english.map(describe);
  const choices = left.map(row => right.map(candidate => rollMatch(row, candidate)));
  if (left.length === right.length && choices.every((options, i) => options[i])) {
    return choices.map((options, i) => [local[i], options[i].translation]);
  }

  // An extra site-only stat must not shift the pairings of the rows below it.
  const best = options => {
    const score = Math.max(...options.map(option => option.score));
    return options.filter(option => option.score === score);
  };
  const candidates = choices.flatMap((options, i) => options.flatMap((match, j) => match ? [{ ...match, i, j }] : []));
  const pairs = [];
  for (const [i, row] of local.entries()) {
    const matching = best(candidates.filter(candidate => candidate.i === i));
    if (matching.length !== 1) continue;
    const [match] = matching;
    const competing = best(candidates.filter(candidate => candidate.j === match.j));
    if (competing.length === 1 && competing[0].i === i) pairs.push([row, match.translation]);
  }
  return pairs;
}

export function pairEntryRows(local, english, { allowRolledValues = false } = {}) {
  const pairs = [];
  const counterparts = groupRows(english);
  for (const [key, rows] of groupRows(local)) {
    const candidates = counterparts.get(key) || [];
    if (allowRolledValues && rolledKinds.has(rows[0].kind)) {
      pairs.push(...pairRolledRows(rows, candidates).filter(([row, match]) => row.text.toLowerCase() !== match.text.toLowerCase()));
      continue;
    }
    const ordered = rows.length === candidates.length &&
      rows.every((row, i) => numberKey(row) === numberKey(candidates[i]));
    for (const [i, row] of rows.entries()) {
      const numbers = numberKey(row);
      const matches = candidates.filter(candidate => numberKey(candidate) === numbers);
      const unique = numbers && matches.length === 1 && rows.filter(other => numberKey(other) === numbers).length === 1;
      const match = ordered ? candidates[i] : unique ? matches[0] : null;
      if (match && row.text.toLowerCase() !== match.text.toLowerCase()) pairs.push([row, match]);
    }
  }
  return pairs;
}

function textOf(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll(hidden + ', script, style, template, .' + lineClass).forEach(element => element.remove());
  copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  return copy.textContent.split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n');
}

function statValues(node) {
  const values = [...node.querySelectorAll('.mod-value, .colourDefault')]
    .filter(value => !value.parentElement.closest('.mod-value, .colourDefault'))
    .map(textOf);
  return values.join(' ').replace(/[−–—]/gu, ' ').match(/\d+(?:\.\d+)?/gu) || [];
}

const affinityTags = new Map(Object.entries({
  光環: 'Aura', 光环: 'Aura', 冰冷: 'Cold', 冰霜: 'Cold', 召喚物: 'Minion', 召唤生物: 'Minion',
  抗性: 'Resistance', 攻擊: 'Attack', 攻击: 'Attack', 暴擊: 'Critical', 暴击: 'Critical', 法術: 'Caster', 施法: 'Caster',
  混沌: 'Chaos', 火焰: 'Fire', 物理: 'Physical', 生命: 'Life', 異常狀態: 'Ailment', 异常状态: 'Ailment',
  能量護盾: 'Energy Shield', 能量护盾: 'Energy Shield', 詛咒: 'Curse', 诅咒: 'Curse', 護甲: 'Armour', 护甲: 'Armour',
  速度: 'Speed', 閃避: 'Evasion', 闪避: 'Evasion', 閃電: 'Lightning', 闪电: 'Lightning', 魔力: 'Mana',
}));

function affinityCards(section) {
  const cards = [];
  for (const node of section.querySelectorAll(':scope > .card > .row > .col > .d-flex > .flex-grow-1')) {
    const name = [...node.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim())?.textContent.trim();
    const tagRow = [...node.children].find(row => row.firstElementChild?.textContent.trim() === 'Tag:');
    const tag = tagRow && textOf(tagRow).replace(/^Tag:\s*/u, '');
    const effects = [...node.querySelectorAll(':scope > div > .explicitMod')];
    if (!name || !tag || !effects.length) continue;
    const effectKeys = effects.map(effect => [effect.parentElement.firstElementChild?.textContent.trim(),
      [...effect.querySelectorAll('.mod-value')].map(value => textOf(value).replaceAll('−', '-')).sort()]);
    const keywords = new Set(effects.flatMap((effect, i) =>
      [...effect.querySelectorAll('[data-hover^="?s="]')].map(keyword =>
        i + ':' + new URLSearchParams(keyword.dataset.hover).get('s'))));
    cards.push({ node, name, tagRow, tag, effects, keywords,
      key: JSON.stringify([affinityTags.get(tag) ?? tag, effectKeys]) });
  }
  return cards;
}

export function pairAffinityCards(local, english) {
  const candidates = (card, cards) => cards.filter(other => other.key === card.key);
  const best = (card, choices) => {
    if (choices.length === 1) return choices[0];
    let bestScore = 0;
    let match = null;
    for (const choice of choices) {
      const score = [...card.keywords].filter(keyword => choice.keywords.has(keyword) &&
        !choices.some(other => other !== choice && other.keywords.has(keyword))).length;
      if (score > bestScore) {
        bestScore = score;
        match = choice;
      } else if (score === bestScore) match = null;
    }
    return match;
  };
  // Affinity cards expose no shared modifier ID. Verify the tag and numbered
  // values, then use shared tooltip IDs to distinguish identical value sets.
  const pairs = [];
  while (local.length && english.length) {
    const matched = local.flatMap(card => {
      const translation = best(card, candidates(card, english));
      return translation && best(translation, candidates(translation, local)) === card ? [[card, translation]] : [];
    });
    if (!matched.length) break;
    pairs.push(...matched);
    const localMatches = new Set(matched.map(([card]) => card));
    const englishMatches = new Set(matched.map(([, card]) => card));
    local = local.filter(card => !localMatches.has(card));
    english = english.filter(card => !englishMatches.has(card));
  }
  return pairs;
}

function addEntryLine(node, text, { before = null, className, title } = {}) {
  const line = node.ownerDocument.createElement('span');
  line.classList.add(lineClass);
  if (className) line.classList.add(className);
  line.lang = 'en';
  line.dir = 'ltr';
  line.textContent = text;
  if (title) line.title = title;
  node.insertBefore(line, before);
}

export function addEnglishAffinityLines(section, englishSection) {
  const hasLine = node => node.querySelector(':scope > .' + lineClass);
  for (const [local, english] of pairAffinityCards(affinityCards(section), affinityCards(englishSection))) {
    if (hasLine(local.node)) continue;
    if (local.name !== english.name) addEntryLine(local.node, english.name, { before: local.tagRow, className: 'poedb-affinity-name' });
    if (local.tag !== english.tag && !hasLine(local.tagRow)) {
      addEntryLine(local.tagRow, ' ' + english.tag, { className: 'poedb-affinity-tag' });
    }
    for (const [i, effect] of local.effects.entries()) {
      const text = textOf(english.effects[i]);
      if (text && text !== textOf(effect) && !hasLine(effect.parentElement)) {
        addEntryLine(effect.parentElement, text, { className: 'poedb-affinity-effect' });
      }
    }
  }
}

function fields(card, includeStages) {
  const rows = [];
  const add = (node, section, kind) => {
    if (!node || node.matches(hidden)) return;
    const text = textOf(node);
    if (text) rows.push({ node, section, kind, text, numbers: statValues(node) });
  };
  const names = card.querySelectorAll(':scope > .itemHeader > .itemName');
  for (const name of names) {
    add(name, 'header/' + names.length, name.classList.contains('typeLine') ? 'typeLine' : 'name');
  }
  let stage = 0;
  const content = card.querySelector(':scope > .content');
  for (const block of content?.children || []) {
    if (block.classList.contains('Stats')) {
      if (includeStages || stage === 0) {
        let group = 0;
        for (const node of block.children) {
          if (node.classList.contains('separator')) group += 1;
          const kind = fieldTypes.find(type => node.classList.contains(type));
          if (kind) add(node, stage + '/' + group, kind);
        }
      }
      stage += 1;
    } else if (includeStages && block.classList.contains('hybridHeader')) {
      add(block.querySelector('.ItemType') || block, stage + '/title', 'stage');
    } else if (block.matches('.default.fst-italic, .FlavourText, .flavourText')) {
      add(block, 'footer', block.classList.contains('default') ? 'usage' : 'flavour');
    }
  }
  return rows;
}

export function addEnglishEntryLines(card, english, options) {
  if (!cardTypes.some(type => card.classList.contains(type) && english.classList.contains(type))) return;
  const count = card => card.querySelectorAll(':scope > .content > .Stats').length;
  const includeStages = count(card) === count(english);
  for (const [local, translation] of pairEntryRows(fields(card, includeStages), fields(english, includeStages), options)) {
    if (local.node.querySelector(':scope > .' + lineClass)) continue;
    const existing = new Set(local.text.toLowerCase().split('\n'));
    const text = translation.text.split('\n').filter(row => !existing.has(row.toLowerCase())).join('\n');
    if (!text) continue;
    addEntryLine(local.node, text, { title: translation.original });
  }
}
