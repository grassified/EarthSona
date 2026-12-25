import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

let server, browser;
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  browser = await chromium.launch();
});
after(async () => {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
});

const portrait = { width: 412, height: 786 };
const landscape = { width: 866, height: 308 };
async function openPlayer(t, mobile = false) {
  const url = server.resolvedUrls.local[0];
  const context = await browser.newContext({
    locale: 'en-US', serviceWorkers: 'block',
    ...(mobile && { viewport: portrait, isMobile: true, hasTouch: true }),
  });
  t.after(() => context.close());
  const errors = [];
  await context.route('**/*', route => {
    const request = new URL(route.request().url());
    if (request.origin === new URL(url).origin) return route.continue();
    errors.push('External request to ' + request.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(observeOutput);
  await page.goto(url);
  await ready(page, 'night');
  return page;
}

function ready(page, dataset) {
  return page.locator(`[data-active-dataset="${dataset}"] [data-transport][aria-disabled="false"]`).waitFor();
}

// Passive branch off the actual destination feed. Keep the original connection and Web Audio clock.
function observeOutput() {
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, ...args) {
    const result = connect.call(this, destination, ...args);
    if (destination === this.context.destination) {
      const meter = this.context.createAnalyser();
      connect.call(this, meter);
      const samples = new Float32Array(meter.fftSize);
      window.outputRms = () => {
        meter.getFloatTimeDomainData(samples);
        return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
      };
    }
    return result;
  };
}

async function progressing(page) {
  const start = await page.inputValue('#scan-position');
  await page.waitForFunction(value => document.querySelector('#scan-position').value !== value, start);
  await page.waitForFunction(() => window.outputRms?.() > 0.0005);
}

async function stopped(page) {
  await page.locator('[data-transport][data-action="play"]').waitFor();
  const position = await page.inputValue('#scan-position');
  // Allow the fade, then monitor past the longest tap-to-resume delay (640 ms).
  await page.waitForFunction(() => window.outputRms() < 0.0005, null, { timeout: 500 });
  const peak = await page.evaluate(async () => {
    const end = performance.now() + 850;
    let max = 0;
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
      max = Math.max(max, window.outputRms());
    } while (performance.now() < end);
    return max;
  });
  assert.ok(peak < 0.0005, 'Audio returned after cancellation, max RMS ' + peak);
  assert.equal(await page.inputValue('#scan-position'), position, 'Scan resumed after cancellation');
  assert.equal(await page.getAttribute('[data-transport]', 'data-action'), 'play');
}

test('Replacing a playing map with failed Lightning silences it and retry restores sampling', async t => {
  const page = await openPlayer(t);
  let attempts = 0;
  await page.route(new URL('/maps/lightning.webp', page.url()).href, route =>
    ++attempts === 1 ? route.fulfill({ status: 503, body: '' }) : route.continue());
  await page.click('[data-display="flat"]');
  await page.click('[data-transport]');
  await progressing(page);
  await page.click('.player-catalog [data-dataset="lightning"]');
  const retry = page.getByRole('button', { name: 'Retry map' });
  await retry.waitFor();
  assert.equal(await page.getAttribute('[data-transport]', 'aria-disabled'), 'true');
  assert.equal(await page.textContent('#result'), '');
  await stopped(page);
  assert.equal(attempts, 1);
  await retry.click();
  await ready(page, 'lightning');
  assert.equal(attempts, 2);
  assert.equal(await page.inputValue('#scan-position'), '0');
  await page.click('[data-region="0"]');
  assert.equal(await page.textContent('#selection'), 'Southern Africa');
  assert.match(await page.textContent('#result'), /event marks/);
  await page.waitForFunction(() => window.outputRms() > 0.0005);
});

test('Ocean Ambient Flow wraps, stops, restarts and Escape cancels a pending map resume', async t => {
  const page = await openPlayer(t);
  await page.click('[data-display="flat"]');
  await page.click('.player-catalog [data-dataset="ocean"]');
  await ready(page, 'ocean');
  await page.click('[data-mode="ambient"]');
  await page.click('[data-style="flow"]');
  for (const control of ['[data-mode="ambient"]', '[data-style="flow"]']) {
    assert.equal(await page.getAttribute(control, 'aria-pressed'), 'true', control);
  }
  await page.press('#scan-speed', 'End');
  assert.equal(await page.inputValue('#scan-speed'), '5');
  await page.click('[data-transport]');
  await progressing(page);
  await page.waitForFunction(() => document.querySelector('#scan-position').valueAsNumber > 850
    && window.outputRms() > 0.0005);
  await page.waitForFunction(() => document.querySelector('#scan-position').valueAsNumber < 150);
  await progressing(page);
  await page.click('[data-transport]');
  await stopped(page);
  await page.click('[data-transport]');
  await progressing(page);
  await page.click('#map');
  assert.equal(await page.textContent('#selection'), 'Map selection');
  await page.keyboard.press('Escape');
  await stopped(page);
});

async function fits(page) {
  const [content, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.equal(content, viewport, 'Horizontal overflow');
}

test('Touch picks the flat map and scan survives a landscape resize and drawer navigation', async t => {
  const page = await openPlayer(t, true);
  await page.tap('[data-display="flat"]');
  const map = page.locator('#map');
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  const x = box.x + box.width * .69;
  const y = box.y + box.height * .378;
  await page.touchscreen.tap(x, y);
  assert.equal(await page.textContent('#selection'), 'Map selection');
  assert.match(await page.textContent('#result'), /rising/i);
  const marker = await page.locator('#crosshair:visible').boundingBox();
  assert.ok(marker && Math.abs(marker.x + marker.width / 2 - x) < 2
    && Math.abs(marker.y + marker.height / 2 - y) < 2, 'Touch marker misplaced');
  await page.keyboard.press('Escape');
  await page.tap('[data-transport]');
  await progressing(page);
  const slider = page.locator('#scan-position');
  await slider.scrollIntoViewIfNeeded();
  const track = await slider.boundingBox();
  await page.touchscreen.tap(track.x + track.width * .75, track.y + track.height / 2);
  const scrubbed = Number(await slider.inputValue());
  assert.ok(scrubbed > 690 && scrubbed < 810, 'Touch seek missed target at ' + scrubbed);
  await progressing(page);
  await page.setViewportSize(landscape);
  await fits(page);
  await page.tap('#open-menu');
  await page.tap('#drawer [data-view="lab"]');
  await page.locator('#main[data-page="lab"]').waitFor();
  await fits(page);
  await progressing(page);
  await page.tap('[data-transport]');
  await stopped(page);
});

test('Turkish controls, AMOLED and reduced motion survive a fresh mobile load', async t => {
  const page = await openPlayer(t, true);
  await page.getByRole('button', { name: 'Settings', exact: true }).tap();
  await page.selectOption('#settings-theme', 'black');
  await page.selectOption('#settings-motion', 'reduce');
  await page.selectOption('#settings-language', 'tr');
  await fits(page);
  await page.reload();
  await ready(page, 'night');
  assert.equal(await page.getAttribute('html', 'lang'), 'tr');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'black');
  assert.ok(await page.locator('html.reduce-motion').count());
  assert.equal(await page.getAttribute('[data-transport]', 'aria-label'), 'Taramayı başlat');
  await fits(page);
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).tap();
  assert.equal(await page.inputValue('#settings-language'), 'tr');
  assert.equal(await page.inputValue('#settings-theme'), 'black');
  assert.equal(await page.inputValue('#settings-motion'), 'reduce');
});
