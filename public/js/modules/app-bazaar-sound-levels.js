// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: your own soundboard volumes (Sound Manager > My Volumes).
//
// Soundboard sounds are no longer mixed into the microphone of the person who
// plays them. The server tells everyone in the call which sound was played
// (src/socketHandlers/bazaarSoundboard.js) and each person's Haven plays it at
// their own level: the admin's level for that sound, times your level for it
// here, times your Soundboard volume in Settings > Sounds. "Mute all" silences
// every soundboard sound in calls, your own included; the others still hear
// what you play. Saved to your account (preferences soundboard_levels and
// soundboard_mute_all), so it follows you to every device. Right-clicking
// someone in a call offers Mute sounds: none of their sounds, whatever the
// levels here (soundboard_muted_users), while their voice still comes through. In a call with
// someone on the Android app (its own voice client) or on a page from before
// this, a sound is mixed into the player's microphone the old way instead.
// ═══════════════════════════════════════════════════════════

const CSS = `
.bz-sound-levels-mute { display: flex; align-items: center; gap: 8px; padding: 6px 8px; margin-bottom: 8px;
  border: 1px solid var(--border); border-radius: 6px; font-size: 0.8125rem; cursor: pointer; }
.bz-sound-levels-mute input { cursor: pointer; }
#bz-sound-levels-list.bz-all-muted .custom-sound-item { opacity: 0.45; }
`;

export default {

_bazaarSetupSoundLevels() {
  if (!document.getElementById('bz-sound-levels-css')) {
    const style = document.createElement('style');
    style.id = 'bz-sound-levels-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  this.socket.on('bazaar-soundboard-play', (data) => this._bazaarHearSound(data));
  // Tell the server this Haven plays sounds by name, on every (re)connect.
  const hello = () => this.socket.emit('bazaar-soundboard-hello');
  this.socket.on('connect', hello);
  if (this.socket.connected) hello();
  // After every other 'preferences' listener, which stores them in _userPrefs.
  this.socket.on('preferences', () => queueMicrotask(() => this._bazaarRenderSoundLevels()));
  document.querySelector('.sound-tab[data-tab="levels"]')?.addEventListener('click', () => this._bazaarRenderSoundLevels());
  const mute = document.getElementById('bz-sound-mute-all');
  mute?.addEventListener('change', () => this._bazaarSetSoundsMuted(mute.checked));
},

// Your saved level for one sound, 0 to 1 (1 when never changed).
_bazaarMySoundLevel(name) {
  const levels = this._bazaarSoundLevels();
  return Number.isInteger(levels[name]) ? Math.max(0, Math.min(100, levels[name])) / 100 : 1;
},

_bazaarSoundLevels() {
  try {
    const parsed = JSON.parse(this._userPrefs?.soundboard_levels || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
},

// People whose soundboard sounds you don't hear (right-click them in a call >
// Mute sounds). Their voice still comes through.
_bazaarSoundMutedUsers() {
  try {
    const ids = JSON.parse(this._userPrefs?.soundboard_muted_users || '[]');
    return Array.isArray(ids) ? ids.map(Number) : [];
  } catch { return []; }
},

_bazaarIsSoundMutedUser(userId) {
  return this._bazaarSoundMutedUsers().includes(Number(userId));
},

// Turns Mute sounds on or off for one person; returns the new state.
_bazaarToggleSoundMutedUser(userId) {
  const id = Number(userId);
  const ids = this._bazaarSoundMutedUsers();
  const muted = !ids.includes(id);
  const next = muted ? [...ids, id] : ids.filter(x => x !== id);
  const value = JSON.stringify(next);
  this._userPrefs = { ...(this._userPrefs || {}), soundboard_muted_users: value };
  this.socket.emit('set-preference', { key: 'soundboard_muted_users', value });
  return muted;
},

_bazaarSoundsMuted() {
  return this._userPrefs?.soundboard_mute_all === '1';
},

_bazaarSetSoundsMuted(muted) {
  const value = muted ? '1' : '0';
  this._userPrefs = { ...(this._userPrefs || {}), soundboard_mute_all: value };
  this.socket.emit('set-preference', { key: 'soundboard_mute_all', value });
  document.getElementById('bz-sound-levels-list')?.classList.toggle('bz-all-muted', muted);
},

_bazaarSaveMySoundLevel(name, percent) {
  const levels = this._bazaarSoundLevels();
  if (percent >= 100) delete levels[name];
  else levels[name] = Math.max(0, Math.round(percent));
  const value = JSON.stringify(levels);
  this._userPrefs = { ...(this._userPrefs || {}), soundboard_levels: value };
  this.socket.emit('set-preference', { key: 'soundboard_levels', value });
},

// Someone else in your call played a sound.
_bazaarHearSound(data) {
  if (!data || typeof data.url !== 'string' || typeof data.code !== 'string') return;
  const voice = this.voice;
  if (!voice || !voice.inVoice || voice.currentChannel !== data.code) return;
  if (voice.isDeafened || this._bazaarSoundsMuted()) return;
  if (data.userId != null && this._bazaarIsSoundMutedUser(data.userId)) return;
  // Someone you turned all the way down in the call isn't heard here either.
  if (data.userId != null && typeof voice._getSavedVolume === 'function' && voice._getSavedVolume(data.userId) === 0) return;
  const level = this._soundboardLevel(data.url);
  if (level > 0) voice.playSoundboardClip(data.url, level);
},

_bazaarRenderSoundLevels() {
  const list = document.getElementById('bz-sound-levels-list');
  if (!list) return;
  const mute = document.getElementById('bz-sound-mute-all');
  const muted = this._bazaarSoundsMuted();
  if (mute) mute.checked = muted;
  list.classList.toggle('bz-all-muted', muted);
  const sounds = this.customSounds || [];
  if (!sounds.length) {
    list.innerHTML = `<p class="muted-text">${t('modals.sound_manager.no_sounds')}</p>`;
    return;
  }
  const levels = this._bazaarSoundLevels();
  const row = (s) => {
    const pct = Number.isInteger(levels[s.name]) ? levels[s.name] : 100;
    return `
      <div class="custom-sound-item" data-name="${this._escapeHtml(s.name)}">
        <span class="custom-sound-name">${this._escapeHtml(s.name)}</span>
        <label class="sound-volume" title="${t('bazaar_sound_levels.volume_hint')}">🔉<input type="range" class="bz-sound-level-input" min="0" max="100" step="5" value="${pct}" data-name="${this._escapeHtml(s.name)}" aria-label="${t('modals.sound_manager.volume_label', { name: s.name })}"><output>${pct}%</output></label>
        <button class="btn-xs bz-sound-level-preview" data-url="${this._escapeHtml(s.url)}" title="${t('modals.sound_manager.preview_btn')}">&#x25B6;</button>
      </div>`;
  };
  const section = (label, items, open) => items.length === 0 ? '' : `
    <details class="sound-section"${open ? ' open' : ''}>
      <summary class="sound-section-label">${label}</summary>
      ${items.map(row).join('')}
    </details>`;
  list.innerHTML = section(t('modals.sound_manager.group_custom'), sounds.filter(s => !s.builtin), true)
    + section(t('modals.sound_manager.group_builtin'), sounds.filter(s => s.builtin), false);

  list.querySelectorAll('.bz-sound-level-input').forEach(input => {
    const out = input.nextElementSibling;
    input.addEventListener('input', () => { if (out) out.textContent = `${input.value}%`; });
    input.addEventListener('change', () => this._bazaarSaveMySoundLevel(input.dataset.name, parseInt(input.value, 10)));
  });
  // Only you hear a preview, at your level, even in a call.
  list.querySelectorAll('.bz-sound-level-preview').forEach(btn => {
    btn.addEventListener('click', () => this._playSoundFile(btn.dataset.url, { local: true }));
  });
},

};
