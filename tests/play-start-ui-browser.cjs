const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { chromium, webkit } = require('playwright');

const origin = 'https://chameleonjp-lab.github.io';
const startTime = Date.parse('2026-12-10T14:59:59Z');
const gamePath = '/johba/';
const dbName = 'chameleonjp-lab:pre-client-start-backup:v1:johba';
const modulePath = '/chameleonjp_lab/play-start.js';

async function main() {
  const engine = process.env.BROWSER_ENGINE === 'webkit' ? webkit : chromium;
  const browser = await engine.launch(engine === chromium ? {
    executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  } : {});
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const html = await readFile(resolve(__dirname, '../index.html'), 'utf8');
    const attempts = [];
    const errors = [];
    await context.route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.origin === origin && u.pathname === gamePath) {
        return route.fulfill({ contentType: 'text/html', body: html });
      }
      if (u.origin === origin && u.pathname === modulePath) {
        attempts.push(u.href);
        return route.fulfill({ contentType: 'text/javascript', body: `
          export const PLAY_START_DURABLE_HANDOFF = 1;
          export function recordPlayStart(slug, receipt) {
            window.calls.push({ slug, receipt, method: 'sync' });
            return false;
          }
          recordPlayStart.durable = async (slug, receipt) => {
            window.calls.push({ slug, receipt, method: 'durable' });
            return new Promise(resolve => { window.acknowledge = resolve; });
          };
        ` });
      }
      if (u.origin === 'https://cdn.jsdelivr.net' && /^\/npm\/three@0\.184\.0\/build\/[\w.]+\.js$/.test(u.pathname)) {
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'text/javascript',
          body: await readFile(resolve(__dirname, '../node_modules/three/build', u.pathname.split('/').pop())),
        });
      }
      // No ranking, analytics, or other requests can leave the browser.
      return route.abort();
    });
    await context.addInitScript(({ startTime }) => {
      const first = location.search === '?window=first';
      Date.now = () => startTime + (first ? 0 : 120000);
      Object.defineProperty(navigator, 'onLine', { get: () => !first });
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (String(key).startsWith('johba:play-start-handoff:v1:')) {
          throw new DOMException('play-start quota', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
      window.calls = [];
      window.countWarnings = [];
      window.addEventListener('johba-count-warning', e => window.countWarnings.push(e.detail.code));
    }, { startTime });
    async function open(label) {
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + gamePath + '?window=' + label);
      return page;
    }
    const backup = page => page.evaluate(async dbName => {
      const req = indexedDB.open(dbName);
      const db = await new Promise((resolve, reject) => {
        req.onupgradeneeded = () => req.transaction.abort();
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      }).catch(e => {
        if (e?.name === 'AbortError') return null;
        throw e;
      });
      if (!db) return [];
      try {
        const store = db.transaction('receipts').objectStore('receipts');
        const get = method => new Promise((resolve, reject) => {
          const r = store[method]();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
        const [ids, rows] = await Promise.all([get('getAllKeys'), get('getAll')]);
        return ids.map((id, i) => ({ id, ...JSON.parse(rows[i]) }));
      } finally { db.close(); }
    }, dbName);
    async function until(read, predicate) {
      for (let i = 0; i < 80; ++i) {
        const value = await read();
        if (predicate(value)) return value;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail('Expected durable receipt transition did not occur');
    }
    const first = await open('first');
    await first.locator('#splash').waitFor({ state: 'detached' });
    await first.fill('#playerName', '');
    await first.click('#btnStart');
    await first.locator('#screenCond').waitFor({ state: 'visible' });
    assert.deepEqual(await backup(first), [], 'race setup is not a play');
    await first.click('#btnGoEntries');
    for (let i = 0; i < 3; ++i) await first.click('#check_' + i);
    await first.click('#btnApply');
    await first.locator('#btnGoGate').waitFor({ state: 'visible', timeout: 20000 });
    assert.deepEqual(await backup(first), [], 'lottery is not a play');
    await first.click('#btnGoGate');
    await first.locator('#screenGate').waitFor({ state: 'visible' });
    await first.locator('#screenGate').evaluate(gate => {
      for (let i = 0; i < 3; ++i) gate.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    assert.deepEqual(await backup(first), [], 'closed starting gate is not a play');
    await first.locator('#hud').waitFor({ state: 'visible', timeout: 15000 });
    const [row] = await until(() => backup(first), rows => rows.length === 1);
    assert.match(row.id, /^[a-f0-9-]{36}$/);
    assert.equal(row.startedAt, startTime);
    assert.equal(attempts.length, 0);
    await first.close();

    const expected = [{
      slug: 'johba',
      receipt: { id: row.id, mode: 'default', startedAt: startTime },
      method: 'durable',
    }];
    const second = await open('second');
    await second.waitForFunction(() => typeof window.acknowledge === 'function');
    assert.deepEqual(await second.evaluate(() => window.calls), expected);
    assert.deepEqual(await backup(second), [row], 'the source survives until durable ACK');
    await second.evaluate(() => window.acknowledge(false));
    await second.waitForFunction(() => window.countWarnings.includes('start_handoff_deferred'));
    assert.deepEqual(await backup(second), [row], 'a rejected ACK must not clear the source');
    await second.close();

    const third = await open('third');
    await third.waitForFunction(() => typeof window.acknowledge === 'function');
    assert.deepEqual(await third.evaluate(() => window.calls), expected);
    await third.evaluate(() => window.acknowledge(true));
    await until(() => backup(third), rows => rows.length === 0);
    await third.reload();
    await third.locator('#btnStart').waitFor({ state: 'visible' });
    await third.evaluate(() => window.dispatchEvent(new Event('online')));
    await third.waitForLoadState('networkidle');
    assert.deepEqual(await third.evaluate(() => window.calls), []);
    assert.equal(attempts.length, 2);
    assert.deepEqual(errors, []);
    console.log('setup / lottery / gate wait=0; actual race=1; IDB-only after reopen preserves UUID/JST day; durable ACK clears; no resend; production writes=0');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
