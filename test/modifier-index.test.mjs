import test from 'node:test';
import assert from 'node:assert/strict';
import { extractModifierData, indexModifiers, modifierDisplayKey, modifierTierKey } from '../modifier-index.mjs';
import { pairModifierMarkup } from '../modifier-markup.mjs';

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
  const { summary: rows } = indexModifiers(local, english, format).panel('normal1Life');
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
  assert.equal(lookup.panel('normal1Life').summary.size, 0);
  assert.equal(lookup.panel('essence1Life').summary.get(modifierDisplayKey('+(7–9) 的属性', ['属性'])).text, a.str);
});

test('uses a shared modifier identifier when the localized text spells out an extra number', () => {
  const fields = { hover: '?s=stable-modifier-key' };
  const local = { hunter: [mod('你可以造成 1 個額外詛咒', [], fields)] };
  const english = { hunter: [mod('You can apply an additional Curse', [], fields)] };
  const lookup = indexModifiers(local, english, format);
  assert.equal(lookup.panel('hunter1Life').summary.get(modifierDisplayKey('你可以造成 1 個額外詛咒', [])).text,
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
  assert.equal(indexModifiers(local, english, format).panel('corrupted0Life').summary.size, 0);
});

test('indexes each modal tier by its localized name and level', () => {
  const local = { normal: [mod('+1 生命', ['生命'], { Name: '強壯的', Level: 1, Code: 'Life1' }),
    mod('+1 生命', ['生命'], { Name: '豐沛的', Level: 8, Code: 'Life2' })] };
  const english = { normal: [mod('+1 to Life', ['Life'], { Name: "Abundant", Level: 8, Code: 'Life2' }),
    mod('+1 to Life', ['Life'], { Name: "Stout", Level: 1, Code: 'Life1' })] };
  const panel = indexModifiers(local, english, format).panel('normal1Life');
  assert.equal(panel.tiers.get(modifierTierKey('+1 生命', ['生命'], '強壯的', 1)).name, 'Stout');
  assert.equal(panel.tiers.get(modifierTierKey('+1 生命', ['生命'], '豐沛的', 8)).name, 'Abundant');
});

test('matches static modifier rows by metadata and shared references across reorderings', () => {
  const row = (key, ref, text) => ({ key, references: new Set(ref ? [ref] : []), display: { text, tags: [], name: '' } });
  const local = row('resistance', 'fire', '增加火焰抗性');
  const fire = row('resistance', 'fire', 'Increased Fire Resistance');
  const cold = row('resistance', 'cold', 'Increased Cold Resistance');
  assert.deepEqual(pairModifierMarkup([local], [cold, fire]), [[local, fire]]);
  assert.deepEqual(pairModifierMarkup([row('resistance', '', '增加抗性')], [cold, fire]), []);
});

test('uses verified table order for indistinguishable jewel rows and singular wording', () => {
  const localGroup = {};
  const englishGroup = {};
  const row = (key, text, ordered, identity = key, stats = []) => ({ key, identity, stats, ordered,
    references: new Set(), display: { text, tags: [], name: '' } });
  const local = [row('anchor', '生命', localGroup), row('same', '火焰', localGroup), row('same', '冰霜', localGroup),
    row('single', '獲得 1 充能', localGroup, 'charge', ['1']),
    ...Array.from({ length: 7 }, (_, i) => row(`other${i}`, String(i), localGroup))];
  const english = [row('anchor', 'Life', englishGroup), row('same', 'Fire', englishGroup), row('same', 'Cold', englishGroup),
    row('article', 'Gain a Charge', englishGroup, 'charge', []),
    ...Array.from({ length: 7 }, (_, i) => row(`other${i}`, String(i), englishGroup))];
  const paired = new Map(pairModifierMarkup(local, english));
  assert.deepEqual(local.slice(1, 4).map(record => paired.get(record).display.text), ['Fire', 'Cold', 'Gain a Charge']);
  const moved = [english[1], english[0], ...english.slice(2)];
  assert.equal(new Map(pairModifierMarkup(local, moved)).has(local[1]), false);
});

test('prefers the exact tooltip ID for passive variants with the same linked name', () => {
  const row = (source, text) => ({ key: 'passiveEffects:Life', source, references: new Set(),
    display: { text, tags: [], name: '' } });
  const local = row('variant-a', '增加 (2—4)% 最大生命');
  const first = row('variant-a', '(2—4)% increased maximum Life');
  const second = row('variant-b', '(3—5)% increased maximum Life');
  assert.deepEqual(pairModifierMarkup([local], [second, first]), [[local, first]]);
  assert.deepEqual(pairModifierMarkup([row(null, local.display.text)], [second, first]), []);
});

test('matches implicit singular wording and uses the same translation in the crafting preview', () => {
  const localized = '擊殺時有 (5–10)% 機率獲得 1 顆暴擊球';
  const original = '(5–10)% chance to gain a Power Charge on Kill';
  const index = indexModifiers({ synthesis: [mod(localized, [])] }, { synthesis: [mod(original, [])] }, format);
  const key = modifierDisplayKey(localized, []);
  assert.equal(index.panel('synthesis1Life').summary.get(key).text, original);
  assert.equal(index.preview(key).text, original);
});
