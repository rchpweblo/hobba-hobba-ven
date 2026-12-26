# Bizarre Bazaar fork of Haven

This is a modified version of [Haven](https://github.com/ancsemi/Haven), licensed under the
GNU Affero General Public License v3 (see `LICENSE`). It is the source code of the Haven server
the Bizarre Bazaar community runs, offered to its users as section 13 of that licence requires.
It is not the official Haven project. Report problems with this fork to its maintainer, not to
Haven's developers.

The `bazaar` branch is upstream Haven with the changes below on top. Upstream releases are merged
in as they come out. Each deployed version is tagged `bazaar-<upstream version>-<n>`.

## Changes from upstream

**2026-10-28, based on Haven v4.27.0**

- **Staff-only new posts in forums.** Channel Functions → "Staff-only new posts" (forums only).
  With it on, only the admin and roles with Read-only override can start a new post, and everyone
  else can still reply inside existing posts. This works like a Discord forum where Send Messages
  is off and Send Messages in Threads is on. It's stored in `channels.bazaar_staff_topics` and
  server templates can set it (`bazaarStaffTopics`).
  Files: `src/bazaarForum.js` (new), with hooks in `src/database.js`,
  `src/socketHandlers/messages.js`, `src/socketHandlers/channels.js`,
  `src/socketHandlers/index.js`, `src/serverTemplate.js`, `public/app.html`,
  `public/js/modules/app-channel-context.js`, `public/js/modules/app-channel-menu.js`,
  `public/js/modules/app-forum.js` and `public/locales/en.json`. Test: `test/bazaarForum.test.js`.
- **Role names up to 100 characters**, up from 30, so roles copied from Discord keep their full
  names. Discord's own limit is 100. Files: `src/socketHandlers/roles.js`,
  `src/serverTemplate.js`, `public/js/modules/app-roles.js`, `test/serverTemplate.test.js`, plus
  a width cap on the role badge beside message authors in
  `public/css/style-presence-connections.css`.
- **Hidden from roles.** Channel Functions → "Hidden from roles" (admin only). Anyone holding one
  of the chosen roles, server-wide or in that channel, cannot see or open the channel, even if they
  hold its required roles. The admin always can. This works like a Discord role with View Channel
  denied. It's stored in `channels.bazaar_role_exclude` (a JSON list of role ids) and checked
  inside `roleGateAllows`, so every place that honours required roles honours it too. Deleting a
  role takes it off the list. Server templates don't carry it yet.
  Files: `src/bazaarRoleExclude.js` and `src/socketHandlers/bazaarRoleExclude.js` (new), with
  hooks in `src/roleGate.js`, `src/database.js`, `src/socketHandlers/index.js`,
  `src/socketHandlers/roles.js`, `public/app.html`, `public/js/modules/app-channel-context.js`,
  `public/js/modules/app-channel-menu.js`, `public/js/modules/app-role-tools.js` and
  `public/locales/en.json`. Test: `test/bazaarRoleExclude.test.js`.
- **Channel roles in the Required roles editor.** Upstream left channel-scoped roles out of the
  list, although one held in a channel opens that channel's lock, so saving the editor quietly
  removed them from the lock. They are listed now, marked "Channel".
  File: `public/js/modules/app-role-tools.js`.
- **Discord threads can be imported into sub-channels.** When a Discord thread's own id is linked
  to a Haven channel (`channels.discord_channel_id`), the Discord history importer writes the
  thread's messages into that channel instead of making a Haven thread in its parent. This is how
  chosen threads come over as sub-channels; every other thread still becomes a Haven thread.
  File: `src/routes/import.js`. Test: `test/bazaarThreadChannel.test.js`.
- **Voice channels look different, and voice starts off.** In the channel list a channel with
  voice on shows 🗣️ instead of `#` (sub-channels instead of `↳`), the way forums show 🗂️.
  In Create Channel the Voice box starts unticked and a "Voice channel" template ticks it; new
  sub-channels start with voice off and Channel Functions turns it on. The server's own default
  is unchanged, so anything else that creates channels behaves as upstream.
  Files: `public/js/modules/app-channels.js`, `public/js/modules/app-role-tools.js`,
  `public/js/modules/app-channel-menu.js`, `public/app.html`, `public/locales/en.json`,
  `src/socketHandlers/channels.js`.
- **The Role Bot.** A member can link their Discord account once, from a first-login pop-up or
  Settings → Connections. Discord OAuth (the `identify` scope) says who they are; the Ferry bot
  then reads their roles in the community's Discord server and Haven gives them the matching
  roles, with channel-only roles given in their channels. Someone no longer in the Discord server
  gets their roles from a snapshot. It only ever adds roles, and a Discord account links to one
  Haven account. The rules (Discord role ids to Haven roles) live in the database, installed with
  `tools/bazaar-role-rules.js`, so no community data is in this repository. It stays off until
  `BAZAAR_DISCORD_CLIENT_ID`, `BAZAAR_DISCORD_CLIENT_SECRET`, the rules and a Ferry bot token
  are all set.
  Files: `src/bazaarRoleBot.js`, `src/bazaarDiscordLinkRoutes.js`,
  `src/socketHandlers/bazaarRoleBot.js`, `tools/bazaar-role-rules.js`,
  `public/js/modules/app-bazaar-role-bot.js`, with hooks in `server.js`, `src/database.js`,
  `src/socketHandlers/index.js`, `src/socketHandlers/users.js`, `public/js/app.js`,
  `public/js/modules/app-platform.js`, `public/app.html` and `public/locales/en.json`.
  Test: `test/bazaarRoleBot.test.js`.
- **Scheduled events.** An Events section above Join a Channel lists upcoming and live events.
  An event has a name, description, start and optional end, cover image, and a place: a channel
  or somewhere else. It can repeat (weekly, every other week, monthly on the nth weekday, yearly,
  every weekday), keeping its wall-clock time in its own time zone across clock changes. People
  mark themselves Interested. Two new role permissions, Create Events and Manage Events, checked in
  the event's channel. A channel event starts when someone allowed presses Start; everyone
  Interested gets a pop-up with a Join button, and a push notification when away. An event
  somewhere else starts and ends at its times. A live event ends at its end time, or with no end
  time after 30 minutes with nobody in voice (24 hours at most); a channel event nobody started is
  missed after 12 hours; a repeating event then moves to its next date. Discord's scheduled events
  can be copied with `tools/bazaar-discord-events.js`; people Interested there become Interested
  here when they link Discord for the Role Bot.
  Files: `src/bazaarEvents.js`, `src/bazaarEventTime.js`, `src/bazaarEventImageRoute.js`,
  `src/socketHandlers/bazaarEvents.js`, `tools/bazaar-discord-events.js`,
  `public/js/modules/app-bazaar-events.js`, with hooks in `server.js`, `src/database.js`,
  `src/socketHandlers/index.js`, `src/socketHandlers/helpers.js`, `src/bazaarDiscordLinkRoutes.js`,
  `public/app.html`, `public/js/app.js`, `public/js/modmode.js`,
  `public/js/modules/perm-catalog.js`, `public/js/modules/app-perm-matrix.js` and
  `public/locales/en.json`. Tests: `test/bazaarEvents.test.js`, `test/bazaarEventTime.test.js`.
- **Several TURN addresses.** `TURN_URL` may list addresses separated by commas, such as the same
  relay over UDP and over TCP for networks that block UDP. File: `server.js`.
- **Category headers lit while open.** An open category header is highlighted and a collapsed one
  is dark, the reverse of upstream, so a lit header means its channels are showing.
  File: `public/css/style-sidebar.css`.
- **Discord mentions in copied history read as names.** History copied from Discord keeps
  Discord's codes (`<@id>`, `<@&id>`, `<#id>`); the client shows them as names when it draws a
  message, and the stored text is left alone. A person who linked Discord for the Role Bot shows
  as their Haven name, a role in the Role Bot's rules as its Haven role, and a copied channel as a
  link to it, for people who can see it. Anything else shows by its Discord name, looked up once
  with `tools/bazaar-discord-names.js` (channels @everyone cannot see keep their names hidden).
  Nobody is pinged.
  Files: `src/bazaarDiscordRefs.js`, `tools/bazaar-discord-names.js`,
  `public/js/modules/app-bazaar-discord-refs.js`, with hooks in `src/database.js`,
  `src/socketHandlers/bazaarRoleBot.js`, `public/js/app.js`,
  `public/js/modules/app-bazaar-role-bot.js`, `public/js/modules/app-message-content.js` and
  `public/locales/en.json`. Test: `test/bazaarDiscordRefs.test.js`.

**2026-10-29, based on Haven v4.27.0**

- **Ferry carries threads that are sub-channels.** A Discord thread imported into a sub-channel
  of its own (see above) stays joined to it once the sub-channel's parent is paired: the thread's
  new messages come into the sub-channel as chat lines, and messages written in the sub-channel
  go into the thread through the parent pairing's webhook. Upstream Ferry pairs channels only,
  so these messages became a Haven thread in the parent and nothing went back.
  Files: `src/bazaarFerryThreads.js` (new), with hooks in `src/ferry.js` and
  `src/socketHandlers/index.js`. Test: `test/bazaarFerryThreads.test.js`.
- **Relayed thread replies keep their Discord id.** A reply Ferry brings into a Haven thread or
  forum topic now stores the Discord message id, as a relayed chat line already did, so
  importing the same history later skips it instead of adding it twice.
  Files: `server.js`, `src/ferry.js`. Test: `test/bazaarFerryThreads.test.js`.
- **Catching up an imported channel.** A channel picked for a Discord import may carry `after`,
  a Discord message id, and only the messages after it are read. Writing a catch-up of a forum
  post already in Haven keeps its first new reply as a reply; upstream took the earliest
  message read for the post's opening message.
  File: `src/routes/import.js`. Test: `test/bazaarCatchUp.test.js`.
- **Threads that share a name all import.** The importer found each picked channel's messages by
  Discord id or by name, whichever matched first, so of several threads with the same name
  (say, "spam") every one after the first was written from the first one's messages and its
  own were lost. A pick with a Discord id is now matched by id alone.
  File: `src/routes/import.js`. Test: `test/bazaarCatchUp.test.js`.
- **Thread replies in paired chat channels reach Discord.** Upstream Ferry sent thread replies
  only for forum topics. A reply in a Haven thread of a paired chat channel now goes into the
  Discord thread on the Discord copy of the message the thread hangs from, and the thread is
  made there when it does not exist yet (named after the message). Replies written in that
  Discord thread come back under the same Haven message. A message with no Discord copy keeps
  its thread in Haven. Which Discord thread a Haven thread is lives in
  `bazaar_ferry_chat_threads`.
  Files: `src/bazaarFerryThreads.js`, with hooks in `src/database.js`, `src/ferry.js`,
  `src/socketHandlers/index.js` and `server.js`. Test: `test/bazaarFerryThreads.test.js`, with
  thread routes added to `test/fakeDiscord.js`.
- **Voice bubble.** While a voice channel with people in it is scrolled out of the channel list,
  or sits in a collapsed category, a small bubble pinned to the top or bottom edge of the list
  shows their avatars and the channel's name (or how many channels); clicking it opens the
  channel. The server icon carries a 🔊 badge while anyone is in a voice channel (private calls
  are not counted).
  Files: `public/js/modules/app-bazaar-voice-bubble.js` (new), with hooks in `public/js/app.js`,
  `public/js/modules/app-channel-unread.js` and `public/locales/en.json`.
  Test: `test/bazaarVoiceBubble.test.js`.
- **Long threads load in pages.** A thread or forum topic opens on its newest 150 replies, and
  older ones load 150 at a time from a "Show older replies" button at the top, or by scrolling up
  to it. Topics copied from Discord run to tens of thousands of replies, and upstream drew them
  all at once, which froze the desktop app. The server pages only for a client that asks
  (`paged` or `before` on `get-thread-messages`), so other clients and blog-mode topics still get
  the whole thread.
  Files: `public/js/modules/app-bazaar-thread-pages.js` (new), with hooks in
  `src/socketHandlers/messages.js`, `public/js/app.js`, `public/js/modules/app-socket-events.js`,
  `public/js/modules/app-threads.js`, `public/js/modules/app-move-to-thread.js` and
  `public/locales/en.json`. Test: `test/bazaarThreadPages.test.js`.

**2026-10-30, based on Haven v4.27.0**

- **Edits and deletes cross Ferry both ways.** A message deleted on either side is deleted on
  the other, whatever deleted it (a person, a moderator, a bulk delete, a self-destruct timer, a
  deleted account), and an edit follows its message. Upstream Ferry applied only Discord edits,
  and only to the last 500 messages relayed since the server started. Copied history counts too:
  each imported message keeps its Discord id. Exceptions: deleting a whole channel or its pairing
  deletes nothing on Discord; a protected Haven message stays; and a Discord delete of a message
  that has Haven thread replies marks it "[deleted on Discord]" instead of deleting it, because
  Discord keeps a thread's replies when its first message goes. A Discord edit to copied history
  replaces the words and keeps the pictures stored in Haven.
  Haven's deletes and edits are caught by triggers on `messages` into `bazaar_ferry_outbox`, and
  Ferry sends them while the setting `bazaar_ferry_sync_out` is `on`; more than 200 in a minute
  sets it to `paused` and sends nothing until it is turned back on. A thread's first message
  deleted in Haven deletes its whole Discord thread when the bot has Manage Threads. The bot needs
  Manage Messages to delete messages other people wrote. Pairs of Haven and Discord messages
  (`ferry_message_map`) are now kept for good instead of 90 days, and forum topics, forum replies
  and thread replies sent to Discord now record theirs.
  Files: `src/bazaarFerrySync.js` (new), with hooks in `src/ferry.js`, `src/ferryReplies.js`,
  `src/database.js`, `src/socketHandlers/index.js` and `src/socketHandlers/messages.js`.
  Test: `test/bazaarFerrySync.test.js`, with delete and edit routes added to `test/fakeDiscord.js`.
- **The voice bubble is a little bigger** (half again as big, then trimmed by a quarter on the
  user's word, so about an eighth bigger than release 10), and follows the reduced-motion setting when it
  scrolls to a channel. File: `public/js/modules/app-bazaar-voice-bubble.js`.
- **Ferry copies Discord's files into Haven.** A message Ferry brings in from Discord is posted at
  once with Discord's links to its pictures and files, as upstream; then each file on Discord's
  file servers is copied into Haven like an import's attachments (`src/importFiles.js`, privacy
  pass included), and the link becomes the picture, or the file with its player or download
  button. Discord signs those links and they stop working after about a day, so upstream's
  relayed pictures went dead. Links people paste count too. Open screens get the new text with no
  "edited" mark. The size cap is the server's upload limit, but at least 500 MB (Discord's largest
  upload); a file over it, or already gone, stays a link.
  Files: `src/ferry.js`, `src/importFiles.js`, `public/js/modules/app-socket-events.js`,
  `public/js/app.js`. Test: `test/bazaarFerrySync.test.js`, with Discord's file servers added to
  `test/fakeDiscord.js`.
- **Discord's stickers are Haven stickers.** A sticker sent on Discord is copied once into
  `uploads/stickers/` as `discord-<id>.png` (or `.gif`) and shows in Haven as a sticker; upstream
  relayed a link to Discord's picture. The guild's own stickers also go into the sticker picker as
  a "Discord" pack, each the first time Ferry sees it (GUILD_CREATE, GUILD_STICKERS_UPDATE), so
  one an admin removes in Haven stays removed. Discord's own Lottie stickers (Wumpus and friends)
  are drawn ahead of time into animated WebPs (see below); one with no drawing becomes
  "*[sticker: name]*". A pasted sticker link is copied the same way. Going out, a sticker from
  Haven's library is sent to Discord as its picture; upstream wrote "(file not found)". The
  importer keeps a message that is only a sticker, which upstream left out.
  Files: `src/bazaarStickers.js` (new, with table `bazaar_discord_stickers`), `src/ferry.js`,
  `src/database.js`, `src/routes/import.js`. Test: `test/bazaarFerrySync.test.js`.
  A guild sticker whose picture is already in Haven's library (a server template brings them
  along) is not added to the picker a second time.
- **Pins inside a forum topic or thread.** A reply can be pinned from its toolbar, by anyone who
  may pin, and the thread panel's 📌 button lists what is pinned in that topic only, up to 250 a
  topic (Discord's limit for a thread); choosing one jumps to it, loading older replies as needed. Upstream had no pin for a
  reply at all. The channel's own pins, and a forum's pinned topics, are the messages with no
  `thread_id`, so the channel's pin list and count leave reply pins out. A reply pin finds its
  channel from the message, not from the channel last opened, and is announced as
  `bazaar:thread-pin` so the channel's pin badge is left alone.
  Files: `src/socketHandlers/messages.js`, `public/js/modules/app-bazaar-thread-pins.js` (new),
  `public/js/modules/app-threads.js`, `public/js/modules/app-message-actions.js`,
  `public/js/modules/app-socket-events.js`, `public/js/modules/app-bazaar-thread-pages.js`,
  `public/js/app.js`, `public/locales/en.json`. Test: `test/bazaarThreadPins.test.js`.

- **Jumping to an old reply no longer lags.** A pin far up a long topic used to load every page
  between it and the newest, up to 40 in a row. `get-thread-messages` now takes `around` (the 75
  replies either side of one) and `after` (the next newer page, with `hasNewer`), so a jump draws
  only the replies around its target; newer ones load from a "Show newer replies" button at the
  foot or by scrolling down, and "jump to latest" goes back to the newest. While such a window is
  showing, a new reply is counted on that button rather than added below.
- **Pinned replies show their pictures.** The topic's pin list draws each pin as the topic does,
  with pictures and link cards (blurred when the reply is NSFW); a picture opens the viewer.
- **Thumbnail pictures are sized like Discord's.** In the Thumbnail image mode a picture is at
  most 550 by 350 pixels, as is a group of them. Full mode is unchanged.
  Files: `src/socketHandlers/messages.js`, `public/js/modules/app-bazaar-thread-pages.js`,
  `public/js/modules/app-bazaar-thread-pins.js`, `public/js/modules/app-socket-events.js`,
  `public/js/modules/app-thread-scroll.js`, `public/js/app.js`, `public/app.html`,
  `public/css/style.css`, `public/css/style-media-grid.css`,
  `public/css/style-profile-servers-modals.css`, `public/locales/en.json`.
  Test: `test/bazaarThreadPages.test.js`.

**2026-10-30, based on Haven v4.27.1** (merged in; everything above carries over unchanged)

- **Pins cross Ferry both ways.** A message pinned or unpinned on Discord is pinned or unpinned
  in Haven, in a channel, a forum post or a thread (Discord says only that a channel's pins
  changed, so Ferry reads its whole list and makes Haven match). A forum post pinned at the top
  of its Discord forum is a pinned topic in Haven. A Haven pin or unpin goes out through the
  edit/delete outbox (`bazaar_ferry_outbox`, kinds `pin` and `unpin`), so it waits, pauses and
  retries as they do; Discord needs the bot to hold Pin Messages, and without it the pin stays
  in Haven and the log says so once. A Haven pin is taken away by Discord's list only once it is
  known to have been on Discord (`bazaar_pin_seen`), so a pin Discord never had is never undone
  by it, and pins the history importer copies are not sent back. A Haven pin or unpin still
  waiting to go out wins over Discord's list. A Discord forum pins one post: while another is
  pinned there, a topic pinned in Haven stays pinned in Haven only rather than take its place.
- **The channel's 50-pin limit leaves reply pins out.** Since release 16 a reply's pin counts
  toward its topic's own limit, but the channel's limit still counted them too, so a forum whose
  topics held 50 pinned replies could pin nothing more.
  Files: `src/bazaarFerrySync.js`, `src/ferry.js`, `src/routes/import.js`,
  `src/socketHandlers/messages.js`.
  Tests: `test/bazaarFerrySync.test.js`, `test/fakeDiscord.js`, `test/bazaarThreadPins.test.js`.
- **Banner messages.** Right-click a channel, or a forum post, and choose 📜 Set Banner Message:
  an optional title, a message with pictures and files, and a blur for NSFW, in a window like
  Edit post. The banner hangs at the top of the channel, right under its header and above the
  topic bar (in a post, above the replies), and the messages give up its height and scroll
  beneath it. A post's banner is asked for each time the post opens, so one set while it was
  closed shows straight away. A long banner stops at about 40% of the screen and
  scrolls inside itself, and anyone can fold it to a slim strip, which sticks on that device
  until the banner changes. It sits under the channel header's drop-downs (search filters,
  the encryption menu), so they open over it. One banner a channel and one a forum post; chat
  threads have none.
  Set by whoever manages the channel's settings, and for a forum post also its starter. Haven
  only: Discord has nothing like it.
  Files: `src/bazaarBanners.js` (new), `src/socketHandlers/bazaarBanners.js` (new),
  `public/js/modules/app-bazaar-banners.js` (new), with hooks in `src/database.js`,
  `src/socketHandlers/index.js`, `public/js/app.js`, `public/app.html`,
  `public/js/modules/app-channels.js`, `public/js/modules/app-channel-context.js`,
  `public/js/modules/app-forum.js`, `public/js/modules/app-socket-events.js` and
  `public/locales/en.json`. Test: `test/bazaarBanners.test.js`.
- **Thread replies get the channel's right-click menu.** Right-click a reply in a thread or forum
  topic for Edit, Reply, Quote, Pin, React, Copy Link, Protect, Edit Tags, Mark NSFW, Mark as
  official and Delete, gated as in the channel, and Copy Link Address
  over a link. Right-clicking the author's name or picture opens the user menu. A protected
  reply shows its shield and has no Delete, and an official reply its role's colour and badge,
  when the thread loads and as it changes. A link to a reply opens its thread at that reply
  (`bazaar:locate-message`), however far back; so does a mention's jump. Opening a thread at a
  reply marks it read, as opening it at the end does. Not on a reply: Thread and Select
  messages; a role menu can never be in a thread, so Edit role menu never comes up.
  Files: `public/js/modules/app-bazaar-thread-menu.js` (new), with hooks in `public/js/app.js`,
  `public/js/modules/app-threads.js`, `app-messages.js` and `app-utilities.js` (a reply's
  files, for Delete and Edit Tags), and `src/socketHandlers/messages.js`.
  Tests: `test/bazaarThreadMenu.test.js`, `test/bazaarThreadMenuClient.test.js`.
- **Discord @mentions ping the Haven people they name.** A person mentioned in a message Ferry
  brings from Discord stays as Discord's `<@id>` instead of becoming their Discord name as plain
  text (upstream). Haven shows it by name the way it shows copied history: the Haven name of
  someone who linked Discord for the Role Bot, otherwise the Discord name, saved as the message
  arrives, so a mention reads right as soon as its person links. A linked person mentioned in a
  new message is pinged as for an @mention typed in Haven: sound, highlight, the mentions bell,
  and a push to their devices (not for a message sent on Discord with @silent, and not twice
  for the author of a Haven message the Discord reply answers). Copied history pings nobody.
  Linking Discord takes effect straight away, without a reload, and notifications (the reply
  push too) read the codes as names.
  Files: `src/bazaarFerryPings.js` (new), with hooks in `src/ferry.js`, `server.js`,
  `public/js/app.js`, `public/js/modules/app-bazaar-discord-refs.js`, `app-utilities.js`,
  `app-channel-unread.js` and `app-bazaar-role-bot.js`. Tests:
  `test/bazaarFerryPings.test.js`; `test/ferry.test.js` now expects the code kept.
- **Pictures from Discord show once.** Three changes:
  - A person's link that Discord unfurls as a "rich" embed (FxTwitter-style sites such as
    fixupx.com and vxtwitter.com do) is no longer copied in as text and pictures when Haven
    previews the link itself. Upstream read every rich embed as part of the message, which is
    right for a bot's embed but showed a person's tweet two or three times.
  - Haven previews a fixupx/vxtwitter/fxtwitter post link as the x.com post (the full X card),
    under the same allowlist rule as x.com.
  - Discord sends an update with no edit in it when it finishes unfurling a link. Ferry now
    ignores it for its copies. Rebuilding from it marked the message edited and put a pasted
    Discord file link back above the Haven copy that had replaced it. On a real edit, a
    copied Discord file link stays out.
  Files: `src/bazaarTwitterMirrors.js` (new), `src/ferry.js`, `src/routes/link-preview.js`.
  Tests: `test/bazaarTwitterMirrors.test.js`, `test/bazaarFerrySync.test.js`.
- **Discord codes read as names everywhere, and thread links open.** Reply lines, the thread
  list, a thread's header, the thread reply bar and forum cards show Discord's `<@id>` /
  `<#id>` as names, as messages already did. A `<#thread>` for a Discord thread that was
  copied as a Haven thread or forum topic (Discord gives a thread its first message's id)
  is now a link that opens it, shown only to people who can see its channel.
  Files: `src/bazaarDiscordRefs.js`, `public/js/modules/app-bazaar-discord-refs.js`,
  `app-message-content.js`, `app-threads.js`, `app-forum.js`, `public/js/app.js`.
  Test: `test/bazaarDiscordRefs.test.js`.
**2026-11-15, based on Haven v4.29.0** (4.28.0 and 4.29.0 merged in; everything above carries
over. Fork columns `bazaar_staff_topics` and `bazaar_role_exclude` moved with the channel list
into upstream's new `src/socketHandlers/channelList.js`; Ferry keeps the fork's edit, delete and
pin sync next to upstream's new reaction sync.)

- **Stream volume above 100% is really louder.** Upstream plays screen-share audio through a
  plain `<audio>` element by default (Web Audio drifted from the video over a TURN relay,
  #5426), and an element stops at 100%, so the 200% slider did nothing past halfway. A stream
  turned up past 100% now goes through a Web Audio gain node while it is, and back to native
  playout at 100% or under. The Debug opt-in still keeps every stream on the mixer.
  Files: `public/js/voice.js` (`_playScreenAudio`, `setStreamVolume`), `public/app.html`.
  Test: `test/bazaarStreamBoost.test.js`.
- **Save pictures and videos in another format.** Save on the picture menu opens a small menu
  beside it: Original (JPG), PNG, WebP (an animated GIF stays animated as WebP). Videos get a
  save button in their control row with Original (MOV), MP4, WebM. Still pictures are redrawn
  in the browser (works for encrypted DM pictures too); GIFs and videos are converted by the
  server's ffmpeg on request and streamed straight to the person saving, with nothing written
  to disk or kept: stored uploads are never converted. A video already in a codec the new
  container takes (a phone's H.264 .mov to MP4) is copied, not re-encoded. Two conversions at
  a time server-wide, one per person, at low priority. WebP originals offer PNG only, since
  ffmpeg 4.4 cannot read animated WebP.
  Files: `src/bazaarMediaConvert.js` (`GET /api/bazaar-convert`), `server.js`,
  `public/js/modules/app-bazaar-save-formats.js`, `app-media.js` (Save entry, `_saveContextImage`),
  `app-message-content.js` (video controls), `public/js/app.js`, `public/locales/en.json`.
  Test: `test/bazaarMediaConvert.test.js`.
- **Big topics and channels.** A client that cannot page a topic's replies (the Android app)
  gets its newest 1,000 replies (`hasMore` says there are older ones); before, a topic copied
  from Discord with more than 32,766 replies failed to open at all, since SQLite takes at most
  that many `?` parameters. A blog-mode topic still comes whole, and the lookups it runs
  (reply context, reactions, Discord reactions, tags, pins, official marks, picture votes) bind
  their id list as one JSON array (`IN (SELECT value FROM json_each(?))`), so it opens at any
  size. Every other one-`?`-per-item list in the server was checked and is bounded (a page, a
  capped selection, the server's users/roles/channels); a test counts them per file so a new
  one gets the same check.
  Files: `src/bazaarSqlList.js`, `src/socketHandlers/messages.js` (get-thread-messages),
  `src/messageHighlights.js`, `src/ferryReactions.js`, `src/forumVotes.js`.
  Tests: `test/bazaarBigData.test.js`, `test/bazaarSqlLists.test.js`.
- **Right side message buttons.** A toggle under Settings > Layout & Density > Message Box
  moves the message box's button bar (upload, emoji, GIF, poll and the rest, or the folded +)
  to the right of the box, between it and the Send button; the emoji, GIF and formatting
  pickers open from the right edge to match (not on phones, where they span the screen). Kept
  per browser like the other Message Box options. A browser that never had it set asks once
  through session-info (`bazaarNewAccount`): accounts made from 2026-11-18 on start with it on,
  older members keep the bar on the left until they turn it on.
  Files: `public/js/modules/app-bazaar-composer-side.js` (its CSS is injected from there),
  `src/bazaarComposerSide.js`, `src/socketHandlers/index.js` (session-info), `public/app.html`,
  `public/js/app.js`, `public/locales/en.json`. Test: `test/bazaarComposerSide.test.js`.
- **Discord @mentions of linked people are Haven @mentions.** When someone links Discord
  through the Role Bot, every message from Discord (copied history and Ferry) that mentions
  them as Discord's `<@id>` is rewritten as `@theirlogin`, so it turns up in search and on
  their @ list (mentions:me). New and edited Ferry messages are written that way from the
  start. It runs on a link, after an import and a little after each start; a login change or
  a removed link (`tools/bazaar-role-rules.js reset`, a deleted account) is followed, back to
  the code if need be. Only messages that belong to no Haven account are touched, so nothing
  goes back to Discord, and there is no edited mark. Old messages rewritten this way never
  light up an unread @mention mark in the channel list. Files: `src/bazaarLinkedMentions.js`,
  `src/bazaarFerryPings.js`, `src/socketHandlers/channelList.js`, `src/bazaarDiscordLinkRoutes.js`,
  `src/routes/import.js`, `src/socketHandlers/index.js`, `src/database.js`. Test:
  `test/bazaarLinkedMentions.test.js`.
- **Reactions on all of history, sub-channels and threads.** Upstream Ferry carries
  reactions only on messages it carried itself, in channels with a pairing of their own.
  Here they also cross on copied history (by `messages.discord_message_id`), in sub-channels
  made for a Discord thread (through the parent's pairing) and on thread and forum-topic
  replies (the Discord thread is the mapped one, or the id of the thread's first message). A
  linked Discord person's reaction shows under their Haven name. `tools/bazaar-reaction-sync.js`
  puts the reactions already there in line with Discord's: the importer had written every
  Discord reaction under the admin who ran the import, one per emoji; those become the real
  people, reactions since added or taken off on Discord follow, and Haven reactions Discord
  never saw get the bot's. Run it again after a Discord import. Files:
  `src/bazaarFerryReactions.js`, `src/bazaarReactionSync.js`, `src/ferryReactions.js`,
  `src/socketHandlers/index.js`. Test: `test/bazaarReactionSync.test.js`.
- **The member list folds; the right sidebar no longer hides.** Upstream's arrow at the right
  edge, which hid the whole right sidebar, is gone, and a browser that had the sidebar hidden
  gets it back. Instead a small tab hangs from the top border of the members section, at its
  right end. It folds the member list (online and offline) down into the "Members" bar, and the
  Voice section grows into the space; Invite Users and Settings stay as they are. Folded, the
  tab sticks up from the section's bottom border, under the heading, and unfolds it. The
  heading reads "Members" rather than "Online", since it heads both lists. Anything that still presses the
  old arrow, such as the Chrome Layout plugin's People button, folds the member list too. The choice is kept in the browser. The list now scrolls under that bar
  rather than taking the bar with it. Files: `public/js/modules/app-bazaar-members-fold.js`,
  `public/js/app.js`, `public/locales/en.json`. Test: `test/bazaarMembersFoldClient.test.js`.
- **Chrome Layout's + menu shows.** The plugin's Join / Create / Temporary channel menu hangs
  from the Channels heading with `position: absolute`, but nothing positioned the heading, so
  the menu was placed against the whole left sidebar, below its bottom edge, and cut off:
  clicking + seemed to do nothing. The heading is positioned now. Kept out of the plugin file
  so upstream's updates to it merge cleanly. Files: `public/js/modules/app-bazaar-layout-fixes.js`,
  `public/js/app.js`. Test: `test/bazaarLayoutFixesClient.test.js`.
- **Your chosen microphone is kept.** Upstream forgot the microphone picked in Voice Settings
  whenever it could not be opened when joining (unplugged, asleep, a Bluetooth headset not yet
  connected), so the next call started on the default microphone for good. Now the choice is
  only replaced when you pick another option. While it is missing, Voice Settings shows it as
  "<name> (not connected)" and calls use the default; when it comes back, a call in progress
  switches to it by itself. Files: `public/js/voice.js`, `public/js/modules/app-voice.js`,
  `public/js/modules/app-voice-controls.js`, `public/app.html`, `public/js/app.js`,
  `public/locales/en.json`. Test: `test/bazaarSavedMic.test.js`.
- **Messages that mention you stand out.** The whole message is lit in the theme's accent
  colour (a faint wash and a bar down its left side), not just the @name inside it, in chat,
  threads and forum posts. It counts @you, a role you hold, @everyone / @here, and replies to
  your messages; your own messages are never lit. The @you chip takes the accent colour too.
  The reply line now carries the id of the person replied to so a reply can be recognised.
  Files: `public/js/modules/app-bazaar-mention-highlight.js`,
  `public/js/modules/app-message-content.js`, `public/js/app.js`.
  Test: `test/bazaarMentionHighlightClient.test.js`.
- **The @ mentions list opens quickly.** Its search (mentions:me) read every message twice,
  once to count and once for the page, about 6 s on a server with a million messages, with the
  whole server waiting. Two partial indexes (messages holding an @, and messages by author) and
  a search written to use them bring it to well under a second, with the same results. Files:
  `src/bazaarMentionIndexes.js`, `src/database.js`, `src/mentionFilter.js`.
  Test: `test/bazaarMentionIndexes.test.js`.
- **Discord-style unread marks in the channel list.** Upstream put a red count of every unread
  message on a channel, so a busy channel looked like it was full of pings. On server channels
  (DMs keep their counts) there is now a red number only for what mentions you, then an
  accent-coloured dot when anything is unread, then 🧵 if a thread you follow has replies you
  have not seen, then 💬 for a forum post you are in. The number counts @you, a reply to you,
  @everyone / @here, and roles you hold, in the channel or its threads (the thread bell is folded into it, and clicking the
  number still opens the thread). A muted channel shows only the red number. Folded parents,
  categories and tag groups show what is inside them, and the tab title shows the mention count,
  or a dot. "Follow" is Haven's rule: started, replied in, or opened. The server sends each
  channel's mentions and thread news on connect (`bazaar-unread-marks`), and the @ mentions list
  and live counts use the same rule. Files: `public/js/modules/app-bazaar-unread-marks.js`,
  `public/js/modules/app-mentions.js`, `public/js/app.js`, `public/locales/en.json`,
  `src/bazaarUnreadMarks.js`, `src/socketHandlers/channelList.js`,
  `src/socketHandlers/channels.js`, `src/socketHandlers/messages.js`, `src/mentionFilter.js`.
  The group names (@everyone, @here, your roles) are tested by one SQL function
  (`bazaar_mentions_any`, a single regex) rather than a pattern per name, which kept the @ list
  under a second for someone holding 36 roles.
  Tests: `test/bazaarUnreadMarks.test.js`, `test/bazaarUnreadMarksClient.test.js`.
- **The thread name heads the thread panel.** Upstream showed who started the thread in bold
  with the thread's name under it in plain text; now the name is on top in bold and the starter
  under it in plain text; the channel's Threads list rows likewise (CSS only,
  `public/js/modules/app-bazaar-layout-fixes.js`).
  Test: `test/bazaarLayoutFixesClient.test.js`.
- **Quote tweets show what they quote, and GIF pages show the GIF.** An X / fxtwitter /
  vxtwitter link to a quote tweet showed only the outer post, so the quoted post's video or
  pictures (usually the point) were missing; the fxtwitter API's `tweet.quote` now comes along
  as `data.quote` (`src/bazaarTweetQuote.js`) and is drawn inside the card. The X card also
  keeps the API's own picture instead of fxtwitter's page picture, which showed the quoted
  media a second time. A Tenor, GIPHY or KLIPY page link shows as the GIF itself, through the
  media proxy, instead of a title card with a video to press. KLIPY pages (what Discord's GIF
  picker shares) stop robots with a Cloudflare check, so they come from KLIPY's Items API by slug
  with the server's KLIPY key (`klipy_api_key`, the one the GIF picker uses;
  `src/bazaarKlipy.js`); without a key they stay plain links.
  Files: `src/routes/link-preview.js`, `public/js/modules/app-bazaar-link-embeds.js`,
  `public/js/modules/app-link-previews.js`, `public/js/app.js`.
- **Old and bare Discord file links work again, where Discord still has the file.** Discord serves an uploaded file only while
  its link carries a fresh signature, so a bare link someone sent (a saved GIF) or a relayed
  link more than a day old showed as a broken picture. Ferry's bot signs them again with
  Discord's `POST /attachments/refresh-urls` (`src/bazaarDiscordLinks.js`, 50 links a call,
  remembered until they run out): Ferry's file copier does it before copying, so such a link
  in a relayed message becomes a Haven file like an attachment, and the media proxy does it
  when someone views an old one, keeping the file under the link as written.
  Files: `src/ferry.js`, `src/mediaProxy.js`, `src/routes/link-preview.js`.
  Test: `test/bazaarLinkEmbeds.test.js`.
- **Link previews that never showed.** The server allows 60 new previews a minute per person,
  and the client gave up a rate-limited one after 4 tries (about 12 s), so in a channel full of
  links every card past the 60th stayed missing; it now tries 25 times, past the minute. An empty
  preview (a site or fxtwitter slow for a moment) is kept 2 minutes instead of 30, so one bad
  answer no longer blanks a link for everyone for half an hour.
  Files: `public/js/modules/app-link-previews.js`, `src/routes/link-preview.js`.
  Test: `test/bazaarLinkEmbeds.test.js`.
- **Discord's own stickers drawn as Haven stickers.** Discord's sticker packs are Lottie
  animations, which no Haven client draws (the Android app is native and could not run a
  player). `tools/bazaar-discord-stickers.js draw` downloads all of them and draws each into an
  animated WebP (180 px, 30 frames a second, with `tools/bazaar-lottie-render.py`: Python's
  rlottie-python and Pillow, needed only while drawing) in `<data>/bazaar-lottie-stickers/`.
  Haven takes them in when it starts (`adoptLottie`, cleaned like any upload, kept out of the
  picker), and a relayed Lottie sticker shows as `/uploads/stickers/discord-<id>.webp`, which
  still works once Discord is gone. `... relink` gives older messages that kept only the
  sticker's name ("*[sticker: Clumsy]*") the drawing: by the name when only one Lottie sticker
  has it, otherwise by asking Discord which sticker the message had.
  Files: `src/bazaarStickers.js`, `src/ferry.js`, `tools/bazaar-discord-stickers.js`,
  `tools/bazaar-lottie-render.py`. Test: `test/bazaarDiscordBackfill.test.js`.
- **Discord files in older messages copied into Haven.** A while after Ferry first connects,
  each older message holding a link to a Discord file is tried once through Ferry's copier
  (signed first, 50 links a call) and remembered in `bazaar_discord_backfill`. The setting
  `bazaar_discord_backfill` picks which files: `videos` (default), `all`, or `off`. Measured
  2026-12-10, almost all such links (pasted from other servers' channels, 2018-2022) are files
  Discord itself has deleted, so they stay links; the media proxy now remembers a Discord file
  that answered 404 even when signed (six hours) instead of signing and fetching it again on
  every view.
  Files: `src/ferry.js`, `src/bazaarDiscordLinks.js`, `src/routes/link-preview.js`.
  Tests: `test/bazaarDiscordBackfill.test.js`, `test/bazaarLinkEmbeds.test.js`.
- **Copy Link on pictures, and GIF links shown as just the GIF.** The picture menu (right-click
  on a picture) had Save, Copy Image and Open in New Tab but no way to copy the link; it now has
  Copy Link Address, which copies the link as it was posted (the Tenor/GIPHY/KLIPY page for a GIF
  drawn from one, the picture's own address otherwise), never the media proxy's address with the
  viewer's media token in it. A message that is nothing but a GIF page link now shows only the
  GIF, as on Discord; the link comes back if the GIF cannot be loaded, and a spoilered link stays.
  Files: `public/js/modules/app-bazaar-link-embeds.js`, `public/js/modules/app-link-previews.js`,
  `public/js/app.js`. Test: `test/bazaarLinkEmbeds.test.js`.
- **"No longer on Discord" beside deleted Discord files.** Most old Discord file links in Haven point
  at files Discord itself has deleted. When Discord answers 404 to a freshly signed link (the file
  copier or the media proxy finds this), the file is remembered in `bazaar_discord_gone`, and Haven
  Desktop and the browser write a small "no longer on Discord" note after such a link; a picture that
  can no longer show becomes its link with the note instead of a broken picture. The message itself is
  not changed (the Android app, which draws messages itself, shows the plain link). The client asks
  `POST /api/bazaar-discord-gone` (signed in, up to 100 links a call). The file backfill can now be set
  to `all` to copy every surviving Discord file, not only videos.
  Files: `src/bazaarDiscordLinks.js`, `src/ferry.js`, `src/routes/link-preview.js`, `server.js`,
  `public/js/modules/app-bazaar-link-embeds.js`, `public/js/modules/app-link-previews.js`,
  `public/js/app.js`, `public/locales/en.json`. Tests: `test/bazaarLinkEmbeds.test.js`,
  `test/bazaarDiscordBackfill.test.js` (and `test/fakeDiscord.js`, which now signs links).
- **Create Channel opens as a pop-up from the "+" by the Channels heading.** The "+" by the Channels
  heading did nothing: the ChromeLayout plugin read who may create channels once, before the
  account had loaded, so Create stayed greyed out, and Create only opened the Create Channel section
  further down the sidebar. That section is gone from the sidebar; its form now opens in a pop-up from
  that "+" (and from the plugin's menu, which now checks permissions each time it opens), and closes
  after a channel is made, on Escape, × or a click outside. The temporary-channel button opens the same
  pop-up with Temporary ticked. Join a Channel is unchanged.
  Files: `public/js/modules/app-bazaar-create-channel.js`, `public/js/modules/app-channels.js`,
  `public/js/app.js`, `plugins/ChromeLayout.plugin.js`. Test: `test/bazaarCreateChannel.test.js`.
- **Haven rests while its window is not in use.** Haven Desktop turns background throttling off (for
  voice), which also kept every frame loop and CSS animation running at full speed behind other
  windows, and the window never reports itself hidden. While the window does not have focus or is
  hidden, `html.bz-asleep` is set: CSS animations end at once (message animations, theme effects,
  spinners), requestAnimationFrame runs at most ten times a second, the RGB theme holds its colors,
  and the frame-rate sampler stops (it also used to ask for a frame on every refresh for as long as
  the tab was hidden). Voice, video and the connection are untouched.
  Files: `public/js/modules/app-bazaar-background.js`, `public/js/modules/app-context.js`,
  `public/js/theme.js`, `public/app.html`, `public/js/app.js`. Tests: `test/bazaarBackground.test.js`,
  `test/accessibilitySettings.test.js` (allows the extra check).
- **Game Servers.** A sidebar section under Events lists the community's game servers: name, a
  green or red dot, and players online out of the most allowed (hover for who is playing). Clicking
  one opens its forum post. The admin adds a server with only its address (as players type it) and
  the post's link (right-click the post, Copy Link); a Test button shows what the server answers
  before saving. Everything else is asked of the server every 10 seconds (45 before release 89), and clients are told to
  look again only when something shown changes. Each game has its own harness; Minecraft is the
  first: the Server List Ping (SRV record looked up when no port is given; an address that is this
  machine's own, public or local, is reached over loopback, with the typed name kept in the
  handshake so a proxy's forced hosts route it). Behind a Velocity proxy, the proxy's
  `proxyBackend` field (plugin Large Backend Packets 1.1.0) says whether the server behind it is
  up and its own version; without it, the proxy's "If you see this, the server is down" text means
  down. Only the admin may add, change or remove servers (Haven connects to whatever is entered);
  a server shows to the members of its post's channel. A sidebar layout saved before a new section
  existed now puts that section after the one it follows on the page, instead of leaving it above
  the rest.
  Files: `src/bazaarGameServers.js`, `src/socketHandlers/bazaarGameServers.js`,
  `src/socketHandlers/index.js`, `src/database.js`, `public/js/modules/app-bazaar-game-servers.js`,
  `public/app.html`, `public/js/app.js`, `public/js/modmode.js`. Test: `test/bazaarGameServers.test.js`.
- **Threads and forum posts stay at their end while pictures load.** A thread or forum post opens
  on its newest reply, but pictures, GIFs, videos and link cards loading in afterwards pushed the
  end down, so it ended up scrolled up a little (the main chat already held its place). A thread
  that opened at its end now stays there as they load; scrolling up lets go, scrolling back to the
  end holds again. A thread opened on an older reply (a pin, a mention) and a blog-style post
  opened at its top are left where they are.
  Files: `public/js/modules/app-bazaar-thread-pages.js`, `public/js/modules/app-socket-events.js`,
  `public/js/app.js`. Test: `test/bazaarThreadHoldBottom.test.js`.
- **Events' and Game Servers' "+" buttons are the same size,** halfway between the two sizes they
  had (Events' was smaller than the other sidebar buttons, Game Servers' larger).
  Files: `public/js/modules/app-bazaar-events.js`, `public/js/modules/app-bazaar-game-servers.js`,
  `public/js/app.js`. Test: `test/bazaarThreadHoldBottom.test.js`.
- **Chrome Layout's "+" by the Channels heading opens its menu.** After two fixes to the plugin its
  Join / Create / Temporary menu still did not show on the user's screen: it is drawn inside the
  Channels heading, where the sidebar's panes can clip or cover it. The fork now takes that click and
  draws the same choices in its own menu, fixed on top of the page under the button; Create and
  Temporary open the Create Channel pop-up, Join opens Join a Channel in the sidebar. Someone who may
  only make temporary channels is asked for a name, as before.
  Files: `public/js/modules/app-bazaar-create-channel.js`, `public/js/app.js`.
  Test: `test/bazaarCreateChannel.test.js`.
- **Game Servers: Steam games.** A second harness asks a server what Steam's server browser asks
  (A2S_INFO, then A2S_PLAYER for who is playing, following the challenge servers send first), so
  Source and GoldSrc games (Team Fortress 2 Classic, OpenFortress, Sven Co-op...) and other games
  that answer on a Steam query port (Project Zomboid, Don't Starve Together, Abiotic Factor...) can
  be listed. Both reply forms are read (Source's and GoldSrc's older one); bots are not counted as
  players; the row shows the game's own name and version, and hovering shows the map and who is
  playing. The address is the query port, 27015 if none is given; an address that is this machine's
  own is asked over loopback.
  Files: `src/bazaarGameServers.js`, `public/js/modules/app-bazaar-game-servers.js`, `public/js/app.js`.
  Tests: `test/bazaarGameServers.test.js`, `test/bazaarThreadHoldBottom.test.js`.
- **Voice Channels on the right.** The right sidebar's Voice section (who is in voice in the channel
  being viewed) is now a second channel list, "Voice Channels": every channel with voice on is listed
  there instead of in the channels list on the left, with who is in it under each one, and the
  section takes at most half the sidebar (it scrolls inside). Its + (for those who may create
  channels) opens the Create Channel pop-up as "Create Voice Channel", whose Voice box stays ticked.
  Haven's own renderer draws both lists (categories, folding, sub-channels, unread counts, the ...
  menu), so categories work there as on the left; dragging works in both lists, for your own order
  (⇅) and for an admin's order for everyone, which are read from both lists together. Chrome
  Layout's Join Voice buttons and each channel's ... menu work on the right list too. With "Hide
  Voice Panel" on, or on screens 900px wide or less (where the right sidebar slides out), voice
  channels stay on the left and the section is Haven's Voice section as before. People in voice show
  their profile picture by their name, a little larger than before, with what the hidden roster
  showed: the red LIVE badge (click to watch their screen), 📹 for a camera, and a click on the name
  for their profile.
  Files: `public/js/modules/app-bazaar-voice-channels.js` (new), `public/js/modules/app-channels.js`,
  `public/js/modules/app-channel-unread.js`, `public/js/modules/app-channel-personal-order.js`,
  `public/js/modules/app-bazaar-create-channel.js`, `plugins/ChromeLayout.plugin.js`,
  `public/js/app.js`, `public/locales/en.json`.
  Tests: `test/bazaarVoiceChannels.test.js`, `test/bazaarCreateChannel.test.js`.
- **Mark as Read reads threads and forum posts too.** "Mark as Read" on a channel, "Mark everything
  as read" and a forum's "Mark all read" only moved the channel's own read position, so the
  sidebar's 🧵 and 💬 and the red number for thread mentions stayed on, and the 🧵 came back after a
  reload. Now every thread and forum post you follow in that channel (or in every channel you are
  in) is read up to its latest reply, on the server and on all your devices at once; threads you do
  not follow are left alone, so marking read never makes you follow them. "Mark everything as read"
  reads every forum, not only those with a count, and "Mark read" on one row of the Threads list
  clears that post's 💬 and mentions too. The menu offers "Mark as Read" whenever any of these marks
  is showing.
  Files: `src/bazaarUnreadMarks.js`, `src/socketHandlers/bazaarMarkRead.js` (new),
  `src/socketHandlers/index.js`, `public/js/modules/app-bazaar-unread-marks.js`,
  `public/js/modules/app-channel-menu.js`, `public/js/modules/app-channel-context.js`,
  `public/js/modules/app-forum.js`, `public/js/app.js`.
  Tests: `test/bazaarUnreadMarks.test.js`, `test/bazaarUnreadMarksClient.test.js`.
- **Sidebars stay put.** The left sidebar (channels, Join a Channel, Game Servers, Events, your
  status) could shift upward and stay there: it never scrolls itself, only the lists inside it do,
  but a jump to a channel, a focused box or a text selection deep inside could still move it, and
  nothing could move it back. Any box in either sidebar that may not scroll is now put straight
  back when something moves it; the lists that do scroll keep their place.
  Files: `public/js/modules/app-bazaar-voice-bubble.js`, `public/js/app.js`.
  Test: `test/bazaarVoiceBubble.test.js`.
- **Pictures for everyone in voice.** Someone in a voice channel showed only a letter until you
  joined (or viewed) that channel: the sidebar took pictures from the online list, which covers only
  the channel you are in. The server now sends each person's profile picture with the voice lists
  (the live update and the list sent on reconnect), and the sidebar uses it.
  Files: `src/socketHandlers/index.js`, `public/js/modules/app-socket-channels.js`,
  `public/js/modules/app-bazaar-voice-channels.js`, `public/js/app.js`.
  Test: `test/bazaarVoiceChannels.test.js`.
- **Sidebar menus on top.** A voice user's menu (volume, mute, kick) and the channel list's + menu
  sat on a lower layer than a forum topic or thread open in the side panel and the message box, so
  they opened behind them. The status menu (Set status, custom status, activity sharing) was built
  inside the user bar, so it was drawn in the left sidebar's own layer, and typing in its box could
  slide the whole sidebar sideways. Those menus now sit above the side panel (under profile cards),
  and the status menu is moved out to the page when it opens.
  Files: `public/js/modules/app-bazaar-sidebar-menus.js` (new), `public/js/app.js`.
  Test: `test/bazaarSidebarMenus.test.js`.
- **Tighter left sidebar.** The left sidebar's sections (Events, Game Servers, Join a Channel, the
  channel list) had 12px above and below and 16px at the sides each, and a gap under every heading
  even when folded. They now use 6px and 12px, with no gap under a folded heading, and the channel
  list reaches as close to the edge as the right sidebar's lists.
  Files: `public/js/modules/app-bazaar-sidebar-menus.js`, `public/js/app.js`.
  Test: `test/bazaarSidebarMenus.test.js`.
- **Voice pictures on first load too.** The voice lists sent when the page loads (and to someone
  joining a call) are built in `voice.js`, which still left the picture out, so people in a voice
  channel showed a letter until a later update. Every voice list now carries it.
  Files: `src/socketHandlers/voice.js`.
- **Drag sidebar sections by their names.** Events, Game Servers, Join a Channel and Channels can be
  rearranged by pressing on a section's name and dragging it up or down; an accent line shows the
  border it will land on. A short press still folds the section, and the + / ⇅ / 📋 buttons are not
  handles. The order is kept where Haven's layout mode keeps it (`haven-layout`), so it comes back
  on every load and Haven's layout reset undoes it.
  Files: `public/js/modules/app-bazaar-section-drag.js` (new), `public/js/app.js`.
  Test: `test/bazaarSectionDrag.test.js`.
- **Voice Channels fill the space when Members is folded.** Folding the member list pulled
  everything up and left the space empty, because Voice Channels kept its half-height cap. With the
  member list folded the cap is lifted and the voice channels reach down to the folded Members bar.
  Files: `public/js/modules/app-bazaar-voice-channels.js`, `public/js/app.js`.
  Test: `test/bazaarVoiceChannels.test.js`.
- **Sections move between the sidebars.** Voice Channels and Members can be dragged by their names
  too, and any section can be dragged to the other sidebar: the accent line shows the landing border
  in whichever sidebar the pointer is over. On the right, sections go above the pinned Invite Users,
  voice controls and Settings. The arrangement is kept in this browser (`haven_bz_sidebar_sections`).
  At 900px and under the right sidebar is a slide-out drawer, so there each section stays on its own
  side (in the saved order) and dragging is off. Haven's layout reset puts everything back.
  The member-list fold, the Voice Channels fill and the tighter section padding are keyed to the
  sections themselves now, so they work on either side.
  Files: `public/js/modules/app-bazaar-section-drag.js`, `app-bazaar-members-fold.js`,
  `app-bazaar-voice-channels.js`, `app-bazaar-sidebar-menus.js`, `public/js/app.js`.
  Tests: `test/bazaarSectionDrag.test.js`, `test/bazaarMembersFoldClient.test.js`,
  `test/bazaarVoiceChannels.test.js`, `test/bazaarSidebarMenus.test.js`.
- **A line above every moved section; Braid keeps sections home.** Channels draws no line under
  itself, so a section dragged under it (Members, whose fold tab hangs from that edge) had no top
  line. Every section after the first now draws one over the line above it. The Braid Layout plugin
  hides the right sidebar, so while it is on, every section shows on its own side (as on narrow
  screens) and dragging is off; turning Braid off brings the arrangement back.
  Files: `public/js/modules/app-bazaar-section-drag.js`, `public/js/app.js`.
  Test: `test/bazaarSectionDrag.test.js`.
- **Braid Layout gets its own draggable arrangement.** Instead of keeping every section on its own
  side, Braid now has a separate arrangement (`haven_bz_sidebar_sections_braid`) that starts that
  way and can be dragged like the classic one. Braid hides the right sidebar until its People panel
  is opened; with it open, Voice Channels or Members can be dragged into Braid's sidebar so they
  stay in view. Turning Braid on or off swaps between the two arrangements, and Haven's layout
  reset clears both.
  Files: `public/js/modules/app-bazaar-section-drag.js`, `public/js/app.js`.
  Test: `test/bazaarSectionDrag.test.js`.
- **Braid shares the section arrangement.** Release 60 gave Braid its own arrangement starting
  from the defaults, so sections moved to the left in the normal layout went back to Braid's
  hidden right sidebar. Braid now uses the same arrangement: whatever is on the left (Voice
  Channels, Members) stays in view in Braid, and dragging in either layout changes both. The
  layout reset also clears release 60's separate Braid arrangement.
  Files: `public/js/modules/app-bazaar-section-drag.js`, `public/js/app.js`.
  Test: `test/bazaarSectionDrag.test.js`.
- **Braid brings Voice Channels over by itself.** While Braid is on, Voice Channels sitting in the
  hidden right sidebar is shown at the bottom of Braid's sidebar, by its voice controls. That is not
  saved: turning Braid off puts it back, and other drags save it at its place on the right.
  Dragging Voice Channels by hand makes its new place the saved one.
  Files: `public/js/modules/app-bazaar-section-drag.js`, `public/js/app.js`.
  Test: `test/bazaarSectionDrag.test.js`.
- **Orange badge for new threads and forum posts (release 63).** After the red mention number, a channel shows an orange number and 🧵 for threads started there since you last opened its Threads list (the 🧵 button in the channel header, which shows the same number), and a forum shows an orange number and 💬 for posts made since you last opened the forum.
  Hovering says what it counts. Your own threads, threads on your own messages and threads you already follow are left out; muted channels show none; folded categories add theirs up.
  Opening the list clears it on every device, and so do Mark as Read and Mark everything as read. Nothing from before the release counts.
  Files: `src/bazaarNewItems.js` (table `bazaar_news_seen`, setting `bazaar_news_baseline`), `src/bazaarUnreadMarks.js`, `src/socketHandlers/bazaarMarkRead.js` (`bazaar-news-seen`), `src/database.js`, `public/js/modules/app-bazaar-unread-marks.js`, `public/locales/en.json`, `public/js/app.js`.
  Tests: `test/bazaarNewItems.test.js`, `test/bazaarUnreadMarksClient.test.js`, `test/bazaarUnreadMarks.test.js`.
- **Links in angle brackets get no preview (release 64).** As in Discord, a link written as `<https://…>` shows as a plain clickable link: the brackets go, and it gets no preview card, video player or inline picture. In standard Markdown the same brackets already mean "just a link". A bare link still gets its preview as before, and Discord messages relayed in with the brackets now look the way they did on Discord.
  Files: `public/js/modules/app-message-content.js`, `public/js/modules/app-link-previews.js`, `public/js/modules/app-search.js`, `public/js/app.js`.
  Test: `test/bazaarNoEmbedLinks.test.js`.
- **Settings gear on the soundboard sidebar (release 65).** In sidebar mode the soundboard buttons only show and hide the sidebar, so the Sound Manager (hotkeys, list view, hidden sounds, and the sidebar mode switch itself) could not be opened. A ⚙️ at the right of the sidebar's "Soundboard" header now opens it.
  Files: `public/app.html`, `public/css/style-streams-markdown.css`, `public/css/style.css`, `public/js/modules/app-sounds.js`, `public/locales/en.json`, `public/js/app.js`.
  Test: `test/bazaarSoundboardGear.test.js`.
- **"Strong (AI)" noise reduction, and a 5 second comparison (release 66).** RNNoise only turns typing down while someone talks. Voice Settings > Noise Reduction has a fourth option, Strong (AI), which runs DeepFilterNet3 in the sender's browser: files and licences in `public/js/vendor/dfn3/` (from `@workadventure/noise-suppression` 0.2.0, MIT), served from this server and downloaded (about 12 MB) only when someone picks Strong or runs the comparison. RNNoise is now called Light (AI); it covers the mic while Strong loads, and takes over with a notice when Strong can't start or the device can't keep up. With Strong the mic is opened without the browser's own noise suppression. "Record 5 s and compare" records the mic through Off, Light and Strong at the same moment and plays each one back, only to the person themselves.
  Also fixed: after a dropped connection the automatic rejoin left RNNoise off while the setting still showed it on; and after a mic switch the call no longer heard the soundboard.
  Files: `public/js/bazaar-strong-noise.js`, `public/js/modules/app-bazaar-noise-test.js`, `public/js/vendor/dfn3/`, `public/js/voice.js`, `public/app.html`, `public/theme-preview.html`, `public/js/app.js`, `public/locales/en.json`.
  Test: `test/bazaarStrongNoise.test.js`.
- **Soundboard: your own volume for each sound, and Mute all (release 67).** Sounds used to be mixed into the microphone of the person who played them, so a listener could only turn a sound down by turning that person down. Now playing a sound sends its name (`bazaar-soundboard-play`); the server checks the player is in the call, the channel's soundboard is on, the sound exists, and a limit of 8 plays per 10 seconds, then tells the rest of the call, and each person's Haven plays the file itself at the admin's level for the sound × their own level × their Soundboard volume in Settings > Sounds (now "sounds you hear"). The Sound Manager has a My Volumes tab for everyone: Mute all soundboard sounds at the top, then a slider and a ▶ preview (heard only by you) per sound, saved to the account as the preferences `soundboard_levels` and `soundboard_mute_all`. Mute all also silences your own sounds for you and bot-played sounds; deafened people and people who turned the player down to 0 don't hear them either. The ▶ in the admin Manage tab no longer plays into the call. Haven pages say they can do this (`bazaar-soundboard-hello`); the Android app has its own voice client and an unreloaded page can't, so in a call with either the player is told to mix the sound into their microphone the old way and it isn't sent by name: everyone hears it once, without their own levels.
  Files: `src/bazaarSoundboard.js` (also now holds the built-in sound list), `src/socketHandlers/bazaarSoundboard.js`, `src/socketHandlers/index.js`, `src/socketHandlers/users.js`, `src/socketHandlers/postgresPreview.js`, `src/routes/media-library.js`, `public/js/modules/app-bazaar-sound-levels.js`, `public/js/modules/app-sounds.js`, `public/js/modules/app-socket-events.js`, `public/js/modules/app-master-volume.js`, `public/js/voice.js`, `public/js/app.js`, `public/app.html`, `public/locales/en.json`.
  Test: `test/bazaarSoundboard.test.js` (and two older tests now accept any later `?v=` of app-sounds.js / app-socket-events.js).
- **Mute sounds for one person (release 68).** Right-clicking someone in a call (or their ⋯ button) offers Mute sounds next to Mute and Deafen: you hear none of the soundboard sounds they play, whatever your My Volumes levels, while their voice still comes through. Saved to the account as the preference `soundboard_muted_users` (a list of user ids, never your own). In a call that falls back to mixing sounds into the microphone (someone on the Android app or an unreloaded page), their sounds arrive inside their voice and can't be held back.
  Files: `src/bazaarSoundboard.js`, `src/socketHandlers/users.js`, `src/socketHandlers/postgresPreview.js`, `public/js/modules/app-bazaar-sound-levels.js`, `public/js/modules/app-users.js`, `public/js/app.js`, `public/locales/en.json`.
  Test: `test/bazaarSoundboard.test.js`.
- **Deafen works in relayed calls (release 69).** Haven's Deafen for one person (right-click them in a call) only swapped a silent track into a direct connection, and a call through the voice relay has none, so they still heard you. The page now tells the server who it has deafened (`bazaar-deafen`, and with every voice-join and voice-rejoin), and the relay stops sending them your microphone; they don't get your soundboard sounds either. It holds through dropped connections. A list that has not been sent (the Android app) changes nothing.
  Files: `src/socketHandlers/bazaarDeafen.js`, `src/socketHandlers/index.js`, `src/socketHandlers/voiceRelay.js`, `src/socketHandlers/bazaarSoundboard.js`, `src/voiceRelay/mediasoup.js`, `src/voiceRelay/index.js`, `public/js/voice.js`.
  Test: `test/bazaarDeafen.test.js` (and `test/channelCodeClientState.test.js` expects the new field).
- **Top bar banner, bigger Mute and Deafen, folded sub-channels, a way out of fullscreen (release 69).** The server banner is now the right side of the top bar and fades out to the left before the buttons and the update notice, instead of a strip above the messages; its height and header style settings are hidden, as they no longer apply. Your own Mute and Deafen are two wide labelled buttons in a row of their own, amber while on, in the voice controls and in the sidebar option. Sub-channels start folded until you unfold them; the one you have open stays visible. An embedded player in fullscreen (YouTube Shorts have no exit of their own) gets an Exit fullscreen button at the top. Banner messages use the normal background.
  Files: `public/js/modules/app-bazaar-top-bar.js`, `public/js/modules/app-bazaar-fullscreen-exit.js`, `public/js/modules/app-bazaar-banners.js`, `public/js/modules/app-bazaar-unread-marks.js`, `public/js/modules/app-admin.js`, `public/js/modules/app-channels.js`, `public/js/modules/app-channel-unread.js`, `public/js/modules/app-voice.js`, `public/js/app.js`, `public/app.html`, `public/css/voice.css`, `public/css/style-admin-panels.css`, `public/css/style-mobile.css`, `public/css/style.css`, `public/locales/en.json`.
  Test: `test/bazaarTopBarAndVoiceButtons.test.js` (and two older tests now accept any later `?v=`).

**2026-12-22, based on Haven v4.32.1** (4.30.0 to 4.32.1 merged in; everything above carries over.)
Where both sides had changed the same thing: the noise reduction choices sit in upstream's new
"Voice & video" page as well as the sidebar panel, with the fork's Strong (AI) and the "Record 5 s
and compare" row in both; muted channels are read from upstream's per-channel notification levels;
a forum link opens its post, and a reply jump still opens the thread it is in; upstream's new
growing lists are bound as one JSON array like the fork's others (`src/bazaarSqlList.js`); a copied
Discord picture whose bytes don't match its name is kept under its real type. Tests no longer pin
upstream's `?v=` numbers.

- **Dragging a category takes its channels along (release 70).** Dropping a category under another one moved only its heading; its channels stayed behind until the list was drawn again. Now the whole category moves at once, in the Channels and Voice Channels lists and in Arrange mode. It can also be dropped on another category's channels, which puts it below that whole category, where the marker shows.
  Files: `public/js/modules/app-bazaar-category-drag.js`, `public/js/modules/app-channel-unread.js`, `public/js/modules/app-channel-personal-order.js`, `public/js/app.js`.
  Test: `test/bazaarCategoryDrag.test.js`.
- **Search for messages that mention someone (release 71).** `mentions:<person>` in the search box, or the new "mentions:" button under Filters, finds messages that @mention that person or reply to one of theirs, their own left out. It takes a Haven login, a display name or a Discord name (in quotes when it has a space), and a linked Discord account is the same person. @everyone, @here and roles are not counted. `mentions:me` is unchanged.
  Files: `src/bazaarMentionSearch.js`, `src/socketHandlers/messages.js`, `public/js/modules/app-search.js`, `public/js/app.js`, `public/app.html`.
  Test: `test/bazaarMentionSearch.test.js`.
- **Discord imports wait in their own folder (release 72).** An import between its preview and its confirmation, and the raw uploaded export, are kept in `import-tmp/` in the data folder instead of the system's temp folder. Haven used to list the whole shared temp folder every 15 minutes to find abandoned ones, with everything else waiting; on a machine where another program had left 600,000 files there, that froze Haven for most of a second each time. The hourly limit is unchanged, and the sweep no longer blocks.
  Files: `src/bazaarImportTemp.js`, `src/routes/import.js`, `server.js`.
  Tests: `test/bazaarImportTemp.test.js`, `test/bazaarImportTempUpload.integration.test.js`.
- **Channels full of messages open and scroll faster (release 73).** A message's buttons are drawn when someone reaches for it, not for every message at once: they were 80 of the 94 elements each message needed. Three style rules that hung `:has()` on the whole page made every message added or removed slow; the same facts are now classes on `<body>`. The first channel after a page load is drawn once instead of twice (members are asked for before messages). Older messages are asked for before you reach the end, 50 at a time. The formatters behind dates are kept, picture borders are measured together, and PNG and WebP pictures that do not move are no longer drawn again to stop them moving. At a phone's speed a channel opens in about a third of the time.
  Files: `public/js/modules/app-bazaar-page-state.js`, `public/js/modules/app-messages.js`, `public/js/modules/app-utilities.js`, `public/js/modules/app-appearance.js`, `public/js/modules/app-avatar-editor.js`, `public/js/modules/app-media.js`, `public/js/modules/app-channels.js`, `public/js/modules/app-socket.js`, `public/js/modules/app-socket-channels.js`, `public/js/modules/app-bazaar-create-channel.js`, `public/js/modules/app-bazaar-voice-channels.js`, `public/css/style-emoji-reactions-threads.css`, `public/js/app.js`.
  Tests: `test/bazaarFastMessages.test.js`, `test/bazaarPageState.test.js`.
- **Searching no longer holds up everyone else (release 73).** A message search reads the database in a thread of its own, and so does the media gallery. On a server with a million messages, searches such as `has:image` or `mentions:me` took two to three seconds, and nobody's messages went through meanwhile. The results are the same. If the thread cannot run, searches work as before.
  Files: `src/bazaarReadThread.js`, `src/socketHandlers/messages.js`.
  Test: `test/bazaarReadThread.test.js`.
- **The crash log says what a freeze was (release 73).** "Event loop lag" lines give the exact length, and name the event and the database query that took longest, never their values. Shorter freezes that the two-second check used to miss are seen too.
  Files: `src/bazaarFreezeLog.js`, `src/socketHandlers/index.js`, `server.js`.
  Test: `test/bazaarReadThread.test.js`.
- **Fast scrolling no longer gets stuck at the top (release 74).** The next page of a channel was only asked for by a scroll event, and events were ignored while a page was loading or going in. A reader who hit the top in that moment had to scroll down and up again. The list now looks again by itself once a page is in.
  Files: `public/js/modules/app-bazaar-history-pages.js`, `public/js/modules/app-socket-channels.js`.
  Test: `test/bazaarScrollPages.test.js`.
- **Forum posts and threads load older replies ahead of the reader (release 74).** They were asked for only at the very top, drawn 150 at a time with the panel measured for each one, and the server sorted the whole thread for every page. Now 80 come first and then 50 at a time, two and a half panels ahead, drawn in one go, with an index for the server. Each page also made the page recount every forum, which used up the request allowance, so that a later page was refused and "Loading" stayed; that recount now happens only when a topic is opened, and a page that does not come is asked for again.
  Files: `public/js/modules/app-bazaar-thread-pages.js`, `public/js/modules/app-threads.js`, `public/js/modules/app-socket-events.js`, `public/js/modules/app-forum-unread.js`, `src/socketHandlers/messages.js`, `src/bazaarMentionIndexes.js`, `src/database.js`.
  Tests: `test/bazaarScrollPages.test.js`, `test/bazaarThreadPages.test.js`, `test/bazaarMentionIndexes.test.js`.
- **Middle-click scrolling in the message lists is done by Haven (release 75).** Chromium's own (so Haven Desktop's too) stopped dead whenever an embedded player such as YouTube slid under the pointer, and went on only after the mouse was moved back. On Windows with a Chromium browser, a middle click in a channel, a thread or the DM pop-out now starts Haven's own scrolling, at the same speeds: click and move, or hold and drag. Any click, the wheel or Escape ends it. It keeps going through players, videos and pages that load late, and a picture that loads meanwhile no longer pulls the list back. Links and pictures still open in a new tab.
  Files: `public/js/modules/app-bazaar-middle-scroll.js` (new), `public/js/app.js`.
  Test: `test/bazaarMiddleScroll.test.js`.
- **Moving pictures hold still while the window is not in use (release 76).** GIFs, animated avatars, avatar borders and emoji kept redrawing the window behind other programs, which was most of what an unused Haven Desktop cost. Those in view now show their first frame until the window is used again. Videos, voice and screen shares carry on. Browsers that have the CSS property `image-animation` will do this by themselves.
  Files: `public/js/modules/app-bazaar-background.js`.
  Test: `test/bazaarBackground.test.js`.
- **Link previews of channels already left are dropped (release 76).** Every link passed while moving through channels stayed in line for its preview, and after the server's limit was reached each one tried again on its own timer, up to 25 times. That kept the processor busy, sent the server requests it had to refuse, and kept the old messages in memory. Links whose message is gone now leave the line, and the rest share one timer.
  Files: `public/js/modules/app-link-previews.js`.
  Test: `test/bazaarPreviewQueue.test.js`.
- **An open Haven window that nobody touches rests too (release 77).** The small dots for unseen mentions, unread posts, updates and disk space pulsed for as long as they were shown, which redrew the window on every screen refresh: two of them took about half a processor core on a 144 Hz screen. They now pulse four times and stay lit; one more mention starts the badge again. After a minute without mouse, wheel, key or touch, moving pictures, shimmering names, scrolling song titles and theme effects made with CSS hold still until the first touch. Videos, calls and streams carry on.
  Files: `public/js/modules/app-bazaar-background.js`, `public/js/modules/app-mentions.js`.
  Test: `test/bazaarBackground.test.js`.
- **A way back into encrypted DMs after a password reset (release 78).** The key to someone's encrypted DMs is backed up under their password. After a forgotten password was reset, that backup stayed locked with the old one: encrypted messages showed as raw data (`{"v":2,"iv":...}`), "Unlock" took the new password and then failed, and what they sent went out unencrypted. Such messages now say that they are locked, and Haven asks for the current and the old password, which opens everything and saves the key under the current one. Whoever does not remember it can make a new key there; it works without a reload. A device that only lost its own copy of the key gets it back by itself. Changing the password in Settings now also updates the key saved on the device; a reload used to bring back the previous one.
  Files: `public/js/modules/app-bazaar-key-help.js` (new), `public/js/modules/app-platform.js`, `public/js/modules/app-settings.js`, `public/js/app.js`.
  Test: `test/bazaarKeyHelp.test.js`.
- **YouTube cards load their player on play (release 79).** Every YouTube link used to start a full player as soon as it was scrolled near, and each of those kept running: one that nobody had touched used 20 to 36% of a processor core and close to a gigabyte of memory in a window in the background. A card now shows the video's picture and title; one press plays it. Loop, Keep playing, the volume and Fullscreen work before and after. A player left paused, ended or never started for five minutes is put away again and goes on where it was.
  Files: `public/js/modules/app-bazaar-youtube.js` (new), `public/js/modules/app-link-previews.js`, `public/js/modules/app-media-playback.js`, `public/js/app.js`.
  Test: `test/bazaarYouTube.test.js`.
- **A password reset renews the encryption key by itself (release 80).** Whoever signs in with a password that their key backup does not know, as after a reset by an admin or with a recovery code, gets a new encryption key at once, without a window or a click. Making a new key used to close every older DM for both people for good. The server now keeps replaced keys, the private one locked as it was: the partner goes on reading, and the owner can open older messages at any later time with the old password (lock menu, "Read older messages"), or by signing in on a device that still has the old key. A device that has the present key only locks the backup again. A temporary password from an admin changes no key; that happens once the person has chosen a password. Password keys saved on a device and separate encryption passphrases never cause a new key. The reset windows, the sign-in pages and the guide said that messages are lost, or that Haven keeps the old password; they now say what happens. Translations of those texts were removed, so other languages show the English text there. The PostgreSQL preview has no handler for this, so making a new key fails there without changing anything.
  Files: `src/bazaarOldKeys.js` (new), `src/socketHandlers/bazaarOldKeys.js` (new), `src/database.js`, `src/auth.js`, `src/socketHandlers/index.js`, `src/socketHandlers/users.js`, `public/js/bazaar-old-keys.js` (new), `public/js/e2e.js`, `public/js/app.js`, `public/js/modules/app-bazaar-key-help.js`, `public/js/modules/app-groups.js`, `public/js/modules/app-platform.js`, `public/app.html`, `public/index.html`, `public/locales/*.json`, `GUIDE.md`.
  Test: `test/bazaarOldKeys.test.js`, `test/bazaarKeyHelp.test.js`, `test/groupKeyTrust.test.js`.
- **The button bar in threads and forum posts (release 81).** An open forum post covers the channel's message box, and its own reply box only had Emoji and GIF. It now has the channel's bar: Upload, Emoji, GIF, Insert timestamp, Formatting and Voice message, in the order chosen in the settings and on the side chosen with "Right side message buttons". In a narrow panel (side panel, pop-out, phone) the bar sits above the text box. A voice message recorded in a post is sent as a reply there, also when the post was closed meanwhile, and its Cancel and Send stay in sight when another post is opened. Polls and self-destructing messages stay with channels: the server has neither for replies.
  Files: `public/js/modules/app-bazaar-thread-bar.js` (new), `public/js/modules/app-composer.js`, `public/js/modules/app-threads.js`, `public/js/modules/app-settings.js`, `public/js/app.js`, `public/app.html`.
  Test: `test/bazaarThreadBar.test.js`.

**2026-12-25, based on Haven v4.33.0** (release 82; 4.33.0 merged in; everything above carries over.)
Where both sides had changed the same thing: "Manage channels" replaces Organize, Move to and Promote in
the channel menu as upstream has it, and the fork's banner entry stays; dragging a whole category keeps
the fork's way, and dragging a sub-channel under another tag heading works in the Voice Channels list on
the right too; that list keeps no room for fold arrows when nothing in it folds, and its sub-channel
names are the smaller size upstream gives them; server channels keep the fork's unread dots and mention
counts instead of upstream's new badge colors, which DMs do get; link previews keep the fork's queue
that drops links nobody waits for, with upstream's week-long copy for links posted in channels, but a
blank preview, or the plain page of a site whose own handler failed, is still kept only briefly; a link
written as `<https://...>` gets the same shortened text as any other; the RGB theme rests by upstream's
rule, which the fork's quiet mode also sets.
  Files: as merged; new `src/bazaarPreviewKeep.js`; by hand `src/routes/link-preview.js`, `public/js/modules/app-bazaar-voice-channels.js`, `public/js/modules/app-bazaar-youtube.js`, `public/js/modules/app-channel-context.js`, `public/js/modules/app-channel-unread.js`, `public/js/modules/app-link-previews.js`, `public/js/modules/app-message-content.js`, `public/js/modules/app-perm-matrix.js`, `public/js/modules/app-platform.js`, `src/socketHandlers/channelStructure.js`, `src/socketHandlers/index.js`.
  Test: `test/bazaarPreviewKeep.test.js`, and the fork's tests, brought up to date where upstream moved code.

- **A selection bar for everyone in forums (release 83).** Selecting topics (Select, then click or Shift+click) was for staff, whose bar moves and deletes. Everyone can select now, and what everyone may do sits in a bar of its own: the count, Select all, Mute and Cancel. Staff see their bar right below it; for others it takes that bar's place. While any selected topic is not muted the button mutes them all; once every selected topic is muted it says Unmute. The selection goes to the server as one request (up to 200 topics), because one per topic would run into the limit of 60 requests in 10 seconds. The PostgreSQL preview has no handler for it.
  Files: `public/js/modules/app-bazaar-select-bar.js` (new), `src/socketHandlers/forumUnread.js`, `public/js/modules/app-forum.js`, `public/js/modules/app-unthread.js`, `public/js/modules/app-move-to-thread.js`, `public/js/modules/app-forum-unread.js`, `public/js/app.js`, `public/app.html`, `public/locales/en.json`.
  Test: `test/bazaarSelectBar.test.js`, `test/forumMassSelect.test.js`.
- **Mark everything as read on the server's icon (release 83).** The entry the channel and DM menus have is in the menu of the server you are on too.
  Files: `public/js/modules/app-server-mute.js`.
  Test: `test/bazaarSelectBar.test.js`.
- **The time beside a follow-up message keeps clear of the text (release 83).** On a 12-hour clock it ran into the message in the tighter layouts. It now ends just before the text.
  Files: `public/css/style-messages.css`.
- **The voice relay's port is only open during calls (release 83).** mediasoup before 3.40.0 never closes a TCP connection that goes quiet, so a stray connection that sent one packet stayed open until Haven restarted, and looked like a call to the release script. A worker's port now opens with its first call and shuts with its last, which also drops anything a call left behind.
  Files: `src/voiceRelay/mediasoup.js`.
  Test: `test/bazaarRelayPort.test.js`.
- **Voice Kick works from outside the call (release 84).** The button did nothing unless the moderator had joined the same call. Anyone who may kick can now do it from the channel list too, if they are a member of the channel; a DM call is still only for the people in it. The kicked person is told who did it, instead of that they joined from another device.
  Files: `src/socketHandlers/voice.js`, `public/js/voice.js`, `public/js/modules/app-users.js`, `app-channel-unread.js`, `app-voice-controls.js`.
  Test: `test/bazaarVoiceKick.integration.test.js`.
- **Profile pictures over the size limit are made smaller (release 84).** A still picture is scaled down smoothly until it fits, instead of being refused. An animated one is still refused, with a message that stays next to the Save button. Cropping also scales down more smoothly.
  Files: `public/js/modules/app-bazaar-fit-picture.js`, `app-avatar-editor.js`, `app-people.js`.
  Test: `test/bazaarFitPicture.test.js`.
- **The whole server banner in the top bar, in DM windows too (release 85).** The picture is fitted to the right side of the top bar instead of cropped to a strip of it, so wide pictures work best. The pop-out DM window has it in its own top bar in the same way, and no longer behind its messages. The banner offset settings are hidden, as they no longer apply.
  Files: `public/js/modules/app-bazaar-top-bar.js`, `app-admin.js`, `public/css/style-admin-panels.css`, `style-sidebar.css`, `public/app.html`.
  Test: `test/bazaarTopBarAndVoiceButtons.test.js`.
- **Replacing a profile picture no longer stops the server (release 86).** Before the old picture leaves uploads, Haven looks whether any message still shows it. That read every message, about three seconds on a million of them, with everyone waiting. Small indexes of only the messages that link an upload bring it to about a tenth of a second, and make deleting a message with a file faster too. The crash log now also times queries read row by row and slow file work, and the search for old Discord links runs in the read thread.
  Files: `src/bazaarUploadRefs.js`, `src/database.js`, `src/socketHandlers/helpers.js`, `src/bazaarFreezeLog.js`, `src/ferry.js`, `server.js`.
  Tests: `test/bazaarUploadRefs.test.js`, `test/bazaarReadThread.test.js`.
- **The buttons in the selection bars match (release 87).** Mute, Unmute and Move to... had larger text than the buttons beside them, because Haven's accent style for small buttons is meant for icons. Select all and Cancel now have a thin edge, since in dark themes they were hard to tell from the bar.
  File: `public/js/modules/app-bazaar-select-bar.js`. Test: `test/bazaarSelectBar.test.js`.
- **Follow and unfollow forum posts, many at once (release 87).** Haven has you follow a post once you started it or replied in it. The selection bar in forums, and a post's right-click menu, now have Follow and Unfollow: a followed post tells you about its new replies without you having written in it, an unfollowed one stops until you reply there again. Mentions and replies to you still arrive, and muting a post wins over following it. The 💬 of a post you mute or unfollow now goes at once. A post you only opened no longer gets a 💬 after a reload. SQLite only.
  Files: `src/bazaarTopicFollows.js` (table `bazaar_topic_follows`), `src/threadNotify.js`, `src/bazaarUnreadMarks.js`, `src/moveToThread.js`, `src/socketHandlers/forumUnread.js`, `src/socketHandlers/messages.js`, `public/js/modules/app-bazaar-select-bar.js`, `public/js/modules/app-forum.js`, `public/js/modules/app-bazaar-unread-marks.js`.
  Tests: `test/bazaarTopicFollows.test.js`, `test/bazaarSelectBar.test.js`.
- **Self-destructing messages no longer stay 30 seconds too long now and then (release 87).** Node can fire a timer a millisecond early. The sweep then found nothing due, and took the message that came due right after for one that could not be deleted, which is tried again only after 30 seconds.
  File: `src/selfDestruct.js`. Test: `test/selfDestruct.test.js`.
- **A numbered list can start at 0 (release 88).** A list typed as `0.`, `1.`, `2.` was shown as 1, 2, 3, because 0 was read as "no number".
  File: `public/js/modules/app-message-content.js`. Test: `test/bazaarListStart.test.js`.
- **Shift+click on a forum post starts selecting (release 88).** It opens the selection bar with that post picked; another Shift+click picks everything in between.
  File: `public/js/modules/app-bazaar-select-bar.js`. Test: `test/bazaarSelectBar.test.js`.
- **Replies in forum posts you do not follow no longer light the forum's dot (release 88).** The dot in the sidebar also used Haven's count of every post you have not caught up on. It now stands for new posts and for replies in posts you follow. The forum's own list still marks every post with something you have not read.
  File: `public/js/modules/app-bazaar-unread-marks.js`. Test: `test/bazaarUnreadMarksClient.test.js`.
- **Streams, cameras and music stay in view while a forum post is open (release 89).** They sit at the top of the chat area, and an open post covered them, so opening a stream seemed to do nothing. The post now starts below them, or below the channel's header while they are minimised, because the buttons that bring them back are there. Popped-out players float over the post. The LIVE badge and Watch Stream also bring back a minimised stream window.
  Files: `public/js/modules/app-bazaar-topic-media.js`, `app-forum.js`, `app-users.js`, `public/css/style-emoji-reactions-threads.css`. Test: `test/bazaarTopicMedia.test.js`.
- **A place to enter the KLIPY key (release 89).** Links to klipy.com GIFs need the server's KLIPY key, but the settings page only had a box for GIPHY's. Settings, GIF Search now has one for KLIPY too, and says whether a key is saved.
  Files: `public/app.html`, `public/js/modules/app-bazaar-link-embeds.js`, `public/locales/en.json`. Test: `test/bazaarLinkEmbeds.test.js`.
