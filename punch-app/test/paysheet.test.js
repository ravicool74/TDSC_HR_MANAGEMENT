'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('../public/vendor/xlsx-0.18.5.js');
require('../public/hr-paysheet.js');

const { calc, worksheet, read, monthInName } = globalThis.tdscSheet;
const DAYS = { P: 21, A: 0, H: 0, PL: 2, UL: 0, WO: 5, HL: 2 };
const row = (over) => calc({ days: DAYS, pay: { basic: 9000, special: 500 }, wd: 23, epfCut: true, esiCut: true, ...over });

test('a full month earns the full basic and its percentages', () => {
  const s = row();
  assert.deepEqual([s.total, s.paidDays, s.basic, s.da, s.hra, s.epf, s.esi, s.adm], [30, 23, 9000, 2610, 630, 2160, 360, 90]);
  assert.deepEqual([s.gross, s.deductions, s.net], [15350, 2610, 12740]);
});

test('absent days shrink the basic, and each amount is rounded to the rupee', () => {
  const s = row({ days: { ...DAYS, P: 18, A: 2, H: 1 } });
  assert.equal(s.paidDays, 20.5);
  assert.deepEqual([s.basic, s.da, s.hra, s.epf, s.esi, s.adm], [8022, 2326, 562, 1925, 321, 80]);
  assert.equal(row({ days: { ...DAYS, P: 0, PL: 0 } }).basic, 0);
  // 50 x 29% is 14.5, which Excel rounds up.
  assert.equal(row({ pay: { basic: 50 } }).da, 15);
});

test('staff without PF or ESI keep those amounts, and advances and deposits come off', () => {
  const s = row({ epfCut: false, esiCut: false, pay: { basic: 9000, special: 500, advPaid: 700, deposit: 200, recover: 1000 } });
  assert.deepEqual([s.gross, s.deductions, s.net], [16050, 1200, 14850]);
});

test('a downloaded sheet holds the formulas and reads back the same', () => {
  const list = [
    { name: 'Asha', role: 'Manager', sheet: row({ epfCut: false, esiCut: false, pay: { basic: 9000, recover: 300, instalment: '2/5' } }) },
    { name: 'Ravi', role: 'Operator', sheet: row({ days: { ...DAYS, P: 20, A: 1 } }) },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, worksheet([{ branch: 'Main', rows: list }], { company: 'TDSC', month: 'June 2026' }), 'June 2026');
  const back = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }));
  const ws = back.Sheets['June 2026'];
  assert.equal(ws.N5.f, 'ROUND(M5/23*L5,0)');
  assert.equal(ws.AF7.v, list[0].sheet.net + list[1].sheet.net);
  const got = read(XLSX, back);
  assert.equal(got.wd, 23);
  assert.deepEqual(got.rows.map((r) => [r.name, r.branch, r.epfCut, r.esiCut, r.net]), [
    ['Asha', 'Main', false, false, list[0].sheet.net],
    ['Ravi', 'Main', true, true, list[1].sheet.net],
  ]);
  assert.deepEqual([got.rows[0].instalment, got.rows[0].recover, got.rows[1].days.A], ['2/5', 300, 1]);
});

test('files without a salary sheet are refused, and the month comes from the file name', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Phone'], ['Asha', 1]]), 'A');
  assert.equal(read(XLSX, wb), null);
  assert.equal(monthInName('Jun 2026 SALARY.xlsx'), '2026-06');
  assert.equal(monthInName('salary final.xlsx'), null);
});
