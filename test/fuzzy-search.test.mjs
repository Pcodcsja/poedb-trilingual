import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCatalog, searchCatalog } from '../core.mjs';
import { fuzzySearchCatalog } from '../fuzzy-search.mjs';

const row = (value, label) => ({ value, label });
const catalog = buildCatalog({
  cn: [row('Fireball', '火球'), row('Vaal_Fireball', '瓦尔：火球'), row('Divine_Orb', '神圣石'), row('Burning_Damage', '燃烧')],
  tw: [row('Uhtreds_Rite', '烏特雷的儀式'), row('Uhtreds_Omen', '烏特雷的徵兆'),
    row('Fireball', '火球'), row('Vaal_Fireball', '瓦爾：火球'), row('Divine_Orb', '神聖石'),
    row('Burning_Damage', '燃燒'), row('Searing_Flame_III', '燒灼烈焰 III'), row('Repeat', '重複')],
  us: [row('Uhtreds_Rite', "Uhtred's Rite"), row('Uhtreds_Omen', "Uhtred's Omen"),
    row('Fireball', 'Fireball'), row('Vaal_Fireball', 'Vaal Fireball'), row('Divine_Orb', 'Divine Orb'),
    row('Burning_Damage', 'Combustion'), row('Searing_Flame_III', 'Searing Flame III'), row('Repeat', 'Repeat')],
});
const paths = (query, limit) => fuzzySearchCatalog(catalog, query, limit).map(entry => entry.path);

test('retains existing exact ranking and does not repeat trilingual results', () => {
  assert.deepEqual(paths('火球'), searchCatalog(catalog, '火球').map(entry => entry.path));
  assert.deepEqual(paths('Fireball', 1), ['Fireball']);
  assert.deepEqual(paths('烧'), ['Burning_Damage', 'Searing_Flame_III']);
  assert.ok(paths('烧灼').includes('Searing_Flame_III'));
  assert.equal(paths('烏特雷').filter(path => path === 'Uhtreds_Rite').length, 1);
});

test('matches simplified and traditional characters, including mixed and homophonic input', () => {
  for (const query of ['乌特雷', '屋特雷', '乌特雷的儀式', '烏特雷的仪式']) {
    assert.ok(paths(query).includes('Uhtreds_Rite'), query);
  }
  assert.ok(paths('神聖石').includes('Divine_Orb'));
});

test('accepts contiguous pinyin and alternate character readings', () => {
  for (const query of ['wutelei', 'wu te lei', 'wūtèléi', 'wuteleideyishi']) {
    assert.ok(paths(query).includes('Uhtreds_Rite'), query);
  }
  assert.deepEqual(paths('chongfu'), ['Repeat']);
  assert.deepEqual(paths('zhongfu'), ['Repeat']);
  assert.deepEqual(paths('shen sheng shi'), ['Divine_Orb']);
});

test('falls back to a small number of mistakes, omissions and adjacent swaps', () => {
  for (const query of ['屋特雷儀式', '乌特蕾仪式', '烏雷特的儀式']) {
    assert.equal(paths(query)[0], 'Uhtreds_Rite', query);
  }
  for (const query of ['fierball', 'firebalx', 'divneorb']) {
    assert.equal(paths(query)[0], query === 'divneorb' ? 'Divine_Orb' : 'Fireball', query);
  }
  assert.deepEqual(paths('无关'), []);
  assert.deepEqual(paths('qzx'), []);
  assert.deepEqual(paths(''), []);
});
