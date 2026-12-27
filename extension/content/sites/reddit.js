/* Reddit adapters: www.reddit.com ("shreddit" UI) and old.reddit.com. Feeds use collapse mode. */
(function () {
  'use strict';
  const O = globalThis.OTAAT;
  const U = O.util;
  const RD = 'https://www.reddit.com';
  const SORTS = new Set(['best', 'hot', 'new', 'top', 'rising', 'controversial']);

  function surface(loc) {
    const p = loc.pathname.replace(/\/+$/, '') || '/';
    const seg = p.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
    const feed = (name) => ({ name, kind: 'feed', mode: 'collapse' });
    if (seg.length === 0 || (seg.length === 1 && SORTS.has(seg[0]))) return feed('home');
    // A post has its id after "comments" (/user/name/comments/ alone is someone's comment history).
    if ((seg[0] === 'comments' && seg[1]) || (seg[2] === 'comments' && seg[3])) return { name: 'post', kind: 'detail' };
    if (seg[0] === 'r' && seg[1]) {
      const rest = seg.slice(2);
      const isListing = rest.length === 0 || (rest.length === 1 && SORTS.has(rest[0]));
      if (!isListing) return { name: 'subreddit-page', kind: 'other' };
      const sub = seg[1].toLowerCase();
      if (sub === 'popular') return feed('popular');
      if (sub === 'all') return feed('all');
      return feed('subreddit');
    }
    // old.reddit.com's own path for your custom feeds.
    if (seg[0] === 'me' && seg[1] === 'm' && seg[2] && (seg.length === 3 || (seg.length === 4 && SORTS.has(seg[3])))) {
      return feed('customFeed');
    }
    if ((seg[0] === 'user' || seg[0] === 'u') && seg[1]) {
      if (seg[2] === 'm' && seg[3] && (seg.length === 4 || (seg.length === 5 && SORTS.has(seg[4])))) {
        return feed('customFeed');
      }
      if (seg.length === 2 || (seg.length === 3 && (seg[2] === 'submitted' || seg[2] === 'overview'))) {
        return feed('user');
      }
      return { name: 'user-page', kind: 'other' };
    }
    if (seg[0] === 'search') return { name: 'search', kind: 'other' };
    return { name: seg[0] || 'other', kind: 'other' };
  }

  function postInfo(post) {
    if (!post) return null;
    const id = post.getAttribute('id') || '';
    const permalink = post.getAttribute('permalink') || '';
    if (!/^t3_\w+$/.test(id) || !permalink) return null;
    const community = post.getAttribute('subreddit-prefixed-name') || '';
    const author = post.getAttribute('author') || '';
    const contentHref = post.getAttribute('content-href') || '';
    const type = post.getAttribute('post-type') || '';
    const extra = {};
    if (community) extra.community = community;
    if (type) extra.postType = type;
    const created = post.getAttribute('created-timestamp');
    if (created) extra.created = created;
    if (contentHref && !contentHref.startsWith(RD + permalink) && !contentHref.includes(permalink)) {
      extra.link = contentHref;
    }
    let thumb = '';
    if (/\.(jpe?g|png|gif|webp)(\?|$)/i.test(contentHref)) thumb = contentHref;
    else {
      const img = post.querySelector('img[src*="preview.redd.it"], img[src*="i.redd.it"], img[src*="external-preview"]');
      if (img) thumb = img.getAttribute('src');
    }
    const body = post.querySelector('[slot="text-body"], shreddit-post-text-body, [id$="-post-rtjson-content"]');
    return {
      key: `reddit:${id}`,
      site: 'reddit',
      id,
      kind: 'post',
      url: RD + permalink,
      title: post.getAttribute('post-title') || U.text(post.querySelector('[slot="title"]')),
      author: author ? `u/${author}` : '',
      snippet: body ? U.cut(U.text(body), 500) : '',
      thumb,
      extra,
    };
  }

  // Search results are a different element with just a title link.
  function searchResultInfo(unit) {
    const a = unit.querySelector('a[data-testid="post-title"]') || unit.querySelector('a[href*="/comments/"]');
    const href = a && a.getAttribute('href');
    const m = href && href.match(/\/comments\/(\w+)/);
    if (!m) return null;
    const community = U.text(unit.querySelector('a[href^="/r/"]:not([href*="/comments/"])'));
    return {
      key: `reddit:t3_${m[1]}`,
      site: 'reddit',
      id: `t3_${m[1]}`,
      kind: 'post',
      url: U.abs(href),
      title: a.getAttribute('aria-label') || U.text(a),
      extra: community ? { community } : {},
    };
  }

  function lastLoader() {
    const all = document.querySelectorAll('shreddit-feed faceplate-partial[slot="load-after"]');
    return all.length ? all[all.length - 1] : null;
  }

  O.adapters.reddit = {
    site: 'reddit',
    matches: (host) => /(^|\.)reddit\.com$/.test(host) && !/^old\./.test(host),
    surface,
    laterLink: null,
    sightingSelector: 'shreddit-post, [data-testid="search-post-unit"]',
    hasQueue: false,

    feedRoot() {
      return document.querySelector('shreddit-feed');
    },

    items(root) {
      const out = [];
      for (const post of root.querySelectorAll('shreddit-post')) {
        const art = post.closest('article') || post;
        if (root.contains(art) && out[out.length - 1] !== art) out.push(art);
      }
      return out;
    },

    loaderSelector: 'shreddit-feed faceplate-partial[slot="load-after"]',

    async loadMore(engine) {
      const loader = lastLoader();
      if (!loader) return false;
      const page = U.pageObj(loader);
      if (typeof page.load === 'function') {
        const grew = engine.waitForGrowth();
        try {
          page.load();
        } catch (_) {
          return engine.revealLoaderUntilGrowth();
        }
        return grew;
      }
      return engine.revealLoaderUntilGrowth();
    },

    info(el) {
      return postInfo(el.matches('shreddit-post') ? el : el.querySelector('shreddit-post'));
    },

    signature(el) {
      const post = el.matches('shreddit-post') ? el : el.querySelector('shreddit-post');
      return post ? post.getAttribute('id') || '' : '';
    },

    isAd(el) {
      return !!(
        el.matches('shreddit-ad-post, [promoted]') ||
        el.querySelector('shreddit-ad-post, shreddit-post[promoted]')
      );
    },

    sightingInfo(el) {
      return el.matches('shreddit-post') ? postInfo(el) : searchResultInfo(el);
    },

    async later() {
      return { local: true, message: 'Saved to your Later list' };
    },

    async pageItem() {
      const path = location.pathname;
      const post = await U.waitFor(
        () => {
          for (const p of document.querySelectorAll('shreddit-post')) {
            const link = p.getAttribute('permalink') || '';
            if (link && path.startsWith(link.replace(/\/+$/, ''))) return p;
          }
          return document.querySelector('shreddit-post[view-context="CommentsPage"]');
        },
        { timeout: 8000, interval: 200 }
      );
      return postInfo(post);
    },
  };

  // ------------------------------------------------------------------ old.reddit.com
  //
  // The old design is plain server-built HTML: each post is a div.thing.link in #siteTable, with everything
  // about it in data- attributes, and the listing ends in a "next ›" link to the following page. Posts get the
  // same keys as on www.reddit.com, so something sorted on one is sorted on the other. Instead of leaving the
  // page for "next ›", the following page is fetched and its posts added to this one, so the feed carries on.

  const OLD_ORIGIN = 'https://old.reddit.com';

  function oldPostInfo(thing) {
    if (!thing) return null;
    const id = thing.getAttribute('data-fullname') || '';
    const permalink = thing.getAttribute('data-permalink') || '';
    if (!/^t3_\w+$/.test(id) || !permalink.startsWith('/')) return null;
    const community = thing.getAttribute('data-subreddit-prefixed') || '';
    const author = thing.getAttribute('data-author') || '';
    const dataUrl = thing.getAttribute('data-url') || '';
    const isSelf = thing.classList.contains('self') || dataUrl.startsWith('/r/') || dataUrl.startsWith('/user/');
    const extra = {};
    if (community) extra.community = community;
    extra.postType = isSelf ? 'self' : thing.getAttribute('data-is-gallery') === 'true' ? 'gallery' : 'link';
    const stamp = Number(thing.getAttribute('data-timestamp'));
    if (stamp > 0) extra.created = new Date(stamp).toISOString();
    if (dataUrl && !isSelf) extra.link = U.abs(dataUrl);
    const img = thing.querySelector('a.thumbnail img');
    let thumb = img ? img.getAttribute('src') || '' : '';
    if (thumb.startsWith('//')) thumb = 'https:' + thumb;
    if (!/^https:\/\//.test(thumb)) thumb = '';
    const body = thing.querySelector('.expando .usertext-body .md');
    return {
      key: `reddit:${id}`,
      site: 'reddit',
      id,
      kind: 'post',
      url: OLD_ORIGIN + permalink,
      title: U.text(thing.querySelector('a.title')) || '(post)',
      author: author && author !== '[deleted]' ? `u/${author}` : '',
      snippet: body ? U.cut(U.text(body), 500) : '',
      thumb,
      extra,
    };
  }

  // Old search results: div.search-result-link with the post's id, and a title link.
  function oldSearchResultInfo(unit) {
    const id = unit.getAttribute('data-fullname') || '';
    const a = unit.querySelector('a.search-title');
    const href = a && a.getAttribute('href');
    if (!/^t3_\w+$/.test(id) || !href) return null;
    const community = U.text(unit.querySelector('a.search-subreddit-link'));
    const author = U.text(unit.querySelector('a.author'));
    return {
      key: `reddit:${id}`,
      site: 'reddit',
      id,
      kind: 'post',
      url: U.abs(href),
      title: U.text(a),
      author: author ? `u/${author}` : '',
      extra: community ? { community } : {},
    };
  }

  const oldFeedRoot = () => document.querySelector('#siteTable.linklisting') || document.querySelector('div.content #siteTable');
  const oldItems = (root) => [...root.querySelectorAll(':scope > .thing.link')];

  /** The listing's "next ›" link, only if it stays on old.reddit.com. */
  function oldNextUrl(root) {
    const a = root && root.querySelector(':scope > .nav-buttons .next-button a[href]');
    if (!a) return '';
    try {
      const u = new URL(a.getAttribute('href'), location.href);
      return u.origin === location.origin ? u.href : '';
    } catch (_) {
      return '';
    }
  }

  O.adapters.oldReddit = {
    site: 'reddit',
    matches: (host) => /^old\.reddit\.com$/.test(host),
    surface,
    laterLink: null,
    sightingSelector: '.thing.link, .search-result-link',
    hasQueue: false,

    feedRoot: oldFeedRoot,
    items: oldItems,

    /** Fetch the page behind "next ›" and add its posts here (posts already on this page are left out). */
    async loadMore() {
      const root = oldFeedRoot();
      const next = oldNextUrl(root);
      if (!next) return false;
      const res = await fetch(next, { credentials: 'include' });
      if (!res.ok) return false;
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const theirs = doc.querySelector('#siteTable.linklisting') || doc.querySelector('#siteTable');
      if (!theirs || !root.isConnected) return false;
      const have = new Set(oldItems(root).map((t) => t.getAttribute('data-fullname')));
      const navHere = root.querySelector(':scope > .nav-buttons');
      let added = 0;
      for (const node of [...theirs.children]) {
        if (node.matches('.nav-buttons')) continue;
        if (node.matches('.thing')) {
          const id = node.getAttribute('data-fullname');
          if (!id || have.has(id)) continue;
          have.add(id);
          if (node.matches('.link')) added++;
        } else if (!node.matches('.clearleft')) continue;
        root.insertBefore(document.importNode(node, true), navHere);
      }
      // The next "next ›" is the new page's (none at the end of the listing).
      const navThere = theirs.querySelector(':scope > .nav-buttons');
      if (navHere) navHere.remove();
      if (navThere) root.appendChild(document.importNode(navThere, true));
      return added > 0;
    },

    info(el) {
      return oldPostInfo(el);
    },

    signature(el) {
      return el.getAttribute('data-fullname') || '';
    },

    isAd(el) {
      return el.classList.contains('promoted') || el.classList.contains('promotedlink') || el.getAttribute('data-promoted') === 'true';
    },

    // Old Reddit's own "hide" fades a post out with an inline display: none.
    hiddenBySite(el) {
      return el.hasAttribute('hidden') || el.style.display === 'none';
    },

    sightingInfo(el) {
      return el.matches('.search-result-link') ? oldSearchResultInfo(el) : oldPostInfo(el);
    },

    async later() {
      return { local: true, message: 'Saved to your Later list' };
    },

    async pageItem() {
      const thing = await U.waitFor(() => document.querySelector('#siteTable > .thing.link'), { timeout: 8000, interval: 200 });
      return oldPostInfo(thing);
    },
  };
})();
