'use strict';
/* Undo: taking back the last Next / Later / Queue on a page (content side; the log side is in background.test.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makePage, closeAll, fixture, sleep, until } = require('./helpers');

test.afterEach(closeAll);

const current = (doc) => doc.querySelectorAll('[otaat-current]');
const act = (window, name) => window.OTAAT.engine.act(name);
const keyOf = (window, el) => window.OTAAT.engine.adapter.info(el).key;
const bar = (doc) => doc.querySelector('[data-otaat-bar]').shadowRoot;
const toastText = (doc) => bar(doc).querySelector('.toast').textContent;
const status = (doc) => bar(doc).querySelector('.status').textContent;

function redditPage(opts = {}) {
  return makePage({ url: 'https://www.reddit.com/r/popular/', bodyHtml: fixture('reddit-feed.html'), ...opts });
}

function youtubeHome() {
  const body = `<ytd-app><ytd-page-manager><ytd-browse page-subtype="home">${fixture('youtube-grid.html')}</ytd-browse></ytd-page-manager></ytd-app>`;
  return makePage({
    url: 'https://www.youtube.com/',
    bodyHtml: body,
    withBridge: true,
    beforeScripts(window) {
      window.ytcfg = { get: (k) => (k === 'LOGGED_IN' ? true : undefined) };
      window.document.querySelector('ytd-app').resolveCommand = () => true;
    },
  });
}

test('Undo after Next brings the same post back, takes back that log entry, and Next works again', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  const firstKey = keyOf(window, arts[0]);
  assert.equal(status(document), '#1');

  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second post shown');
  assert.equal(status(document), '#2');
  const skipped = browser.logged.find((e) => e.action === 'skipped');

  await act(window, 'undo');
  assert.deepEqual(
    browser.undos.map((u) => u.id),
    [skipped.id],
    'the background is asked to undo exactly that entry'
  );
  assert.equal(browser.undos[0].surface, 'popular');
  assert.ok(arts[0].hasAttribute('otaat-current'), 'the first post is back on screen');
  assert.equal(current(document).length, 1);
  assert.ok(!arts[0].hasAttribute('otaat-sorted'));
  assert.equal(status(document), '#1', 'numbering steps back too');
  assert.equal(toastText(document), 'Undid Next.');
  assert.match(bar(document).querySelector('.count').textContent, /^0 sorted today/);

  await sleep(300); // a rescan must not move on from it
  assert.ok(arts[0].hasAttribute('otaat-current'));

  await act(window, 'next');
  const skips = browser.logged.filter((e) => e.action === 'skipped');
  assert.equal(skips.length, 2, 'skipped again: a new entry');
  assert.equal(skips[1].item.key, firstKey);
  await until(() => arts[1].hasAttribute('otaat-current'), 'second post again');
  assert.equal(status(document), '#2');
});

test('Undo goes back one press at a time, newest first, then has nothing left', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second');
  await act(window, 'later');
  await until(() => arts[2].hasAttribute('otaat-current'), 'third');
  const [skip, later] = browser.logged.filter((e) => e.action !== 'seen');

  await act(window, 'undo');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'the Later one comes back first');
  assert.equal(toastText(document), 'Undid Later.');
  await act(window, 'undo');
  assert.ok(arts[0].hasAttribute('otaat-current'), 'then the Next one');
  assert.deepEqual(browser.undos.map((u) => u.id), [later.id, skip.id]);

  const undoBtn = bar(document).querySelector('.bar > [data-act="undo"]');
  assert.ok(undoBtn.disabled, 'Undo is greyed out once there is nothing left');
  await act(window, 'undo');
  assert.equal(browser.undos.length, 2, 'nothing more is sent');
  assert.equal(toastText(document), 'Nothing to undo on this page.');
});

test('Undo button: always in the bar (so nothing shifts), greyed out until there is something to undo', async () => {
  const { window, document } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const b = bar(document);
  const inline = b.querySelector('.bar > [data-act="undo"]');
  const inMenu = b.querySelector('.menu [data-act="undo"]');
  assert.ok(inline && inMenu, 'in the bar, and in the ⋯ menu for phones');
  assert.ok(inline.disabled && inMenu.disabled);
  const nextLeft = [...b.querySelector('.bar').children].indexOf(b.querySelector('[data-act="next"]'));
  await act(window, 'next');
  await until(() => !inline.disabled, 'Undo enabled after Next');
  assert.ok(!inMenu.disabled);
  assert.match(inline.title, /last Next/);
  assert.equal([...b.querySelector('.bar').children].indexOf(b.querySelector('[data-act="next"]')), nextLeft);
});

test('Undo only works on the page the press was made on', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  await act(window, 'next');
  await until(() => browser.logged.some((e) => e.action === 'skipped'), 'skipped');
  window.history.pushState({}, '', '/r/popular/?feed=2');
  document.body.append(document.createElement('div')); // (the engine notices new pages through DOM changes)
  await until(() => window.OTAAT.engine.state.url === window.location.href, 'the engine noticed the new page');
  await act(window, 'undo');
  assert.equal(browser.undos.length, 0);
  assert.equal(toastText(document), 'Nothing to undo on this page.');
});

test('Undo of Later on YouTube says the video is still in Watch later, and no stale "saved" news follows', async () => {
  const { window, document, browser } = youtubeHome();
  await until(() => current(document).length === 1, 'a current video');
  const items = [...document.querySelectorAll('ytd-rich-item-renderer')];
  await act(window, 'later');
  await until(() => items[1].hasAttribute('otaat-current'), 'advanced');
  await act(window, 'undo');
  assert.equal(browser.undos.length, 1);
  assert.ok(items[0].hasAttribute('otaat-current'), 'the video is back');
  assert.equal(toastText(document), 'Undid Later. It is still in Watch later on YouTube.');
  // The Watch Later check (up to 5 s in jsdom: never confirmed) must not then report on an undone press.
  await sleep(5600);
  assert.equal(toastText(document), 'Undid Later. It is still in Watch later on YouTube.');
  assert.equal(browser.confirmed.length, 0);
});

test('Undo of Queue says the video stays in the play queue', async () => {
  const { window, document } = youtubeHome();
  await until(() => current(document).length === 1, 'a current video');
  const items = [...document.querySelectorAll('ytd-rich-item-renderer')];
  await act(window, 'queue');
  await until(() => items[1].hasAttribute('otaat-current'), 'advanced');
  await act(window, 'undo');
  assert.ok(items[0].hasAttribute('otaat-current'));
  assert.equal(toastText(document), "Undid Queue. It is still in YouTube's play queue.");
});

test('Undo when the log cannot be reached changes nothing and keeps the press undoable', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second');
  const send = browser.runtime.sendMessage;
  browser.runtime.sendMessage = async (msg) => (msg.type === 'undo' ? undefined : send(msg));
  await act(window, 'undo');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'still on the second post');
  assert.match(toastText(document), /nothing was undone/);
  browser.runtime.sendMessage = send;
  await act(window, 'undo');
  assert.ok(arts[0].hasAttribute('otaat-current'), 'works once the log answers');
});

test('The Undo keyboard shortcut reaches the engine', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second');
  for (const fn of browser.messageListeners) fn({ type: 'command', name: 'undo' });
  await until(() => arts[0].hasAttribute('otaat-current'), 'first post back');
  assert.equal(browser.undos.length, 1);
});

// ---- Shorts player: Next moves to another Short (a new page), so Undo has to find its way back.

const SHORT_IDS = ['AAAAAAAAAAA', 'BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD'];

/** The desktop Shorts player: its own Previous / Next buttons step through SHORT_IDS like YouTube does. */
function shortsPlayer() {
  const presses = { up: 0, down: 0 };
  const page = makePage({
    url: `https://www.youtube.com/shorts/${SHORT_IDS[0]}`,
    bodyHtml: `<ytd-app><ytd-shorts><div id="shorts-player"></div>
      <div id="navigation-button-up"><button id="up" aria-label="Previous video"></button></div>
      <div id="navigation-button-down"><button id="dn" aria-label="Next video"></button></div></ytd-shorts></ytd-app>`,
    withBridge: true,
    beforeScripts(w) {
      w.ytcfg = { get: () => true };
      const idNow = () => w.location.pathname.split('/').pop();
      w.document.getElementById('shorts-player').getVideoData = () => ({ video_id: idNow(), title: `Short ${idNow()[0]}`, author: 'someone' });
      const go = (step) => {
        const i = SHORT_IDS.indexOf(idNow()) + step;
        if (i < 0 || i >= SHORT_IDS.length) return;
        w.history.pushState({}, '', `/shorts/${SHORT_IDS[i]}`);
        w.document.dispatchEvent(new w.Event('yt-navigate-finish'));
      };
      w.document.getElementById('dn').addEventListener('click', () => (presses.down++, go(1)));
      w.document.getElementById('up').addEventListener('click', () => (presses.up++, go(-1)));
    },
  });
  return { ...page, presses };
}

const onShort = (window, letter) => window.location.pathname === `/shorts/${letter.repeat(11)}`;
const nativeKey = (window) => (window.OTAAT.engine.state.nativeInfo || {}).key;
const undoButton = (doc) => bar(doc).querySelector('.bar > [data-act="undo"]');

async function shortReady(window, letter) {
  await until(() => onShort(window, letter) && nativeKey(window) === `youtube:${letter.repeat(11)}`, `Short ${letter} ready`, 6000);
}

test('Shorts: Undo after Next takes it back and goes back to that Short with the player\'s Previous', async () => {
  const { window, document, browser, presses } = shortsPlayer();
  await shortReady(window, 'A');
  assert.equal(undoButton(document).disabled, true);

  await act(window, 'next');
  await shortReady(window, 'B');
  assert.equal(undoButton(document).disabled, false, 'Undo stays available on the next Short');
  const skipped = browser.logged.find((e) => e.action === 'skipped');
  assert.equal(skipped.item.key, 'youtube:AAAAAAAAAAA');

  await act(window, 'undo');
  assert.deepEqual(browser.undos.map((u) => u.id), [skipped.id]);
  assert.equal(presses.up, 1, 'pressed the player\'s own Previous once');
  await shortReady(window, 'A');
  assert.equal(toastText(document), 'Undid Next.');
  assert.equal(window.OTAAT.engine.state.nativeSorted, false, 'it counts as unsorted again');
  assert.equal(undoButton(document).disabled, true, 'nothing left to undo');
  await sleep(1700);
  assert.equal(presses.up, 1, 'not pressed again once it moved');
});

test('Shorts: two Nexts, two Undos, back to the first Short', async () => {
  const { window, browser, presses } = shortsPlayer();
  await shortReady(window, 'A');
  await act(window, 'next');
  await shortReady(window, 'B');
  await act(window, 'next');
  await shortReady(window, 'C');
  await act(window, 'undo');
  await shortReady(window, 'B');
  await act(window, 'undo');
  await shortReady(window, 'A');
  const ids = browser.logged.filter((e) => e.action === 'skipped').map((e) => e.id);
  assert.deepEqual(browser.undos.map((u) => u.id), ids.reverse(), 'newest first');
  assert.equal(presses.up, 2);
});

test('Shorts: after scrolling on by hand, Undo still takes the Next back but does not jump around', async () => {
  const { window, document, browser, presses } = shortsPlayer();
  await shortReady(window, 'A');
  await act(window, 'next');
  await shortReady(window, 'B');
  window.document.getElementById('dn').click(); // the user scrolls on to C themselves
  await shortReady(window, 'C');
  await act(window, 'undo');
  assert.equal(browser.undos.length, 1);
  assert.equal(presses.up, 0, 'Previous would lead to B, not to the Short that was skipped');
  assert.ok(onShort(window, 'C'));
  assert.match(toastText(document), /^Undid Next\. Go back to it to see it again\.$/);
});

test('Shorts: leaving the Shorts player ends what Undo can take back', async () => {
  const { window, document } = shortsPlayer();
  await shortReady(window, 'A');
  await act(window, 'next');
  await shortReady(window, 'B');
  window.history.pushState({}, '', '/feed/subscriptions');
  window.document.dispatchEvent(new window.Event('yt-navigate-finish'));
  await until(() => window.OTAAT.engine.state.surface.name === 'subscriptions', 'on Subscriptions');
  window.history.pushState({}, '', '/shorts/CCCCCCCCCCC');
  window.document.dispatchEvent(new window.Event('yt-navigate-finish'));
  await shortReady(window, 'C');
  assert.equal(undoButton(document).disabled, true);
});

test('Shorts: Undo straight after Next, before the next Short has loaded its title, still goes back', async () => {
  const { window, document, presses } = shortsPlayer();
  await shortReady(window, 'A');
  await act(window, 'next');
  await until(() => onShort(window, 'B'), 'on B');
  await act(window, 'undo');
  assert.equal(presses.up, 1, 'went back with Previous');
  await shortReady(window, 'A');
  assert.equal(toastText(document), 'Undid Next.');
});

test('An Undo in another tab lets the item come back in this one', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  const second = keyOf(window, arts[1]);
  browser.fireStorage({ sortedPing: { newValue: { keys: [second], ts: Date.now() } } }); // sorted in another tab...
  browser.fireStorage({ unsortedPing: { newValue: { keys: [second], ts: Date.now() } } }); // ...and undone there
  await act(window, 'next');
  await until(() => current(document).length === 1 && !arts[0].hasAttribute('otaat-current'), 'moved on');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'the post undone elsewhere is shown, not skipped');
});

test('Undo of an unconfirmed Watch later does not claim the video is still there', async () => {
  const { window, document } = youtubeHome();
  await until(() => current(document).length === 1, 'a current video');
  const items = [...document.querySelectorAll('ytd-rich-item-renderer')];
  await act(window, 'later');
  await until(() => items[1].hasAttribute('otaat-current'), 'advanced');
  await sleep(5600); // the Watch Later check gives up (never confirmed in jsdom)
  await act(window, 'undo');
  assert.ok(items[0].hasAttribute('otaat-current'), 'the video is back');
  assert.equal(toastText(document), 'Undid Later.');
});

test('Shorts: Back presses the player\'s Previous and logs nothing', async () => {
  const { window, document, browser, presses } = shortsPlayer();
  await shortReady(window, 'A');
  await act(window, 'next');
  await shortReady(window, 'B');
  const before = browser.logged.filter((e) => e.action !== 'seen').length;
  assert.equal(bar(document).querySelector('.bar > [data-act="back"]').disabled, false);
  await act(window, 'back');
  await shortReady(window, 'A');
  assert.equal(presses.up, 1);
  assert.equal(browser.logged.filter((e) => e.action !== 'seen').length, before);
  assert.equal(browser.undos.length, 0, 'not an Undo');
});
