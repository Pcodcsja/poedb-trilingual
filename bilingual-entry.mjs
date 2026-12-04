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
  const tabCard = main.querySelector('.tab-content > .tab-pane:first-child')?.querySelector(cardSelector);
  if (tabCard) return tabCard;
  // PoEDB also places the item's card directly after its tab marker when there is a single view.
  const standalone = main.querySelector(':scope > [data-tabname] + h3 + .my-2, :scope > [data-tabname] + .py-2');
  return standalone?.querySelector(':scope > .d-flex > ' + cardSelector) || null;
}

export function previewEntryCard(root) {
  return root.querySelector(cardSelector);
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

export function parseEnglishEntry(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return primaryEntryCard(template.content) || previewEntryCard(template.content);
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

export function pairEntryRows(local, english) {
  const pairs = [];
  const counterparts = groupRows(english);
  for (const [key, rows] of groupRows(local)) {
    const candidates = counterparts.get(key) || [];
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

function fields(card, includeStages) {
  const rows = [];
  const add = (node, section, kind) => {
    if (!node || node.matches(hidden)) return;
    const text = textOf(node);
    if (text) rows.push({ node, section, kind, text, numbers: statValues(node) });
  };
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

export function addEnglishEntryLines(card, english) {
  if (!cardTypes.some(type => card.classList.contains(type) && english.classList.contains(type))) return;
  const count = card => card.querySelectorAll(':scope > .content > .Stats').length;
  const includeStages = count(card) === count(english);
  for (const [local, translation] of pairEntryRows(fields(card, includeStages), fields(english, includeStages))) {
    if (local.node.querySelector(':scope > .' + lineClass)) continue;
    const line = card.ownerDocument.createElement('span');
    line.className = lineClass;
    line.lang = 'en';
    line.dir = 'ltr';
    line.textContent = translation.text;
    local.node.append(line);
  }
}
