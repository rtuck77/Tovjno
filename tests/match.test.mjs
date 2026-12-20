// Тестове на сверката. Пускат се с: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, sim, num, parseTable, reconcile, bestRow, groupCounted } from '../public/match.js';

test('нормализиране: едно и също име, различно изписване', () => {
  assert.equal(norm('Кока-Кола 1,5 Л.'), norm('кока кола 1.5л'));
  assert.equal(norm('  Вода   „Девин“ 0,5 л '), 'вода девин 0.5л');
});

test('сходство: дребни грешки минават, различен обем не', () => {
  assert.ok(sim('Лепило за плочки 25кг', 'Лепило за плочки 25 кг') === 1);
  assert.ok(sim('Тръба PVC Ф50', 'Тръба PVC Ф 50') > 0.8);
  assert.ok(sim('Бира Загорка 0.5л', 'Бира Загорка 1.5л') < 0.6);
  assert.ok(sim('Олио Бисер', 'Захар Захарни заводи') < 0.4);
});

test('числа с запетая и единици', () => {
  assert.equal(num('12,5'), 12.5);
  assert.equal(num('24 бр.'), 24);
  assert.equal(num('—'), null);
});

test('CSV с „;“ и български заглавия', () => {
  const t = 'Код;Наименование;Мярка;Количество\n1001;Кола 2л;бр.;24\n1002;"Вода ""Девин"" 1,5л";бр.;12,0\n';
  const r = parseTable(t);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.rows[0], { name: 'Кола 2л', code: '1001', qty: 24, unit: 'бр.' });
  assert.equal(r.rows[1].name, 'Вода "Девин" 1,5л');
  assert.equal(r.rows[1].qty, 12);
});

test('копирано от Excel (табулации, без заглавия)', () => {
  const r = parseTable('Тръба PVC Ф50\t45\nЛепило 25кг\t12\nГипскартон\t30');
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[2].name, 'Гипскартон');
  assert.equal(r.rows[1].qty, 12);
});

test('CSV със запетаи и кавички', () => {
  const r = parseTable('name,qty\n"Болт М8, поцинкован",100\nШайба,200');
  assert.equal(r.rows[0].name, 'Болт М8, поцинкован');
  assert.equal(r.rows[1].qty, 200);
});

const LIST = [
  { name: 'Кола 2л', code: '', qty: 24, unit: 'бр.' },
  { name: 'Вода 1,5л', code: '', qty: 12, unit: 'бр.' },
  { name: 'Сок портокал 1л', code: '', qty: 10, unit: 'бр.' },
  { name: 'Бира 0,5л', code: '', qty: 6, unit: 'бр.' },
];
const RECS = [
  { item: 'кола 2 л', cnt: 20 }, { item: 'Кола 2л', cnt: 4 },   // две зони = 24
  { item: 'Вода 1.5 л', cnt: 9 },                                // липса 3
  { item: 'Сок портокал 1л', cnt: 11 },                          // излишък 1
  { item: 'Чипс 150г', cnt: 5 },                                 // не е в списъка
];

test('сверка: съвпада, липса, излишък, не е броен, не е в списъка', () => {
  const { rows } = reconcile(LIST, RECS);
  const by = (n) => rows.find((r) => r.name === n);
  assert.equal(by('Кола 2л').status, 'ok');
  assert.equal(by('Кола 2л').got, 24);
  assert.equal(by('Вода 1,5л').status, 'short');
  assert.equal(by('Вода 1,5л').diff, -3);
  assert.equal(by('Сок портокал 1л').status, 'over');
  assert.equal(by('Бира 0,5л').status, 'missing');
  assert.equal(by('Бира 0,5л').diff, -6);
  const extra = rows.filter((r) => r.status === 'extra');
  assert.equal(extra.length, 1);
  assert.equal(extra[0].item, 'Чипс 150г');
});

test('ръчна връзка печели и може да маха съвпадение', () => {
  const key = groupCounted(RECS).find((g) => g.item === 'Чипс 150г').key;
  const { rows } = reconcile(LIST, RECS, { 3: key, 0: null });
  assert.equal(rows.find((r) => r.name === 'Бира 0,5л').item, 'Чипс 150г');
  assert.equal(rows.find((r) => r.name === 'Кола 2л').status, 'missing');
  assert.equal(rows.filter((r) => r.status === 'extra').map((r) => r.item)[0], 'кола 2 л');
});

test('еднакъв код свързва дори при различно име', () => {
  const { rows } = reconcile([{ name: 'Артикул А', code: '555', qty: 3 }], [{ item: 'Нещо съвсем различно', cnt: 3, code: '555' }]);
  assert.equal(rows[0].status, 'ok');
});

test('подсказка при броене', () => {
  assert.equal(bestRow(LIST, 'вода 1.5л').qty, 12);
  assert.equal(bestRow(LIST, 'цимент'), null);
});
