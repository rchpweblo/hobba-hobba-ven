// Bizarre Bazaar fork: facts about the page that style rules need far away
// from where they are kept, as classes on <body>. They used to be
// `body:has(…)` rules, and a browser checks one of those again, over the whole
// page, after every message added or removed: three rules made each of those
// changes ten times slower (measured 2026-12-23, 30-55 ms against 3 ms at a
// phone's speed). test/bazaarPageState.test.js keeps new ones out.

export default {

_bazaarWatchPageState() {
  const watch = (id, attribute, cls, test) => {
    const el = document.getElementById(id);
    if (!el) return;
    const sync = () => document.body.classList.toggle(cls, !!test(el));
    sync();
    new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: [attribute] });
  };
  // Haven says who may create channels by showing #admin-controls.
  watch('admin-controls', 'style', 'bz-can-create', el => el.style.display === 'block');
  // A forum topic open over the whole chat column.
  watch('thread-panel', 'class', 'bz-forum-topic-full',
    el => el.classList.contains('thread-panel-forum') && !el.classList.contains('pip'));
},

};
