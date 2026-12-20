# Testing Sandhyā

From the repository root, run `node --test tests/*.test.*` with Node 22.13 or newer. The reminder tests use the Worker with in-memory SQLite and a simulated push service. No Cloudflare account or real subscription is required.

The history test runs when Playwright and Chromium are installed. For a temporary install outside the repository, use the following commands in a POSIX shell.

```sh
TEST_DIR=$(mktemp -d)
npm install --prefix "$TEST_DIR" playwright
"$TEST_DIR/node_modules/.bin/playwright" install chromium
NODE_PATH="$TEST_DIR/node_modules" node --test tests/*.test.*
```

## Android device check

1. Use a test deployment over HTTPS. The Worker must accept the site's origin. The production Worker allows the original GitHub Pages site and localhost with a port. A separate fork on GitHub Pages needs its own Worker configuration.
2. Install from Chrome, open the installed app, set a location, select a sandhyā and turn on notifications. Allow the site prompt. Confirm the app displays the date and time returned by the server.
3. Tap **Test on device**. This only checks local notification display. To verify Web Push, close the app and check for a scheduled reminder at the displayed time, including the chosen lead time.
4. Block the site's notification permission, reopen the app, then restore permission in Chrome and Android settings. Check that the app updates its status. Confirm the next scheduled reminder arrives with the app closed.
5. Turn off notifications and verify that subsequent alerts stop.

The browser tests intercept the backup and reminder APIs. Use sample records on a test deployment and avoid entering a real backup code.
