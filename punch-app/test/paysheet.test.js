'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
  assert.equal(ws.AG7.v, list[0].sheet.net + list[1].sheet.net);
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

/** Fills the staff template the way a person would, by heading, and reads it back. */
function fill(rows, top = {}) {
  const wb = XLSX.read(fs.readFileSync(path.join(__dirname, '../public/tdsc-staff-template.xlsx')));
  const ws = wb.Sheets.Staff;
  const heads = XLSX.utils.sheet_to_json(ws, { header: 1, range: 5 })[0];
  rows.forEach((row, i) => {
    for (const [head, v] of Object.entries(row)) {
      assert.ok(heads.includes(head), head);
      ws[XLSX.utils.encode_cell({ r: 6 + i, c: heads.indexOf(head) })] = { t: typeof v === 'number' ? 'n' : 's', v };
    }
  });
  for (const [at, v] of Object.entries(top)) ws[at] = { t: typeof v === 'number' ? 'n' : 's', v };
  return read(XLSX, wb);
}

test('the staff template reads back every kind of detail', () => {
  const got = fill([{
    'Staff ID': 'T9', Name: 'Asha', Branch: 'Main', 'Mobile Number': '+91 90000 00001', 'Joining Date': '05/04/2025', 'Date of Birth': 36000, 'Login PIN': '012345',
    'PAN Number': 'abcde1234f', 'Bank Account Number': '1234567890123456', 'IFSC Code': 'BKID0000001',
    Present: 21, 'Paid Leave': 2, 'Basic Salary': 9000, 'Special Pay': 500, 'Arrear Pay': 1000,
    'Old Advance Balance': 5000, 'Advance Given in Month': 200, 'Advance Details': 'Cash', 'Advance Payment': 700, 'Advance Recovery': 300, 'EPF Cut (Yes/No)': 'No',
  }], { B2: 'Nov 2026', B3: 23 });
  assert.deepEqual([got.template, got.month, got.wd, got.rows.length], [true, '2026-11', 23, 1]);
  const [r] = got.rows;
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.code, r.phone, r.pin, r.joinDate], ['T9', '9000000001', '012345', '2025-04-05']);
  assert.deepEqual(r.info, { dob: '1998-07-24', pan: 'ABCDE1234F', account: '1234567890123456', ifsc: 'BKID0000001' });
  assert.deepEqual([r.arrear, r.advOpen, r.advance, r.advanceNote, r.advPaid, r.recover], [1000, 5000, 200, 'Cash', 700, 300]);
  assert.deepEqual([r.epfCut, r.esiCut, r.conv], [false, null, null]);
  assert.equal(calc({ days: r.days, pay: r, wd: 23, epfCut: false, esiCut: true }).gross, 9000 + 2610 + 630 + 2160 + 360 + 90 + 500 + 1000 + 700);
});

test('the staff template explains what is wrong in a row', () => {
  const { rows, month } = fill([
    { Name: 'Asha', 'Mobile Number': '123', 'Joining Date': '31-02-2025', 'Basic Salary': 'nine', 'Bank Account Number': 1255001500009780 },
    { 'Staff ID': 'T2' },
    { Name: 'Ravi' },
  ]);
  assert.equal(rows[0].errors.length, 4);
  assert.match(rows[0].errors.join(), /Excel has changed its last digits/);
  assert.deepEqual(rows[1], { name: 'Row 8', errors: ['Name is empty'] });
  assert.deepEqual([rows[2].errors, rows[2].days, month], [[], null, null]);
});
