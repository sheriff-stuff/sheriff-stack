import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BUILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build.mjs');
const BROWSER = [
  process.env.BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((file) => file && fs.existsSync(file));
const skip = BROWSER ? false : 'needs Chrome or Edge; set BROWSER_PATH';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-trail-'));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function build(shot, ...options) {
  const map = path.join(dir, 'map.js');
  fs.writeFileSync(map, `
    let state = 'start';
    const MAP = { title: 'T', lede: 'L', parts: [{ name: 'P', rows: [], blocks: [{
      type: 'custom',
      render: (box) => { box.textContent = 'drawn from ' + state; },
      shots: [${shot}],
    }] }] };`);
  const run = spawnSync(process.execPath, [BUILD, map, ...options], { encoding: 'utf8' });
  return JSON.parse(run.stdout);
}

function blockAfter(shot) {
  const { page } = build(shot, '--no-shots');
  const run = spawnSync(BROWSER, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--user-data-dir=' + path.join(dir, 'profile'),
    '--dump-dom', pathToFileURL(page).href + '#part=0&shot=0.0',
  ], { encoding: 'utf8', timeout: 90000 });
  return /<div class="body">(.*?)<\/div>/s.exec(run.stdout)?.[1];
}

test('a shot that only sets state is drawn from that state', { skip }, () => {
  assert.equal(blockAfter("() => { state = 'shot'; }"), 'drawn from shot');
});

test('a shot that changes the drawn block keeps its change', { skip }, () => {
  assert.equal(blockAfter("(box) => { box.textContent = 'operated'; }"), 'operated');
});

test('a shot that replaces the drawn block keeps the replacement', { skip }, () => {
  const replace = "(box) => { const b = box.cloneNode(); b.textContent = 'replaced'; box.replaceWith(b); }";
  assert.equal(blockAfter(replace), 'replaced');
});

test('the build reports a shot that throws', { skip }, () => {
  const { errors } = build("() => { throw new Error('boom'); }", '--browser', BROWSER);
  assert.deepEqual(errors, ['parts[0].blocks[0].shots[0]: boom']);
});
