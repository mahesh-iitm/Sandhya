// Optional browser check. Install Playwright and its Chromium browser, then
// run node --test tests/history.test.cjs. No live API requests are made.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let chromium;
try { ({chromium} = require('playwright')); } catch {}

test('edit, export and share history across dates', {
  skip: !chromium && 'Install Playwright to run this check'
}, async t => {
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL});
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport:{width:375,height:740}, timezoneId:'Asia/Kolkata', serviceWorkers:'block'
  });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost' && /^\/[\w.-]*$/.test(url.pathname))
      return route.fulfill({path:path.join(__dirname,'..',url.pathname.slice(1) || 'index.html')});
    if (url.pathname.startsWith('/log/')) return route.fulfill({json:{log:{}}});
    return route.abort();
  });
  await page.addInitScript(() => {
    const log = {};
    for(let day=1;day<=15;day++){
      const d = '2024-10-' + String(day).padStart(2,'0');
      const item = (time,kala) => ({t:new Date(d+'T'+time).toISOString(),kala});
      log[d] = {pratah:item('05:32','uttama'), madhyahnika:item('12:20','adhama'), sayam:item('17:50','madhyama')};
    }
    delete log['2024-10-14'].pratah;
    const data = {log,script:'en',cal:'lunar',loc:{lat:13,lng:80,name:'Chennai'},autoloc:false};
    for(const [k,v] of Object.entries(data)) if(!localStorage[k]) localStorage[k]=JSON.stringify(v);
    navigator.canShare = () => true;
    navigator.share = async data => { window.shared = [data.text,data.files[0].name]; };
    const proto = CanvasRenderingContext2D.prototype, draw = proto.fillText;
    window.drawn = [];
    proto.fillText = function (...args) {window.drawn.push(args[0]);return draw.apply(this,args);};
  });
  await page.goto('http://localhost/');
  await page.click('#historyOpen');
  const previous = '[data-date="2024-10-14"] ';
  await page.click('[data-date="2024-10-15"] [data-edit=pratah]');
  assert.equal(await page.inputValue('#editTime'),'05:32');
  await page.fill('#editTime','08:00');
  await page.click('#editCancel');
  await page.click('[data-date="2024-10-15"] [data-edit=pratah]');
  assert.equal(await page.inputValue('#editTime'),'05:32');
  await page.fill('#editTime','08:00');
  await page.click('#saveTime');
  assert.equal(await page.locator(previous+'[data-share]').count(),0);
  const download = page.waitForEvent('download');
  await page.click('#exportLog');
  const csv = fs.readFileSync(await (await download).path(),'utf8').trim();
  assert.equal(csv.split('\r\n').length,16);
  assert.match(csv,/"2024-10-14","",""/);
  assert.match(csv,/"2024-10-15","08:00","Prāyaścitta"/);

  await page.click(previous+'[data-edit=pratah]');
  await page.fill('#editTime','05:50');
  await page.click('#saveTime');
  await page.click(previous+'[data-share]');
  await page.click('#shGo');
  const {shared,drawn} = await page.evaluate(() => ({shared:window.shared,drawn:window.drawn}));
  assert.match(shared[0],/14 October 2024/);
  assert.doesNotMatch(shared[0],/today/i);
  assert.equal(shared[1],'trikala-2024-10-14.png');
  assert.ok(drawn.some(text => text.endsWith('14 October 2024')));
  const png = page.waitForEvent('download');
  await page.click('#shDownload');
  assert.equal((await png).suggestedFilename(),shared[1]);
  await page.click('#shClose');
  await page.click('#older');
  await page.click('#older');
  await page.click('.dateLink');
  assert.equal(await page.inputValue('#day'),'2024-10-01');
  await page.reload();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.log)['2024-10-15'].pratah.kala),'prayaschitta');
  assert.deepEqual(errors,[]);
});
