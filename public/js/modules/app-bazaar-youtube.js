// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: a YouTube card loads its player when you press play.
//
// Every YouTube link used to start a full YouTube player as soon as it was
// scrolled near. Each one is a web page of its own that keeps running: one
// player that nobody had touched used 20 to 36% of a processor core and close
// to a gigabyte of memory in a Haven window sitting in the background.
//
// Now the card shows the video's picture and title. Pressing play puts the
// player in its place and starts it. The card's own buttons work either way:
// Loop and Keep playing can be set beforehand, Fullscreen plays first.
//
// A player left paused, ended or never started for five minutes is put away
// again; playing goes on where it was. Only the player itself says that it is paused, so one
// that has not said anything is never touched.
// ═══════════════════════════════════════════════════════════

const YT = 'https://www.youtube.com';
// The player's own numbers: not started, ended, paused, ready to start.
const RESTING = [-1, 0, 2, 5];
const PUT_AWAY_AFTER_MS = 5 * 60 * 1000;
const PLAY = 'Play video';

const STYLE = `
.bz-yt { position: relative; width: 100%; height: 100%; }
.bz-yt-play { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; background: #000; cursor: pointer; }
.bz-yt-play img { display: block; width: 100%; height: 100%; object-fit: cover; }
.bz-yt-sign { position: absolute; top: 50%; left: 50%; width: 64px; height: 45px; transform: translate(-50%, -50%); border-radius: 12px; background: rgba(20, 20, 20, 0.8); }
.bz-yt-sign::after { content: ''; position: absolute; top: 50%; left: 53%; transform: translate(-50%, -50%); border-style: solid; border-width: 10px 0 10px 17px; border-color: transparent transparent transparent #fff; }
.bz-yt-play:hover .bz-yt-sign, .bz-yt-play:focus-visible .bz-yt-sign { background: #f00; }
.bz-yt-play:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.link-preview-yt a.bz-yt-title { position: absolute; top: 0; left: 0; right: 0; padding: 8px 12px 20px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 0.875rem; color: #fff; text-decoration: none; background: linear-gradient(rgba(0, 0, 0, 0.75), transparent); }
.link-preview-yt a.bz-yt-title:hover { color: #fff; text-decoration: underline; }
.link-preview-yt a.bz-yt-title:empty { display: none; }
`;

export default {

_bazaarSetupYouTube() {
  const style = document.createElement('style');
  style.id = 'bz-youtube-style';
  style.textContent = STYLE;
  document.head.appendChild(style);
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.bz-yt-play');
    if (!btn) return;
    e.preventDefault();
    this._bzYtPlay(btn.closest('.bz-yt'));
  });
  window.addEventListener('message', (e) => this._bzYtReport(e));
},

/** What a YouTube card shows until its video is played. */
_bzYtStandInHtml(videoId, start, url) {
  const esc = (s) => this._escapeHtml(String(s));
  // Lite mode loads no pictures by itself.
  const picture = this._liteOn() ? '' : `<img ${this._imgSrcAttr(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`)} alt="" loading="lazy" draggable="false">`;
  return `<div class="bz-yt" data-video="${esc(videoId)}" data-start="${Number(start) || 0}">`
    + `<button type="button" class="bz-yt-play" title="${PLAY}" aria-label="${PLAY}">${picture}<span class="bz-yt-sign" aria-hidden="true"></span></button>`
    + `<a class="bz-yt-title" data-no-embed="1" href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow"></a></div>`;
},

/** The video's title, once the server knows it. */
_bzYtTitle(card, url) {
  this._linkPreviewData(url, { shared: this._linkPostedInChannel(card), wanted: () => card.isConnected }).then((data) => {
    if (!data?.title) return;
    card.dataset.bzTitle = data.title;
    this._bzYtShowTitle(card);
  }).catch(() => { /* the link itself is in the message */ });
},

_bzYtShowTitle(card) {
  const title = card.dataset.bzTitle;
  const link = card.querySelector('.bz-yt-title');
  if (!title || !link) return;
  link.textContent = title;
  link.title = title;
  card.querySelector('.bz-yt-play')?.setAttribute('aria-label', `${PLAY}: ${title}`);
},

/** Puts the player in place of the picture and starts it. */
_bzYtPlay(standIn) {
  if (!standIn?.isConnected) return null;
  // Fullscreen can be pressed on a folded card: never play out of sight.
  const card = standIn.closest('.link-preview');
  if (card?.classList.contains('lp-collapsed')) card.querySelector('.lp-collapse')?.click();
  const { video, start } = standIn.dataset;
  const iframe = document.createElement('iframe');
  iframe.width = '100%';
  iframe.height = '270';
  iframe.setAttribute('frameborder', '0');
  // Haven sends no referrer by default, which YouTube answers with "Error 153".
  // This gives it the origin only (see app-link-previews.js).
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  iframe.allowFullscreen = true;
  if (standIn.dataset.loop) iframe.dataset.loop = standIn.dataset.loop;
  if (this._keepPlaying?.delete(standIn)) this._keepPlaying.add(iframe);
  (this._bzYtPlayers ||= new Map()).set(iframe, { video, at: Number(start) || 0, timer: null });
  // It reports its state only to a page that said it is listening, and only
  // hears that once it has started up.
  iframe.addEventListener('load', () => {
    for (const ms of [0, 1000, 4000]) setTimeout(() => { if (iframe.isConnected) this._ytListen(iframe); }, ms);
  });
  iframe.src = `${YT}/embed/${encodeURIComponent(video)}?rel=0&autoplay=1${this._embedVolume() === 0 ? '&mute=1' : ''}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${Number(start) ? `&start=${Number(start)}` : ''}`;
  standIn.replaceWith(iframe);
  iframe.focus();
  return iframe;
},

/** A player says what it is doing. */
_bzYtReport(e) {
  if (e.origin !== YT || typeof e.data !== 'string' || !this._bzYtPlayers?.size) return;
  let msg;
  try { msg = JSON.parse(e.data); } catch { return; /* not one of the player's messages */ }
  const info = msg.event === 'onStateChange' ? { playerState: msg.info } : msg.info;
  if (!info || typeof info !== 'object') return;
  for (const [iframe, player] of this._bzYtPlayers) {
    // Gone with its message or channel.
    if (!iframe.isConnected) { clearTimeout(player.timer); this._bzYtPlayers.delete(iframe); continue; }
    if (iframe.contentWindow !== e.source) continue;
    // It can be told the saved volume from its first word on.
    if (!player.heard) {
      player.heard = true;
      const v = this._embedVolume();
      if (v < 100) {
        this._ytCommand(iframe, 'setVolume', [v]);
        if (v === 0) this._ytCommand(iframe, 'mute');
      }
    }
    if (Number.isFinite(info.currentTime)) player.at = info.currentTime;
    if (info.videoData?.isLive) player.live = true;
    if (!Number.isFinite(info.playerState)) continue;
    const resting = RESTING.includes(info.playerState);
    player.ended = info.playerState === 0;
    if (!resting) { clearTimeout(player.timer); player.timer = null; }
    else player.timer ??= setTimeout(() => this._bzYtPutAway(iframe), PUT_AWAY_AFTER_MS);
  }
},

/** The picture again in place of a player that has been resting for a while. */
_bzYtPutAway(iframe) {
  const player = this._bzYtPlayers?.get(iframe);
  if (!player) return;
  player.timer = null;
  if (!iframe.isConnected) { this._bzYtPlayers.delete(iframe); return; }
  if (document.fullscreenElement === iframe) {
    player.timer = setTimeout(() => this._bzYtPutAway(iframe), PUT_AWAY_AFTER_MS);
    return;
  }
  const card = iframe.closest('.link-preview');
  const holder = document.createElement('div');
  holder.innerHTML = this._bzYtStandInHtml(player.video, player.ended || player.live ? 0 : Math.floor(player.at), card?.dataset.url || `${YT}/watch?v=${player.video}`);
  const standIn = holder.firstElementChild;
  if (iframe.dataset.loop) standIn.dataset.loop = iframe.dataset.loop;
  if (this._keepPlaying?.delete(iframe)) this._keepPlaying.add(standIn);
  this._bzYtPlayers.delete(iframe);
  iframe.replaceWith(standIn);
  if (card) this._bzYtShowTitle(card);
},

};
