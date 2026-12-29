'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');
const { decodeText } = require('../src/core/text');
const { parseAttLog } = require('../src/core/parser');
const { processAll } = require('../src/core/engine');
const { buildReport } = require('../src/core/report');
const { writeExcel, readEmployeeList } = require('../src/export/excel');
const { SettingsStore, sanitize, parseBackup } = require('../src/main/settings');

const tmpDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('decodeText: UTF-8, UTF-16 LE/BE and Windows-1256', () => {
  const s = '1001,علی رضایی';
  assert.equal(decodeText(Buffer.from(`\uFEFF${s}`, 'utf8')), s);
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')])), s);
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(s, 'utf16le').swap16()])), s);
  assert.equal(decodeText(Buffer.from([0x31, 0x2c, 0xda, 0xe1, 0xed])), '1,علي');
});

test('parser rejects dates that do not exist', () => {
  const { punches, errors } = parseAttLog('1\t2025-02-31 08:00:00\n1\t2024-02-29 08:00:00\n1\t2025-02-29 08:00:00');
  assert.equal(punches.length, 1);
  assert.equal(errors.length, 2);
});

test('employee list: rich text and formula cells in Excel, quoted CSV', async (t) => {
  const dir = tmpDir(t);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('a');
  ws.addRow(['کد', 'نام']);
  ws.addRow([1001, { richText: [{ text: 'علی ' }, { text: 'رضایی', font: { bold: true } }] }]);
  ws.addRow(['0012', { formula: 'A1', result: 'مریم' }]);
  await wb.xlsx.writeFile(path.join(dir, 'e.xlsx'));
  assert.deepEqual(await readEmployeeList(path.join(dir, 'e.xlsx')), { 1001: 'علی رضایی', 12: 'مریم' });
  fs.writeFileSync(path.join(dir, 'e.csv'), '"code","name"\r\n"1001","Ali"\r\n1002;Sara\r\n');
  assert.deepEqual(await readEmployeeList(path.join(dir, 'e.csv')), { 1001: 'Ali', 1002: 'Sara' });
});

test('Excel export: three RTL sheets with real time values', async (t) => {
  const dir = tmpDir(t);
  const settings = { employees: { 1: 'تست' }, templates: [{ name: 'اداری', start: '07:45', end: '15:45' }] };
  const rows = ['01', '02', '05'].flatMap((d) => [`1\t2025-07-${d} 07:55:00\t1\t255\t1\t0`, `1\t2025-07-${d} 16:45:00\t1\t255\t1\t0`]);
  const rep = buildReport(processAll(parseAttLog(rows.join('\n')).punches, settings), settings, {});
  const file = path.join(dir, 'r.xlsx');
  await writeExcel(rep, file);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['خلاصه', 'جزئیات شیفت‌ها', 'ترددهای خام']);
  assert.ok(wb.worksheets.every((w) => w.views[0].rightToLeft));
  const sum = wb.worksheets[0];
  assert.equal(sum.getCell('A2').value, 1);
  assert.equal(sum.getCell('E2').numFmt, '[h]:mm');
  // 3 × 8:50 worked — exceljs returns time cells as dates counted from 1899-12-30
  const v = sum.getCell('E2').value;
  const minutes = v instanceof Date ? (v.getTime() - Date.UTC(1899, 11, 30)) / 60000 : v * 1440;
  assert.equal(Math.round(minutes), 3 * 530);
  assert.equal(wb.worksheets[1].rowCount, 4);
  assert.equal(wb.worksheets[2].rowCount, 7);
});

test('settings: a damaged file is kept aside, limits are enforced', (t) => {
  const dir = tmpDir(t);
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"employees":{"1":"ع');
  const store = new SettingsStore(dir);
  store.save({ orgName: 'x' });
  const kept = fs.readdirSync(dir).filter((f) => f.includes('.damaged-'));
  assert.equal(kept.length, 1);
  assert.match(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), /employees/);
  assert.equal(new SettingsStore(dir).data.orgName, 'x');
  assert.equal(sanitize({ rules: { maxShiftHours: 0 } }).rules.maxShiftHours, 4);
  assert.equal(sanitize({ rules: { maxShiftHours: 1e9 } }).rules.maxShiftHours, 72);
});

test('settings backup: unrelated JSON is rejected, missing sections stay untouched', () => {
  assert.throws(() => parseBackup('{"name":"package"}'));
  assert.throws(() => parseBackup('not json'));
  const patch = parseBackup('{"employees":{"1":"علی"},"lastFiles":["/x"]}');
  assert.deepEqual(patch, { employees: { 1: 'علی' } });
});
