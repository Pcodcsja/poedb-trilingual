import test from 'node:test';
import assert from 'node:assert/strict';
import { extractModifierData, indexModifiers, modifierDisplayKey } from '../modifier-index.mjs';

const mod = (str, labels, fields = {}) => ({
  str,
  mod_no: labels,
  Level: 82,
  ModGenerationTypeID: '1',
  ModFamilyList: ['Life'],
  fossil_no: ['resource', 'life'],
  spawn_no: ['body_armour'],
  ...fields
});
const format = (str, tags) => ({ text: str.replace(/<[^>]+>/gu, ''), tags });

test('reads embedded JSON without evaluating page scripts', () => {
  const data = { normal: [mod('A } string with a \\ and a "quote"', [])] };
  assert.deepEqual(extractModifierData(`ready(() => new ModsView ( ${JSON.stringify(data)} ));`), data);
  assert.equal(extractModifierData('new ModsView({"normal": [broken]});'), null);
  assert.equal(extractModifierData('new ModsView({"normal": []}'), null);
});

test('matches reordered tiers with their English descriptions and tags', () => {
  const low = { Level: 20 };
  const local = { normal: [mod('+(115–129) 最大生命', ['生命']), mod('+(25–39) 最大生命', ['生命'], low)] };
  const english = { normal: [mod('+(25–39) to maximum Life', ['Life'], low), mod('+(115–129) to maximum Life', ['Life'])] };
  const rows = indexModifiers(local, english, format)('normal1Life');
  assert.deepEqual(rows.get(modifierDisplayKey('+(115–129) 最大生命', ['生命'])), {
    text: '+(115–129) to maximum Life', tags: ['Life']
  });
  assert.deepEqual(rows.get(modifierDisplayKey('+(25–39) 最大生命', ['生命'])), {
    text: '+(25–39) to maximum Life', tags: ['Life']
  });
});

test('uses the original pool and shared source link to resolve collisions', () => {
  const local = { essence: [mod('+(7–9) 的属性', ['属性'], { Name: '<a href="Some_Essence">精华</a>' })] };
  const a = mod('+(7–9) to Strength', ['Attribute'], { Name: '<a href="Some_Essence">Essence</a>' });
  const b = mod('+(7–9) to Dexterity', ['Attribute'], { Name: '<a href="Other_Essence">Other</a>' });
  const lookup = indexModifiers(local, { normal: [b], essence: [b, a] }, format);
  assert.equal(lookup('normal1Life').size, 0);
  assert.equal(lookup('essence1Life').get(modifierDisplayKey('+(7–9) 的属性', ['属性'])).text, a.str);
});

test('uses a shared modifier identifier when the localized text spells out an extra number', () => {
  const fields = { hover: '?s=stable-modifier-key' };
  const local = { hunter: [mod('你可以造成 1 個額外詛咒', [], fields)] };
  const english = { hunter: [mod('You can apply an additional Curse', [], fields)] };
  const lookup = indexModifiers(local, english, format);
  assert.equal(lookup('hunter1Life').get(modifierDisplayKey('你可以造成 1 個額外詛咒', [])).text,
    'You can apply an additional Curse');
});

test('omits ambiguous matches and leaves unmatched tiers alone', () => {
  const local = { corrupted: [
    mod('光环效果提高 10%', [], { ModGenerationTypeID: '5' }),
    mod('光环效果提高 20%', [], { ModGenerationTypeID: '5' })
  ] };
  const english = { corrupted: [
    mod('10% increased effect of your Auras', [], { ModGenerationTypeID: '5' }),
    mod('10% increased effect of Non-Curse Auras', [], { ModGenerationTypeID: '5' })
  ] };
  assert.equal(indexModifiers(local, english, format)('corrupted0Life').size, 0);
});
