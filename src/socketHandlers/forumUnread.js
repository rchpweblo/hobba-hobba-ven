'use strict';

// The forum's sidebar dot and muting single topics (see src/forumUnread.js).

const forumUnread = require('../forumUnread');
const topicFollows = require('../bazaarTopicFollows'); // Bizarre Bazaar fork

module.exports = function register(socket, ctx) {
  const { io, db } = ctx;

  // A member whose role no longer opens a gated forum is out of it too.
  // Any error denies.
  const isMember = (channelId) => {
    if (socket.user.isAdmin) return true;
    try {
      if (!db.prepare('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?').get(channelId, socket.user.id)) return false;
      const gate = db.prepare('SELECT id, role_gate FROM channels WHERE id = ?').get(channelId);
      return !!(gate && ctx.roleGateAllows(socket.user.id, gate));
    } catch (err) {
      console.warn('[forum-unread] access check failed:', err.message);
      return false;
    }
  };

  // Sent to every tab this person has open, so they all agree.
  const sendCount = (channel) => {
    let n = 0;
    try {
      n = forumUnread.countCached(db, socket.user.id, channel.id);
    } catch (err) {
      console.warn('[forum-unread] count failed:', err.message);
      return;
    }
    for (const [, s] of io.of('/').sockets) {
      if (s.user && s.user.id === socket.user.id) s.emit('forum-unread', { channelCode: channel.code, count: n });
    }
  };

  socket.on('get-forum-unread', (data) => {
    if (!socket.user || !data || typeof data.code !== 'string') return;
    const channel = db.prepare('SELECT id, code, is_forum FROM channels WHERE code = ?').get(data.code.trim());
    if (!channel || !channel.is_forum || !isMember(channel.id)) return;
    sendCount(channel);
  });

  // Bizarre Bazaar fork: one change for every topic selected in the forum. One
  // request each would run into the general limit of 60 in 10 seconds.
  // `change` runs per topic; `event` tells this person's tabs about each.
  const changeTopics = (data, callback, change, event, state) => {
    const ack = typeof callback === 'function' ? callback : () => {};
    if (!socket.user || !data || typeof data.code !== 'string' || !Array.isArray(data.topicIds)) { ack({ error: 'Invalid request' }); return null; }
    const channel = db.prepare('SELECT id, code, is_forum FROM channels WHERE code = ?').get(data.code.trim());
    if (!channel || !channel.is_forum || !isMember(channel.id)) { ack({ error: 'Not a forum you are in' }); return null; }
    const isTopic = db.prepare('SELECT 1 FROM messages WHERE id = ? AND channel_id = ? AND thread_id IS NULL');
    // 200 is the most the client lets you select.
    const ids = [...new Set(data.topicIds.slice(0, 200).map(Number))].filter(id => Number.isInteger(id) && id > 0 && isTopic.get(id, channel.id));
    try {
      db.transaction(() => ids.forEach(change))();
    } catch (err) {
      console.warn(`[forum-unread] ${event} failed:`, err.message);
      ack({ error: 'Could not change those topics' });
      return null;
    }
    for (const [, s] of io.of('/').sockets) {
      if (s.user && s.user.id === socket.user.id) ids.forEach(topicId => s.emit(event, { channelCode: channel.code, topicId, ...state }));
    }
    ack({ success: true, count: ids.length });
    return channel;
  };

  socket.on('bz-mute-topics', (data, callback) => {
    const muted = !!data?.muted;
    const channel = changeTopics(data, callback, id => forumUnread.setMute(db, socket.user.id, id, muted), 'topic-muted', { muted });
    if (channel) sendCount(channel);
  });

  // Follow or unfollow them (src/bazaarTopicFollows.js).
  socket.on('bz-follow-topics', (data, callback) => {
    const followed = !!data?.followed;
    changeTopics(data, callback, id => topicFollows.setFollow(db, socket.user.id, id, followed), 'bz-topic-followed', { followed });
  });

  socket.on('set-topic-mute', (data) => {
    if (!socket.user || !data || typeof data !== 'object') return;
    const topicId = Number(data.topicId);
    if (!Number.isInteger(topicId) || topicId <= 0) return;
    const channel = db.prepare(`
      SELECT c.id, c.code, c.is_forum FROM messages m JOIN channels c ON c.id = m.channel_id
      WHERE m.id = ? AND m.thread_id IS NULL
    `).get(topicId);
    if (!channel || !channel.is_forum || !isMember(channel.id)) return;
    const muted = !!data.muted;
    try {
      forumUnread.setMute(db, socket.user.id, topicId, muted);
    } catch (err) {
      console.warn('[forum-unread] mute failed:', err.message);
      return socket.emit('error-msg', 'Could not change that topic');
    }
    for (const [, s] of io.of('/').sockets) {
      if (s.user && s.user.id === socket.user.id) s.emit('topic-muted', { channelCode: channel.code, topicId, muted });
    }
    sendCount(channel);
  });
};
