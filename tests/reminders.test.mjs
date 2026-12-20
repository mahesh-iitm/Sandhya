// Run with Node 22.13+ using node --test tests/reminders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker/src/index.js';
import {b64u} from '../worker/src/webpush.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const user = {
  id: crypto.randomUUID(), lat: 13.08, lng: 80.27, el: 0, tz: 'Asia/Kolkata',
  prefs: {n: [1, 1, 1], lead: 10, script: 'en'}
};

function client(reg, fetch) {
  const navigator = {serviceWorker: {register: async () => reg, ready: Promise.resolve(reg)}};
  return runInNewContext(read('../reminders.js') + '\nreminderClient("https://local.invalid")',
    {navigator, fetch, setTimeout, clearTimeout, AbortController, atob});
}

// Use the production schema and worker, with an in-memory D1 adapter.
function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(read('../worker/schema.sql'));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        first: () => stmt.get(...params),
        all: () => ({results: stmt.all(...params)}),
        run: () => stmt.run(...params)
      };
    },
    batch: statements => statements.map(s => s.run())
  };
}

test('a failed local device test cannot report success', async () => {
  const reg = {showNotification: async () => { throw new Error('blocked'); }};
  await assert.rejects(client(reg).test(), /blocked/);
});

test('server must accept the subscription and schedule selected reminders', async () => {
  const reg = {pushManager: {getSubscription: () => null, subscribe: () => ({toJSON: () => ({})})}};
  for (const [response, message] of [
    [new Response('', {status:503}), /503/],
    [Response.json({ok:true, push:false}), /register/],
    [Response.json({ok:true, push:true, next:null}), /scheduled/]
  ]) {
    const api = client(reg, async path => path.endsWith('/vapid') ?
      Response.json({key:'B'+'A'.repeat(86)}) : response);
    await assert.rejects(api.enable(user), message);
  }
});

test('register, send at the due minute, recover a stale subscription and turn off', async t => {
  const env = {DB: database(t)};
  const request = (url, options) => worker.fetch(new Request(url, options), env);
  const state = async () => (await request('https://local.invalid/user/' + user.id)).json();
  const keys = await crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, true, ['deriveBits']);
  const p256dh = b64u(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = b64u(crypto.getRandomValues(new Uint8Array(16)));
  let current = null, count = 0;
  const api = client({pushManager:{
    getSubscription: () => current,
    subscribe({userVisibleOnly, applicationServerKey}) {
      assert.ok(userVisibleOnly);
      assert.equal(applicationServerKey.length,65);
      const endpoint = 'https://push.invalid/' + ++count;
      current = {
        options: {applicationServerKey:applicationServerKey.buffer},
        unsubscribe() {current = null; return true;},
        toJSON: () => ({endpoint, keys:{auth, p256dh}})
      };
      return current;
    }
  }}, request);
  const delivered = [];
  let status = 201;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/push\.invalid\//);
    assert.equal(options.headers['Content-Encoding'], 'aes128gcm');
    assert.ok(options.body.length > 100);
    delivered.push(url);
    return new Response(null,{status});
  });
  async function tick(time) {
    t.mock.method(Date, 'now', () => time);
    let pending;
    await worker.scheduled({}, env, {waitUntil: p => {pending = p;}});
    await pending;
  }
  const next = await api.enable(user);
  assert.equal((await state()).next_at, next);
  await tick(next - 60000);
  assert.equal(delivered.length,0);
  status = 503;
  await tick(next);
  assert.equal((await state()).next_at,next);
  assert.equal(await api.enable(user),next, 'refresh preserves the pending retry');
  status = 201;
  await tick(next + 60000);
  assert.deepEqual(delivered,['https://push.invalid/1','https://push.invalid/1']);
  const after = await state();
  assert.equal(after.last_status,201);
  assert.ok(after.next_at > next);
  status = 503;
  for(const delay of [0, 60000, 120000]) await tick(after.next_at + delay);
  const skipped = await state();
  assert.ok(skipped.next_at > after.next_at, 'stop retries after two minutes');
  status = 410;
  await tick(skipped.next_at);
  assert.equal((await state()).push,0);
  await api.enable(user);
  assert.equal(count,2);
  await api.enable(user);
  assert.equal(count,2);
  await api.disable(user);
  assert.equal(current,null);
  assert.equal((await state()).next_at,null);
});
