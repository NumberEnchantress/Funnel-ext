'use strict';
/* Back: look at the previous item again without changing the log; Next steps forward to where you were. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makePage, closeAll, fixture, sleep, until } = require('./helpers');

test.afterEach(closeAll);

const current = (doc) => doc.querySelectorAll('[otaat-current]');
const act = (window, name) => window.OTAAT.engine.act(name);
const bar = (doc) => doc.querySelector('[data-otaat-bar]').shadowRoot;
const status = (doc) => bar(doc).querySelector('.status').textContent;
const backButton = (doc) => bar(doc).querySelector('.bar > [data-act="back"]');
const sorts = (browser) => browser.logged.filter((e) => e.action !== 'seen');

function redditPage() {
  return makePage({ url: 'https://www.reddit.com/r/popular/', bodyHtml: fixture('reddit-feed.html') });
}

async function threeShown(window, document) {
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second');
  await act(window, 'next');
  await until(() => arts[2].hasAttribute('otaat-current'), 'third');
  return arts;
}

test('Back steps back one post at a time without logging anything; Next returns to where you were', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  assert.equal(backButton(document).disabled, true, 'nothing to go back to yet, but the button is there');
  const order = [...bar(document).querySelectorAll('.bar > button.act')].map((b) => b.dataset.act);
  assert.deepEqual(order.slice(0, 2), ['back', 'next'], 'Back comes first, just before Next');

  const arts = await threeShown(window, document);
  assert.equal(status(document), '#3');
  const logged = sorts(browser).length;
  assert.equal(backButton(document).disabled, false);

  await act(window, 'back');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'the post before is on show');
  assert.equal(current(document).length, 1, 'still one at a time');
  assert.equal(status(document), 'Looking back');
  await act(window, 'back');
  assert.ok(arts[0].hasAttribute('otaat-current'), 'and the one before that');
  assert.equal(backButton(document).disabled, true, 'the first post: nothing earlier');
  await sleep(300); // a rescan must not move on from a sorted post that is being looked at
  assert.ok(arts[0].hasAttribute('otaat-current'));

  await act(window, 'next');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'Next steps forward');
  await act(window, 'next');
  await until(() => arts[2].hasAttribute('otaat-current'), 'back where you were');
  assert.equal(status(document), '#3', 'with the same number');
  assert.equal(sorts(browser).length, logged, 'looking back logged nothing');

  await act(window, 'next'); // then on as usual (the last post in this feed)
  await until(() => !arts[2].hasAttribute('otaat-current'), 'moved on');
  const last = sorts(browser).pop();
  assert.equal(last.action, 'skipped');
  assert.equal(last.item.key, window.OTAAT.engine.adapter.info(arts[2]).key, 'the post you came back to is the one skipped');
});

test('Later on a post you went back to saves it, then returns to where you were', async () => {
  const { window, document, browser } = redditPage();
  const arts = await threeShown(window, document);
  await act(window, 'back');
  assert.ok(arts[1].hasAttribute('otaat-current'));
  await act(window, 'later');
  const later = sorts(browser).pop();
  assert.equal(later.action, 'deferred');
  assert.equal(later.item.key, window.OTAAT.engine.adapter.info(arts[1]).key);
  await until(() => arts[2].hasAttribute('otaat-current'), 'back where you were');
  assert.equal(status(document), '#3');
});

test('Undo while looking back takes back the last press, as usual', async () => {
  const { window, document, browser } = redditPage();
  const arts = await threeShown(window, document);
  await act(window, 'back');
  await act(window, 'back');
  await act(window, 'undo');
  assert.equal(browser.undos.length, 1);
  assert.equal(browser.undos[0].id, sorts(browser).pop().id, 'the newest press');
  assert.ok(arts[1].hasAttribute('otaat-current'), 'its post is back');
  assert.equal(status(document), '#2');
  await act(window, 'next');
  await until(() => arts[2].hasAttribute('otaat-current'), 'then on');
  assert.equal(status(document), '#3');
});

test('Back works from the keyboard shortcut too', async () => {
  const { window, document, browser } = redditPage();
  await until(() => current(document).length === 1, 'a current post');
  const arts = [...document.querySelectorAll('shreddit-feed > article')];
  await act(window, 'next');
  await until(() => arts[1].hasAttribute('otaat-current'), 'second');
  for (const fn of browser.messageListeners) fn({ type: 'command', name: 'back' });
  await until(() => arts[0].hasAttribute('otaat-current'), 'first post again');
});

test('A post that has left the page is stepped over; with none left, Back is greyed out', async () => {
  const { window, document } = redditPage();
  const arts = await threeShown(window, document);
  arts[1].remove();
  await sleep(300);
  await act(window, 'back');
  assert.ok(arts[0].hasAttribute('otaat-current'), 'stepped over the removed one');
  arts[0].remove();
  await until(() => arts[2].hasAttribute('otaat-current'), 'the post looked at left: back where you were');
  assert.equal(backButton(document).disabled, true);
});
