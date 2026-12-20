// Keep permission, browser push registration and server scheduling separate.
// A successful local notification doesn't establish a Web Push subscription.
function reminderClient(server) {
  const timeout = (operation, label, ms = 15000) => {
    let timer;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + ' timed out. Please retry.')), ms);
    });
    return Promise.race([operation, limit]).finally(() => clearTimeout(timer));
  };

  let ready;
  function register() {
    if (!navigator.serviceWorker) return;
    ready = navigator.serviceWorker.register('sw.js')
      .then(() => navigator.serviceWorker.ready)
      .catch(() => null);
  }
  register(); // Install the offline app even when reminders are off.

  async function registration() {
    if (!ready) register();
    const reg = await timeout(ready, 'Starting the app service').catch(err => {
      ready = null;
      throw err;
    });
    if (!reg) {
      ready = null;
      throw new Error('The app service could not start. Check your connection and reopen the app.');
    }
    return reg;
  }

  async function request(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const options = body ? {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
      } : {};
      const r = await fetch(server + path, {...options, cache: 'no-store', signal: controller.signal});
      if (!r.ok) throw new Error('The reminder server returned ' + r.status + '. Please retry.');
      return await r.json();
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TypeError')
        throw new Error('Cannot reach the reminder server. Check your connection and retry.');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function subscription(id) {
    const manager = (await registration()).pushManager;
    if (!manager) throw new Error('This browser cannot receive push reminders. Try Chrome on Android.');
    const current = await timeout(manager.getSubscription(), 'Checking push registration');
    const {key} = await request('/vapid');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(key))
      throw new Error('The reminder server did not return a valid push key.');
    const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
    if (current) {
      const oldKey = current.options?.applicationServerKey;
      const bytes = new Uint8Array(oldKey);
      const changed = oldKey && (bytes.length !== applicationServerKey.length ||
        !applicationServerKey.every((v, i) => bytes[i] === v));
      const expired = current.expirationTime && current.expirationTime <= Date.now();
      // The worker clears a subscription when the push service returns 404/410.
      // The browser can still return that same stale subscription.
      const previous = await request('/user/' + id).catch(() => null);
      if (!changed && !expired && (!previous || previous.push)) return current;
      await timeout(current.unsubscribe(), 'Removing old push registration');
    }
    try {
      return await timeout(manager.subscribe({userVisibleOnly: true, applicationServerKey}), 'Connecting to push', 30000);
    } catch (err) {
      if (err.name === 'NotAllowedError')
        throw new Error('Push registration was blocked. Allow notifications for this website and the installed app, then retry.');
      throw err;
    }
  }

  return {
    async enable(user) {
      const sub = await subscription(user.id);
      const result = await request('/user', {...user, sub: sub.toJSON()});
      if (!result.ok || !result.push)
        throw new Error('The server did not register this device. Please retry.');
      if (user.prefs.n.some(Boolean) && !(Number.isFinite(result.next) && result.next > 0))
        throw new Error('No reminder was scheduled. Check your location and retry.');
      return result.next;
    },
    async disable(user) {
      // Either end can stop delivery. Try both even if the device is offline.
      const [remote, local] = await Promise.allSettled([
        request('/user', {...user, sub: null}),
        (async () => {
          const reg = await registration();
          const sub = await timeout(reg.pushManager.getSubscription(), 'Checking push registration');
          return !sub || await timeout(sub.unsubscribe(), 'Turning off push');
        })()
      ]);
      if (!(remote.value?.ok && !remote.value.push) && !local.value)
        throw new Error('Could not stop reminders. Check your connection and try turning them off again.');
    },
    async test() {
      const reg = await registration();
      await timeout(reg.showNotification('Sandhyā Kāla', {
        body: 'Test notification on this device', tag: 'sandhya-test',
        icon: 'icon-192.png', badge: 'icon-192.png', renotify: true
      }), 'Showing the test notification');
    }
  };
}
