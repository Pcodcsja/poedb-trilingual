const modifierTableSelector = 'table.filters:has(> thead)';
const modifierGroupSelector = '.mod-title[id^="accordion"][data-bs-target^="#collapseOne"]';
const modifierLineClass = 'poedb-mod-en';

const hidden = `.d-none, [hidden], script, style, template, iframe, object, svg, .${modifierLineClass}`;
const types = new Map(Object.entries({ 前綴: 'prefix', 前缀: 'prefix', 後綴: 'suffix', 后缀: 'suffix',
  傳奇: 'unique', 传奇: 'unique', 固定: 'implicit', 附魔: 'enchantment',
  已汙染: 'corrupted', 已污染: 'corrupted', 被腐化: 'corrupted', 已腐化: 'corrupted' }));

export function modifierText(node) {
  for (const element of node.querySelectorAll(hidden)) element.remove();
  for (const br of node.querySelectorAll('br')) br.replaceWith('\n');
  return node.textContent.split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n');
}

export function modifierDisplay(node, summary = false) {
  const copy = node.cloneNode(true);
  const badges = [...copy.querySelectorAll('.badge[data-tag], .badge[class*="crafting"]')];
  const tags = badges.map(badge => badge.textContent.trim()).filter(Boolean);
  const tagIds = badges.map(badge => badge.dataset.tag || '').sort();
  const values = [...copy.querySelectorAll('.mod-value')].map(value => value.textContent.trim());
  for (const badge of badges) {
    const comma = badge.previousSibling;
    if (comma?.nodeType === Node.TEXT_NODE && /^\s*,\s*$/u.test(comma.textContent)) comma.remove();
    badge.remove();
  }
  if (summary) for (const badge of copy.querySelectorAll('.badge')) badge.remove();
  const text = modifierText(copy);
  return { text, tags, tagIds, values };
}

export function formatMarkup(text, tags) {
  const template = document.createElement('template');
  template.innerHTML = text;
  const description = modifierText(template.content);
  template.innerHTML = tags.join('');
  return { text: description, tags: [...template.content.querySelectorAll('.badge')]
    .map(badge => badge.textContent.trim()).filter(Boolean) };
}

function numbers(value) {
  return value.normalize('NFKC').match(/\d+(?:\.\d+)?/gu)?.sort() ?? [];
}

function canonicalLink(link) {
  return link.getAttribute('href').replace(/^\/(?:(?:cn|tw|us)\/)?/u, '');
}

function metadata(cell) {
  const links = [...cell.querySelectorAll('a[href]')].map(canonicalLink).sort();
  const text = cell.textContent.trim();
  if (links.length) return [links, numbers(text)];
  return types.get(text) ?? text.replace(/\s+/gu, ' ').toLowerCase();
}

function references(cell) {
  const keys = [...cell.querySelectorAll('[data-hover^="?s="]')].map(node => new URLSearchParams(node.dataset.hover).get('s'));
  keys.push(...[...cell.querySelectorAll('[data-keyword]')].map(node => node.dataset.keyword));
  keys.push(...[...cell.querySelectorAll('a[href]')].map(canonicalLink));
  return new Set(keys.filter(Boolean));
}

function effectRecord(effect, context, options = {}) {
  const display = modifierDisplay(effect);
  const stats = numbers(display.values.length ? display.values.join(' ') : display.text);
  const technicalLabels = [...effect.querySelectorAll('.secondary')].map(node => node.textContent.trim()).sort();
  const identity = JSON.stringify([context, display.tagIds, technicalLabels]);
  return { effect, ...options, identity, stats, key: JSON.stringify([identity, stats]), references: references(effect),
    display: { text: display.text, tags: display.tags, name: options.name ? modifierText(options.name.cloneNode(true)) : '' } };
}

function tableRecords(table, schema, group) {
  const { effectIndex, nameIndex, kind, codeIndex, ordered } = schema;
  const records = [];
  for (const body of table.tBodies) for (const row of body.rows) {
    const effect = row.cells[effectIndex];
    if (effect?.tagName !== 'TD') continue;
    const name = row.cells[nameIndex];
    const fields = codeIndex === undefined ? [...row.cells].filter((_, i) => i !== effectIndex && i !== nameIndex).map(metadata)
      : [row.cells[codeIndex]?.textContent.trim()];
    const record = effectRecord(effect, [kind, group?.category, fields], {
      name, title: group?.title, ordered: ordered ? table : group?.ordered,
    });
    if (record.display.text) records.push(record);
  }
  return records;
}

const descriptionHeader = /^(?:Desc(?:ription)?|Modifiers?|詞綴|词缀|描述|說明|说明)$/iu;
const nameHeader = /^(?:Name|名稱|名称|名字)$/iu;
const passiveLink = ':is(a.PassiveSkills, a.AlternatePassiveSkills)[href]';
const passiveCard = `.row > .col > .d-flex > .flex-grow-1:has(> div > ${passiveLink})`;

function linkRecord(link, inline) {
  return effectRecord(link, ['linkedName', canonicalLink(link)], { inline, after: link, parent: link.parentElement });
}

function passiveRecords(root) {
  const records = [];
  for (const card of root.querySelectorAll(passiveCard)) {
    const name = card.querySelector(`:scope > div > ${passiveLink}`);
    const path = canonicalLink(name);
    records.push(linkRecord(name, false));
    for (const field of card.querySelectorAll(':scope > .property')) {
      const links = [...field.querySelectorAll('a[href]')].map(canonicalLink);
      records.push(effectRecord(field, ['passiveProperty', path, links]));
    }
    const effects = [...card.querySelectorAll(':scope > :is(.implicitMod, .explicitMod)')];
    const lines = effects.map(effect => modifierDisplay(effect));
    const text = lines.map(line => line.text).filter(Boolean).join('\n');
    if (text) {
      const effect = effects.at(-1);
      const source = name.dataset.hover?.startsWith('?s=') ? new URLSearchParams(name.dataset.hover).get('s') : null;
      // Alternate versions may share the link slug but have different tooltip IDs.
      records.push({ effect, parent: card, after: effect, key: JSON.stringify(['passiveEffects', path]),
        source,
        references: new Set(effects.flatMap(node => [...references(node)])),
        display: { text, tags: [...new Set(lines.flatMap(line => line.tags))], name: '' } });
    }
  }
  const linkedNames = `table ${passiveLink}, #TradeSearch table.filters td:nth-child(2) a[href]`;
  for (const link of root.querySelectorAll(linkedNames)) {
    if (link.textContent.trim() && !link.matches('[target="_blank"]')) records.push(linkRecord(link, true));
  }
  return records;
}

function cultivatedRecords(table) {
  const records = [];
  for (const body of table.tBodies) for (const row of body.rows) {
    const groups = [row.cells[0]?.querySelectorAll(':scope > .explicitMod'),
      row.cells[1]?.querySelectorAll('.mutatedMods > .mutatedMod > div')];
    groups.forEach((effects, index) => {
      for (const effect of effects || []) {
        records.push(effectRecord(effect, ['cultivated', index, row.sectionRowIndex], { ordered: row.cells[index] }));
      }
    });
  }
  return records;
}

export function staticModifierRecords(root) {
  const records = [];
  for (const table of root.querySelectorAll(modifierTableSelector)) {
    const headers = [...table.tHead?.rows[0]?.cells || []].map(cell => cell.textContent.trim());
    const affixTable = headers.includes('Pre/Suf') || headers.includes('Domain');
    const benchTable = headers.includes('Require') && headers.some(header => /^(?:Unlock|解鎖|解锁)$/iu.test(header));
    if (headers[0] === 'Original' && table.querySelector('.mutatedMods')) {
      records.push(...cultivatedRecords(table));
      continue;
    }
    let effectIndex = headers.findIndex(header => descriptionHeader.test(header));
    let nameIndex = headers.findIndex(header => nameHeader.test(header));
    const codeIndex = headers.indexOf('Code');
    if (headers.includes('Faction') && codeIndex > 0 && table.querySelector('.explicitMod')) {
      records.push(...tableRecords(table, { effectIndex: codeIndex - 1, nameIndex: -1, kind: 'passiveCode', codeIndex }));
      continue;
    }
    const shortTable = !affixTable && !benchTable && effectIndex >= 0 && headers.length <= 2 &&
      table.querySelector('.explicitMod, .mod-value');
    if (!affixTable && !benchTable && !shortTable) continue;
    const listedAffix = effectIndex < 0 && affixTable && nameIndex >= 0 && table.querySelector('.fa-info-circle[data-hover]');
    if (listedAffix) {
      effectIndex = nameIndex;
      nameIndex = -1;
    }
    if (effectIndex < 0) continue;
    const kind = benchTable ? 'bench' : shortTable ? 'shortAffix' : 'affix';
    // A name column in short pool tables denotes a stable group such as Prefix/Suffix.
    if (shortTable) nameIndex = -1;
    const jewelPool = table.closest('#JewelMods, #JewelCorruptMods, #VeiledJewelMods');
    records.push(...tableRecords(table, { effectIndex, nameIndex, kind, ordered: !!(shortTable || jewelPool) }));
  }
  for (const title of root.querySelectorAll(modifierGroupSelector)) {
    const modal = title.nextElementSibling;
    if (modal?.id !== title.dataset.bsTarget.slice(1)) continue;
    const category = (title.dataset.fossil ?? '').split(/\s+/u).sort().join(' ');
    for (const table of modal.querySelectorAll('.modal-body table.orig')) {
      // The site's static detail tables put level, effect and weight in that order.
      const columns = table.tHead?.rows[0]?.cells.length;
      if (columns !== 3) continue;
      records.push(...tableRecords(table, { effectIndex: 1, nameIndex: -1, kind: 'detail' },
        { title, category, ordered: title.parentElement }));
    }
  }
  records.push(...passiveRecords(root));
  return records;
}

export function verifiedModifierOrder(local, english, known) {
  if (local.length < 2 || local.length !== english.length) return false;
  const aligned = local.filter((row, i) => row.key === english[i].key).length;
  if (aligned < Math.max(2, Math.ceil(local.length * .9))) return false;
  const anchors = local.filter(row => known.has(row));
  return anchors.length > 0 && anchors.every(row => known.get(row) === english[local.indexOf(row)]);
}

function orderedCounterpart(local, english) {
  if (local.key === english.key) return true;
  if (local.identity !== english.identity || !local.stats || !english.stats) return false;
  const [longer, shorter] = local.stats.length > english.stats.length ? [local.stats, english.stats] : [english.stats, local.stats];
  const one = longer.indexOf('1');
  // English sometimes uses an article where Chinese displays a single charge or stack.
  return longer.length === shorter.length + 1 && one >= 0 &&
    longer.toSpliced(one, 1).every((number, i) => number === shorter[i]);
}

export function pairModifierMarkup(local, english) {
  const groups = new Map();
  for (const row of english) {
    if (!groups.has(row.key)) groups.set(row.key, []);
    groups.get(row.key).push(row);
  }
  const pairs = [];
  for (const row of local) {
    let candidates = groups.get(row.key);
    if (!candidates?.length) continue;
    const sameSource = row.source && candidates.filter(candidate => candidate.source === row.source);
    if (sameSource?.length) candidates = sameSource;
    const scores = candidates.map(candidate => [...row.references].filter(ref => candidate.references.has(ref)).length);
    const max = Math.max(...scores);
    const best = candidates.filter((_, i) => scores[i] === max);
    // Identical records can occur in several tables. Require one visible translation.
    if (best.every(candidate => JSON.stringify(candidate.display) === JSON.stringify(best[0].display))) {
      pairs.push([row, best[0]]);
    }
  }
  const orderedGroups = rows => {
    const result = new Map();
    for (const row of rows) {
      if (!row.ordered) continue;
      if (!result.has(row.ordered)) result.set(row.ordered, []);
      result.get(row.ordered).push(row);
    }
    return [...result.values()];
  };
  const englishOrder = orderedGroups(english);
  const known = new Map(pairs);
  for (const group of orderedGroups(local)) {
    const match = englishOrder.filter(candidate => verifiedModifierOrder(group, candidate, known));
    if (match.length !== 1) continue;
    for (const [i, row] of group.entries()) {
      if (!known.has(row) && orderedCounterpart(row, match[0][i])) pairs.push([row, match[0][i]]);
    }
  }
  return pairs;
}
