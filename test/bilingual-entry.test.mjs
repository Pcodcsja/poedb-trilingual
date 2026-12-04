import test from 'node:test';
import assert from 'node:assert/strict';
import { pairEntryRows } from '../bilingual-entry.mjs';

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
