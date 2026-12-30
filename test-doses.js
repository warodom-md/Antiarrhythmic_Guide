#!/usr/bin/env node
// Dose tests: type extreme values into the calculators and read what it shows.
// Expected values follow the rules the app itself states; change them only when the source changes.
// Run: node test-doses.js   ($CHROME = path to a Chromium browser)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const PAGE = path.resolve(__dirname, 'antiarrhythmic-guide.html');
const BROWSERS = [
  process.env.CHROME || '',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Runs inside the page
async function inPage() {
  const fails = [];
  let count = 0;
  const tick = () => new Promise(r => setTimeout(r, 30));
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '(missing)');
  const modal = () => [...document.querySelectorAll('div.fixed.inset-0')].pop();
  const inputs = () => [...modal().querySelectorAll('input[type="number"]')];
  const set = async (i, v) => {
    const el = inputs()[i];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
  };
  const click = async (el) => { el.click(); await tick(); };
  const open = async (tool) => { await click(document.querySelector(`[data-guide="${tool}"]`)); };
  const close = async () => { await click(modal().querySelector('button')); };
  const check = (name, ok, got) => {
    count++;
    if (!ok) fails.push(`${name}\n      shows: ${String(got).slice(0, 200)}`);
    const bad = text(modal()).match(/.{0,60}(NaN|Infinity|undefined|(?<![\d.] ?|[A-Za-z])-\d+(\.\d+)? ?(mg|mL|ms|mcg)\b).{0,30}/);
    if (bad) fails.push(`${name}: impossible number on screen\n      shows: ${bad[0]}`);
  };
  const BAD = ['', '0', '-60'];

  // ---- QTc and Tisdale ----
  await open('tisdale');
  const qtc = () => [...modal().querySelectorAll('.grid-cols-3 > div > span:last-child')].map(text).join(' | ');
  const none = 'N/A | N/A | N/A';
  for (const v of BAD) {
    await set(0, v); await set(1, '420');
    check(`Heart rate "${v}": QTc is N/A`, qtc() === none, qtc());
    await set(0, '75'); await set(1, v);
    check(`QT "${v}": QTc is N/A`, qtc() === none, qtc());
  }
  await set(0, '60'); await set(1, '400');
  check('HR 60, QT 400: QTc 400 by all three', qtc() === '400 ms | 400 ms | 400 ms', qtc());
  await set(0, '75'); await set(1, '420');
  check('HR 75, QT 420: QTc 470, 452, 451', qtc() === '470 ms | 452 ms | 451 ms', qtc());
  const boxes = () => [...modal().querySelectorAll('input[type="checkbox"]')];
  check('Tisdale, nothing ticked: low, 0', /Low Risk \(0 pts\)/.test(text(modal())), text(modal()).match(/\w+ Risk \(\d+ pts\)/)?.[0]);
  for (const b of boxes()) await click(b);
  check('Tisdale, all ticked: high, 21', /High Risk \(21 pts\)/.test(text(modal())), text(modal()).match(/\w+ Risk \(\d+ pts\)/)?.[0]);
  await close();

  // ---- IV infusion ----
  await open('infusion');
  const tab = (n) => click([...modal().querySelectorAll('button')].find(b => text(b) === n));
  const steps = () => text(modal().querySelector('.space-y-2\\.5'));
  const WEIGHT_DOSES = { // [shown at 60 kg, shown with no usable weight]
    Lidocaine: [['(60-90 mg)', '(30-45 mg)'], ['(N/A-N/A mg)']],
    Procainamide: [['(1020 mg)'], ['17 mg/kg (N/A mg)']],
    Diltiazem: [['(15 mg)', '(21 mg)'], ['0.25 mg/kg actual body weight (N/A mg)', '0.35 mg/kg (N/A mg)']],
    Esmolol: [['(30 mg)', '(18 mL/h', '(72 mL/h)'], ['500 mcg/kg (N/A mg)', '(N/A mL/h at', '(N/A mL/h)']],
  };
  for (const [drug, [want, na]] of Object.entries(WEIGHT_DOSES)) {
    await tab(drug);
    await set(0, '60');
    check(`${drug}, 60 kg: ${want.join(' ')}`, want.every(w => steps().includes(w)), steps());
    for (const v of BAD) {
      await set(0, v);
      check(`${drug}, weight "${v}": weight-based doses are N/A`, na.every(w => steps().includes(w)), steps());
    }
  }
  await close();

  // ---- Cockcroft-Gault ----
  await open('organ');
  const crcl = () => text([...modal().querySelectorAll('span')].find(s => text(s) === 'Calculated CrCl:').nextElementSibling);
  const fill = async (age, wt, scr) => { await set(0, age); await set(1, wt); await set(2, scr); };
  await fill('65', '60', '1.2');
  check('CrCl 65 y, 60 kg, 1.2, male: 52', crcl() === '52 mL/min', crcl());
  const sex = modal().querySelector('select');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sex, 'female');
  sex.dispatchEvent(new Event('change', { bubbles: true })); await tick();
  check('CrCl same, female: 44', crcl() === '44 mL/min', crcl());
  for (const v of BAD) {
    await fill(v, '60', '1.2'); check(`CrCl, age "${v}": N/A`, crcl() === 'N/A', crcl());
    await fill('65', v, '1.2'); check(`CrCl, weight "${v}": N/A`, crcl() === 'N/A', crcl());
    await fill('65', '60', v); check(`CrCl, creatinine "${v}": N/A`, crcl() === 'N/A', crcl());
  }
  for (const a of ['140', '150']) {
    await fill(a, '60', '1.2'); check(`CrCl, age ${a}: N/A`, crcl() === 'N/A', crcl());
  }
  await close();

  return { count, fails };
}

async function main() {
  const exe = BROWSERS.find(p => p && fs.existsSync(p));
  if (!exe) throw new Error('No Edge or Chrome found.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-dose-'));
  const browser = spawn(exe, [
    '--headless=new', '--disable-gpu', ...(process.env.CHROME ? ['--no-sandbox'] : []), '--no-first-run',
    '--remote-debugging-port=0', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`, '--window-size=1280,1000', pathToFileURL(PAGE).href,
  ], { stdio: 'ignore' });

  try {
    let port, target;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch (e) {}
    }
    for (let i = 0; i < 50 && !target; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page' && t.url.startsWith('file:'));
      if (!target) await sleep(100);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    await sleep(3000); // let the page set itself up

    const res = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('dose tests timed out')), 90000);
      ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id === 1) { clearTimeout(timer); resolve(msg); } };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(${inPage})()`, returnByValue: true, awaitPromise: true } }));
    });
    ws.close();
    const out = res.result && !res.result.exceptionDetails && res.result.result.value;
    if (!out) throw new Error(JSON.stringify(res.result?.exceptionDetails?.exception?.description || res));

    out.fails.forEach(f => console.log('FAIL  ' + f));
    console.log(`\n${out.count} dose checks, ${out.fails.length} failures`);
    process.exitCode = out.fails.length ? 1 : 0;
  } finally {
    browser.kill('SIGKILL');
    await sleep(500);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((e) => { console.error('Test error:', e.message); process.exit(1); });
