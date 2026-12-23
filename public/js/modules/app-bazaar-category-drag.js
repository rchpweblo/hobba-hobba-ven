// Bizarre Bazaar fork: dragging a whole category in the channel lists.
//
// Dropping a category used to move only its heading on the page: its channels
// stayed where they were until something redrew the list, and the heading,
// dropped under another one, stood above that category's channels. Now the
// list is drawn again from the new order, so the channels come along. A
// category can also be dropped on another one's channels, which puts it below
// that whole category, and the marker shows there.
//
// Used by the admins' dragging (app-channel-unread.js) and by Arrange mode,
// everyone's own order (app-channel-personal-order.js).

const UNTAGGED = '__untagged__';
const PARENTS = '.channel-item:not(.sub-channel-item):not(.dm-item)[data-code]';

const nameOf = (el) => (el.classList.contains('category-label')
  ? el.dataset.category
  : el.dataset.catGroup || el.dataset.catSubGroup) || UNTAGGED;

// Two orders that agree about what they share, as one: what only `b` has goes
// next to its neighbor there. (The Channels and Voice Channels lists each
// show the categories they have channels of.)
export function mergeOrders(a, b) {
  const out = a.slice();
  b.forEach((key, i) => {
    if (out.includes(key)) return;
    if (i > 0) { out.splice(out.indexOf(b[i - 1]) + 1, 0, key); return; }
    const next = b.find((k) => out.includes(k));
    out.splice(next === undefined ? out.length : out.indexOf(next), 0, key);
  });
  return out;
}

export function moveInOrder(order, key, target, after) {
  const out = order.filter((k) => k !== key);
  const at = out.indexOf(target);
  if (at === -1 || key === target) return order.slice();
  out.splice(at + (after ? 1 : 0), 0, key);
  return out;
}

export default {

// The categories as they stand on screen, over every channel list. Every
// category has a channel, so the channels tell the order, also with category
// tabs, where the headings sit apart from them.
_bzCategoryOrder() {
  const lists = this._bzChannelLists ? this._bzChannelLists() : [document.getElementById('channel-list')];
  return lists.filter(Boolean)
    .map((l) => [...new Set([...l.querySelectorAll(PARENTS)].map(nameOf))])
    .reduce(mergeOrders);
},

// Where a dragged category would go with the pointer here:
// { target, after, holder, ref } (the marker goes in `holder` before `ref`),
// or null where it can't be dropped.
_bzCategoryDropAt(e, src, list) {
  const el = e.target.closest?.('.category-label, .channel-item, .sub-channel-item');
  if (!el || !list.contains(el) || el.classList.contains('temp-channel-create-btn') || el.classList.contains('dm-item')) return null;
  const isLabel = el.classList.contains('category-label');
  const tabs = !!list.querySelector('.category-tabs');
  if (tabs && !isLabel) return null;
  const target = nameOf(el);
  if (target.toLowerCase() === nameOf(src).toLowerCase()) return null;
  const rect = el.getBoundingClientRect();
  const upper = e.clientY < rect.top + rect.height / 2;
  // On a channel it always goes below that category, but for the very first
  // of the channels without one, which have no heading to drop above.
  const first = isLabel || (target === UNTAGGED && list.querySelector(PARENTS) === el);
  if (upper && first) return { target, after: false, holder: el.parentNode, ref: el };
  if (tabs) return { target, after: true, holder: el.parentNode, ref: el.nextSibling };
  let last = el;
  for (let n = el.nextElementSibling; n; n = n.nextElementSibling) {
    if (n.classList.contains('ch-drag-indicator')) continue;
    if (n.classList.contains('category-label') || !(n.classList.contains('channel-item') || n.classList.contains('sub-channel-item')) || n.classList.contains('temp-channel-create-btn')) break;
    last = n;
  }
  return { target, after: true, holder: last.parentNode, ref: last.nextSibling };
},

// The categories' order for everyone (or, without the permission, on this
// device), after `src` was dropped at `at`. Your own order, if you made one
// in Arrange mode, is what you see, so it follows.
_bzDropCategory(src, at) {
  const order = moveInOrder(this._bzCategoryOrder(), nameOf(src), at.target, at.after);
  const value = JSON.stringify(order);
  localStorage.setItem('haven_cat_order___server__', value);
  localStorage.setItem('haven_cat_sort___server__', 'manual');
  if (this.serverSettings) {
    this.serverSettings.channel_cat_order = value;
    this.serverSettings.channel_cat_sort = 'manual';
  }
  if (this.user?.isAdmin || this._hasPerm('manage_server')) {
    this.socket.emit('update-server-setting', { key: 'channel_cat_order', value });
    this.socket.emit('update-server-setting', { key: 'channel_cat_sort', value: 'manual' });
  }
  const own = this._personalChannelOrder?.();
  if (Array.isArray(own?.cats)) this._saveChannelOrder({ ...own, cats: order.map((k) => k.toLowerCase()) }); // draws the list
  else this._renderChannels();
},

};
