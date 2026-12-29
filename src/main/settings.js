'use strict';
/** Persistent settings stored as JSON in the app's user-data folder. */
const fs = require('fs');
const path = require('path');
const DEFAULTS = require('../core/defaults');
const { DEFAULT_RULES } = require('../core/engine');

const HOURS_MIN = 4, HOURS_MAX = 72; // sane range for maxShiftHours; 0 or huge values break the pairing model

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function sanitize(s) {
  const out = clone(DEFAULTS);
  if (!s || typeof s !== 'object') return out;
  if (typeof s.orgName === 'string') out.orgName = s.orgName.slice(0, 200);
  if (typeof s.autoCheckUpdates === 'boolean') out.autoCheckUpdates = s.autoCheckUpdates;
  if (s.employees && typeof s.employees === 'object') {
    out.employees = {};
    for (const [k, v] of Object.entries(s.employees)) {
      const name = String(v || '').trim();
      if (name) out.employees[String(k).trim()] = name.slice(0, 120);
    }
  }
  if (s.employeeShifts && typeof s.employeeShifts === 'object') {
    out.employeeShifts = {};
    for (const [k, v] of Object.entries(s.employeeShifts)) {
      const names = Array.isArray(v) ? v.map((x) => String(x).slice(0, 60)).filter(Boolean).slice(0, 20) : [];
      if (names.length) out.employeeShifts[String(k).trim()] = names;
    }
  }
  if (Array.isArray(s.templates)) {
    out.templates = s.templates
      .filter((t) => t && t.name && t.start && t.end)
      .map((t) => ({ name: String(t.name).slice(0, 60), start: String(t.start), end: String(t.end), nextDay: !!t.nextDay }));
  }
  if (Array.isArray(s.clockRules)) {
    out.clockRules = s.clockRules
      .filter((r) => r && r.from && r.to)
      .map((r) => ({ from: String(r.from), to: String(r.to), offset: Math.round(Number(r.offset) || 0), note: String(r.note || '').slice(0, 120) }));
  }
  out.rules = { ...DEFAULT_RULES };
  if (s.rules && typeof s.rules === 'object') {
    for (const k of Object.keys(DEFAULT_RULES)) {
      if (k in s.rules) {
        out.rules[k] = typeof DEFAULT_RULES[k] === 'boolean' ? !!s.rules[k] : Math.max(0, Number(s.rules[k]) || 0);
      }
    }
  }
  out.rules.maxShiftHours = Math.min(HOURS_MAX, Math.max(HOURS_MIN, out.rules.maxShiftHours));
  if (Array.isArray(s.lastFiles)) out.lastFiles = s.lastFiles.filter((p) => typeof p === 'string').slice(0, 20);
  return out;
}

/**
 * Reads a settings backup file. Returns only the sections the file contains, so restoring
 * never resets anything else, and rejects files that are not a backup of this app.
 */
function parseBackup(text) {
  let raw = null;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* reported below */ }
  const keys = ['orgName', 'autoCheckUpdates', 'employees', 'employeeShifts', 'templates', 'clockRules', 'rules'];
  const present = raw && typeof raw === 'object' ? keys.filter((k) => k in raw) : [];
  if (!present.some((k) => ['employees', 'templates', 'clockRules', 'rules'].includes(k))) {
    throw new Error('این فایل، پشتیبان تنظیمات این برنامه نیست.');
  }
  const clean = sanitize(raw);
  return Object.fromEntries(present.map((k) => [k, clean[k]]));
}

class SettingsStore {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = this.load();
  }

  load() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch { return sanitize(null); } // first run
    try {
      return sanitize(JSON.parse(text));
    } catch (err) {
      // Keep the damaged file: the next save would otherwise erase names and shifts for good
      console.error('settings.json is damaged', err);
      try { fs.renameSync(this.file, `${this.file}.damaged-${Date.now()}`); } catch { /* best effort */ }
      return sanitize(null);
    }
  }

  save(next) {
    this.data = sanitize({ ...this.data, ...next });
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file); // atomic replace: a crash never leaves a half-written file
    return this.data;
  }

  reset(keys) {
    const d = clone(DEFAULTS);
    const patch = {};
    for (const k of keys) patch[k] = d[k];
    return this.save(patch);
  }
}

module.exports = { SettingsStore, sanitize, parseBackup };
