import test from 'node:test';
import assert from 'node:assert/strict';
import { pairAffinityCards, pairEntryRows } from '../bilingual-entry.mjs';

test('matches affinity cards with the same tier values even when their order changes', () => {
  const affinity = (name, key, keywords) => ({ name, key, keywords: new Set(keywords) });
  const local = [affinity('中階冰川親和', 'Cold', ['1:frozen', '2:frozen']),
    affinity('中階冰冷親和', 'Cold', ['1:frozen', '2:infusion']), affinity('低階生命親和', 'Life', [])];
  const english = [affinity('Lesser Vitae Affinity', 'Life', []),
    affinity('Moderate Gelid Affinity', 'Cold', ['1:frozen', '2:infusion']),
    affinity('Moderate Glacial Affinity', 'Cold', ['1:frozen', '2:frozen'])];
  assert.deepEqual(pairAffinityCards(local, english).map(([, match]) => match.name),
    ['Moderate Glacial Affinity', 'Moderate Gelid Affinity', 'Lesser Vitae Affinity']);
  assert.deepEqual(pairAffinityCards([affinity('不明親和', 'Cold', ['1:frozen'])], english), []);
});

test('uses a distinguishing affinity keyword when several cards share other keywords', () => {
  const local = { key: 'Resistance', keywords: new Set(['threshold', 'ailment', 'ignite']) };
  const ignite = { key: local.key, keywords: new Set(['threshold', 'ignite', 'magnitude']) };
  const shock = { key: local.key, keywords: new Set(['threshold', 'ailment', 'shock']) };
  const chill = { key: local.key, keywords: new Set(['threshold', 'ailment', 'chill']) };
  assert.deepEqual(pairAffinityCards([local], [shock, chill, ignite]), [[local, ignite]]);
  const mixed = { key: local.key, keywords: new Set(['threshold', 'ignite', 'shock']) };
  const localShock = { key: local.key, keywords: new Set(['threshold', 'ailment', 'shock']) };
  const localChill = { key: local.key, keywords: new Set(['threshold', 'ailment', 'chill']) };
  assert.deepEqual(pairAffinityCards([mixed, localChill, localShock], [shock, chill, ignite]),
    [[localChill, chill], [localShock, shock], [mixed, ignite]]);
});

const row = (section, kind, text, numbers = []) => ({ section, kind, text, numbers });
const pairs = (local, english) => pairEntryRows(local, english).map(([a, b]) => [a.text, b.text]);

test('pairs skill stages and different kinds of effects within each stage', () => {
  assert.deepEqual(pairs([
    row(0, 'property', '等阶：9', [9]),
    row(1, 'explicitMod', '每个弹夹装填 5 发弩箭', [5]),
    row(2, 'explicitMod', '发射 3 支弩箭', [3]),
    row(2, 'qualityMod', '增加效果范围')
  ], [
    row(0, 'property', 'Tier: 9', [9]),
    row(1, 'explicitMod', '5 Bolts loaded per clip', [5]),
    row(2, 'explicitMod', 'Fires 3 Bolts', [3]),
    row(2, 'qualityMod', 'Increased Area of Effect')
  ]), [
    ['等阶：9', 'Tier: 9'],
    ['每个弹夹装填 5 发弩箭', '5 Bolts loaded per clip'],
    ['发射 3 支弩箭', 'Fires 3 Bolts'],
    ['增加效果范围', 'Increased Area of Effect']
  ]);
});

test('uses displayed values to resolve reordered stats and suppresses already-English text', () => {
  assert.deepEqual(pairs([
    row(0, 'property', '护甲：119', [119]),
    row(0, 'property', '闪避：109', [109]),
    row(1, 'explicitMod', 'Already in English')
  ], [
    row(0, 'property', 'Evasion: 109', [109]),
    row(0, 'property', 'Armour: 119', [119]),
    row(1, 'explicitMod', 'Already in English')
  ]), [['护甲：119', 'Armour: 119'], ['闪避：109', 'Evasion: 109']]);
});

test('omits ambiguous and mismatched values when detail and hover cards differ', () => {
  assert.deepEqual(pairs([
    row(0, 'property', '消耗：24 魔力', [24]),
    row(1, 'explicitMod', '效果一'),
    row(1, 'explicitMod', '效果二'),
    row(1, 'qualityMod', '品质提高')
  ], [
    row(0, 'property', 'Cost: (24–63) Mana', [24, 63]),
    row(1, 'explicitMod', 'Single effect'),
    row(1, 'qualityMod', 'Increased Quality')
  ]), [['品质提高', 'Increased Quality']]);
});

test('pairs a rolled preview with its English ranges even when English has an extra technical label', () => {
  const local = [
    row('0/2', 'explicitMod', '增加93%閃避值'),
    row('0/2', 'explicitMod', '+60精魂'),
    row('0/2', 'explicitMod', '+53%冰冷抗性'),
    row('0/2', 'explicitMod', '存在範圍的範圍加倍')
  ];
  const english = [
    row('0/2', 'explicitMod', '(80-100)% increased Evasion Rating'),
    row('0/2', 'explicitMod', '+60 to Spirit'),
    row('0/2', 'explicitMod', '+(50-75)% to Cold Resistance'),
    row('0/2', 'explicitMod', 'Presence Radius is doubled'),
    row('0/2', 'explicitMod', '[Packleader]')
  ];
  const result = pairEntryRows(local, english, { allowRolledValues: true });
  assert.deepEqual(result.map(([source, match]) => [source.text, match.text]), [
    ['增加93%閃避值', '93% increased Evasion Rating'],
    ['+60精魂', '+60 to Spirit'],
    ['+53%冰冷抗性', '+53% to Cold Resistance'],
    ['存在範圍的範圍加倍', 'Presence Radius is doubled']
  ]);
  assert.equal(result[0][1].original, '(80-100)% increased Evasion Rating');
});

test('avoids attaching another roll or technical flag to an incompatible or ambiguous line', () => {
  const local = [
    row('0/2', 'explicitMod', '增加130%閃避值'),
    row('0/2', 'explicitMod', '+53%冰冷抗性'),
    row('0/2', 'explicitMod', '存在範圍的範圍加倍')
  ];
  const english = [
    row('0/2', 'explicitMod', '(80-100)% increased Evasion Rating'),
    row('0/2', 'explicitMod', '+(50-75)% to Cold Resistance'),
    row('0/2', 'explicitMod', '+(50-75)% to Fire Resistance'),
    row('0/2', 'explicitMod', '[Packleader]')
  ];
  assert.deepEqual(pairEntryRows(local, english, { allowRolledValues: true }), []);
});
