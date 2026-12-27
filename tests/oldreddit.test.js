'use strict';
/* old.reddit.com: the old design's listings, one post at a time, carrying on to the next page in place. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makePage, closeAll, fixture, sleep, until } = require('./helpers');

test.afterEach(closeAll);

const current = (doc) => doc.querySelectorAll('[otaat-current]');
const act = (window, name) => window.OTAAT.engine.act(name);
const bar = (doc) => doc.querySelector('[data-otaat-bar]').shadowRoot;
const status = (doc) => bar(doc).querySelector('.status').textContent;
const things = (doc) => [...doc.querySelectorAll('#siteTable > .thing.link')];
const curId = (doc) => (current(doc)[0] || { getAttribute: () => null }).getAttribute('data-fullname');
const plain = (v) => JSON.parse(JSON.stringify(v));

/** An old.reddit.com page; `pages` maps URLs to the HTML a fetch of them returns (everything else: 404). */
function oldPage({ url = 'https://old.reddit.com/r/popular/', bodyHtml = fixture('old-reddit-feed.html'), pages = {}, ...opts } = {}) {
  const fetched = [];
  const page = makePage({
    url,
    bodyHtml,
    ...opts,
    beforeScripts(window) {
      window.fetch = async (u, init) => {
        fetched.push({ url: String(u), credentials: init && init.credentials });
        const html = pages[String(u)];
        return { ok: html !== undefined, status: html !== undefined ? 200 : 404, text: async () => html || '' };
      };
    },
  });
  return { ...page, fetched };
}

test('old.reddit.com gets its own adapter; www.reddit.com keeps the new one', () => {
  const { window } = makePage({ url: 'https://example.com/', bodyHtml: '' });
  const A = window.OTAAT.adapters;
  assert.equal(A.oldReddit.matches('old.reddit.com'), true);
  assert.equal(A.oldReddit.matches('www.reddit.com'), false);
  assert.equal(A.reddit.matches('old.reddit.com'), false);
  assert.equal(A.reddit.matches('www.reddit.com'), true);
  assert.equal(A.oldReddit.site, 'reddit', 'same settings, pause switch and log site as Reddit');
  const s = (u) => plain(A.oldReddit.surface(new URL(u)));
  assert.equal(s('https://old.reddit.com/').name, 'home');
  assert.equal(s('https://old.reddit.com/r/popular/').name, 'popular');
  assert.equal(s('https://old.reddit.com/r/all/top/?t=week').name, 'all');
  assert.equal(s('https://old.reddit.com/r/books/new/').name, 'subreddit');
  assert.equal(s('https://old.reddit.com/me/m/cooking/').name, 'customFeed');
  assert.equal(s('https://old.reddit.com/r/books/comments/old003/what_are_you_reading/').kind, 'detail');
  assert.equal(s('https://old.reddit.com/user/someone/comments/').kind, 'other');
});

test('old.reddit.com: what is logged about a post', () => {
  const { window, document } = makePage({ url: 'https://example.com/', bodyHtml: fixture('old-reddit-feed.html') });
  const A = window.OTAAT.adapters.oldReddit;
  const [img, self, deleted] = things(document).filter((t) => !A.isAd(t)).map((t) => plain(A.info(t)));
  assert.deepEqual(img, {
    key: 'reddit:t3_old001',
    site: 'reddit',
    id: 't3_old001',
    kind: 'post',
    url: 'https://old.reddit.com/r/Gardening/comments/old001/my_tomatoes_finally_ripened/',
    title: 'My tomatoes finally ripened',
    author: 'u/leafy_one',
    snippet: '',
    thumb: 'https://b.thumbs.redditmedia.com/tomato01.jpg',
    extra: {
      community: 'r/Gardening',
      postType: 'link',
      created: new Date(1798300000000).toISOString(),
      link: 'https://i.redd.it/tomato01.jpeg',
    },
  });
  assert.equal(self.extra.postType, 'self');
  assert.equal(self.extra.link, undefined, 'a text post has no outside link');
  assert.equal(self.thumb, '');
  assert.equal(deleted.author, '', 'a deleted account is left blank, not logged as u/[deleted]');
  assert.equal(A.isAd(document.querySelector('#thing_t3_promo1')), true);
  assert.equal(A.isAd(document.querySelector('#thing_t3_old001')), false);
});

test('old.reddit.com feed: one post at a time, ads skipped, Next logs "skipped" with the same key as www.reddit.com', async () => {
  const { window, document, browser } = oldPage();
  await until(() => current(document).length === 1, 'a current post');
  assert.equal(curId(document), 't3_old001');
  assert.equal(document.documentElement.getAttribute('otaat-site'), 'reddit');
  assert.ok(things(document).every((t) => t.hasAttribute('otaat-item')));
  assert.equal(status(document), '#1');

  await act(window, 'next');
  await until(() => curId(document) === 't3_old002', 'the text post (the ad in between is skipped)');
  const skipped = browser.logged.find((e) => e.action === 'skipped');
  assert.equal(skipped.item.key, 'reddit:t3_old001');
  assert.equal(skipped.surface, 'popular');
  assert.ok(!browser.logged.some((e) => e.item && e.item.key === 'reddit:t3_promo1' && e.action !== 'seen'));
});

test('old.reddit.com: a post sorted earlier (on either design) is not shown again', async () => {
  const { document } = oldPage({ sorted: ['reddit:t3_old001'] });
  await until(() => current(document).length === 1, 'a current post');
  assert.equal(curId(document), 't3_old002');
});

test('old.reddit.com: at the end of the page the next page is fetched and added here, without repeats', async () => {
  const next = 'https://old.reddit.com/r/popular/?count=25&after=t3_old003';
  const { window, document, fetched } = oldPage({ pages: { [next]: fixture('old-reddit-feed-2.html') } });
  await until(() => current(document).length === 1, 'a current post');
  for (const want of ['t3_old002', 't3_old003', 't3_old004']) {
    await act(window, 'next');
    await until(() => curId(document) === want, `post ${want}`);
  }
  assert.deepEqual(fetched, [{ url: next, credentials: 'include' }], 'fetched the "next ›" page once, signed in');
  const ids = things(document).map((t) => t.getAttribute('data-fullname'));
  assert.deepEqual(ids, ['t3_old001', 't3_promo1', 't3_old002', 't3_old003', 't3_old004', 't3_old005']);
  assert.equal(document.querySelectorAll('#siteTable > .nav-buttons').length, 0, 'the last page had no "next ›", so none is left');
  const nodes = [...document.querySelector('#siteTable').children];
  assert.ok(nodes.indexOf(document.querySelector('#thing_t3_old004')) > nodes.indexOf(document.querySelector('#thing_t3_old003')));
  assert.equal(status(document), '#4');

  await act(window, 'next');
  await until(() => curId(document) === 't3_old005', 'last post');
  await act(window, 'next');
  await until(() => /end|no more|nothing/i.test(status(document) + bar(document).querySelector('.toast').textContent), 'end of the feed');
  assert.equal(fetched.length, 1, 'nothing more to fetch');
});

test('old.reddit.com: a "next ›" link to another site is never fetched', async () => {
  const html = fixture('old-reddit-feed.html').replace('https://old.reddit.com/r/popular/?count=25&amp;after=t3_old003', 'https://evil.example.com/next');
  const { window, document, fetched } = oldPage({ bodyHtml: html });
  await until(() => current(document).length === 1, 'a current post');
  for (const want of ['t3_old002', 't3_old003']) {
    await act(window, 'next');
    await until(() => curId(document) === want, `post ${want}`);
  }
  await act(window, 'next');
  await sleep(400);
  assert.deepEqual(fetched, []);
});

test('old.reddit.com: a post hidden with the site\'s own "hide" is passed over', async () => {
  const { window, document } = oldPage();
  await until(() => current(document).length === 1, 'a current post');
  document.querySelector('#thing_t3_old002').style.display = 'none';
  await act(window, 'next');
  await until(() => curId(document) === 't3_old003', 'skips the hidden post');
});

test('old.reddit.com: Undo brings the post back', async () => {
  const { window, document } = oldPage();
  await until(() => current(document).length === 1, 'a current post');
  await act(window, 'next');
  await until(() => curId(document) === 't3_old002', 'second post');
  await act(window, 'undo');
  assert.equal(curId(document), 't3_old001');
  assert.equal(status(document), '#1');
});

test('old.reddit.com: opening a post logs it as seen, with its old.reddit.com link', async () => {
  const body = fixture('old-reddit-feed.html');
  const { document, browser } = oldPage({
    url: 'https://old.reddit.com/r/Gardening/comments/old001/my_tomatoes_finally_ripened/',
    bodyHtml: body,
  });
  const seen = await until(() => browser.logged.find((e) => e.action === 'seen' && e.surface === 'post'), 'the post logged as seen');
  assert.equal(seen.item.key, 'reddit:t3_old001');
  assert.equal(seen.item.url, 'https://old.reddit.com/r/Gardening/comments/old001/my_tomatoes_finally_ripened/');
  assert.equal(current(document).length, 0, 'a post page is not a feed');
});
