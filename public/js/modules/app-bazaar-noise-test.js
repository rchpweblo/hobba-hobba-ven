// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: noise reduction comparison (Voice Settings).
//
// Records the mic for 5 seconds through Off, Light and Strong at the same
// moment, the way each one really runs in a call, and offers the three
// recordings side by side. Nothing is uploaded or kept, and it works while
// muted. The call's own mic is left alone.
// ═══════════════════════════════════════════════════════════

const SECONDS = 5;
const MODES = ['off', 'suppress', 'strong'];

const CSS = `
.bz-noise-test { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0 2px; }
.bz-noise-test .btn-sm { font-size: 11px; padding: 3px 8px; }
.bz-noise-test .playing { outline: 2px solid var(--accent); }
.bz-noise-test-status { flex-basis: 100%; font-size: 11px; color: var(--text-muted); }
.bz-noise-test-status:empty { display: none; }
`;

const stop = (stream) => stream?.getTracks().forEach((track) => track.stop());
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openMic(browserNoise) {
  // Exact, or Chromium hands out the setting the call already opened it with
  // (and echo cancellation too, see _micConstraints in voice.js).
  return openMicWith({ exact: browserNoise }, { exact: true }).catch(() => openMicWith(browserNoise, true));
}

async function openMicWith(noiseSuppression, echoCancellation) {
  const audio = { echoCancellation, noiseSuppression, autoGainControl: true };
  const saved = localStorage.getItem('haven_input_device') || '';
  if (saved) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: saved } } }); }
    catch { /* the saved mic is unplugged: the default one stands in, as in a call */ }
  }
  return navigator.mediaDevices.getUserMedia({ audio });
}

async function lightNode(ctx) {
  await ctx.audioWorklet.addModule('/js/rnnoise-processor.js');
  const res = await fetch('/js/rnnoise.wasm');
  if (!res.ok) throw new Error(`rnnoise.wasm HTTP ${res.status}`);
  const bytes = await res.arrayBuffer();
  const node = new AudioWorkletNode(ctx, 'rnnoise-processor', { outputChannelCount: [1], channelCount: 1 });
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('RNNoise did not start')), 10000);
    node.port.onmessage = (e) => {
      if (e.data?.type === 'ready') resolve();
      else if (e.data?.type === 'error') reject(new Error(e.data.message));
    };
    node.port.postMessage({ type: 'wasm-bytes', bytes }, [bytes]);
  });
  return node;
}

// → { off, suppress, strong }: a Blob each, or null for one that could not run
export async function recordNoiseComparison({ onStage } = {}) {
  let ctx, plain, raw;
  try {
    onStage?.('loading');
    // Strong gets the mic without the browser's noise suppression, the other
    // two with it, exactly as in a call.
    plain = await openMic(true);
    raw = await openMic(false).catch(() => null);
    ctx = new AudioContext({ sampleRate: 48000 });
    await ctx.resume();
    const attempt = (promise) => promise.catch((err) => { console.warn('[Voice] noise comparison:', err); return null; });
    const [light, strong] = await Promise.all([
      attempt(lightNode(ctx)),
      attempt((async () => window.BazaarStrongNoise.createNode(ctx))()),
    ]);
    const plainSource = ctx.createMediaStreamSource(plain);
    const rawSource = raw ? ctx.createMediaStreamSource(raw) : plainSource;
    const outputs = { off: plainSource };
    if (light) outputs.suppress = plainSource.connect(light);
    if (strong) outputs.strong = rawSource.connect(strong);
    const recorders = Object.entries(outputs).map(([mode, node]) => {
      const dest = ctx.createMediaStreamDestination();
      node.connect(dest);
      const chunks = [];
      const recorder = new MediaRecorder(dest.stream, { audioBitsPerSecond: 128000 });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const done = new Promise((resolve, reject) => {
        recorder.onstop = () => resolve([mode, new Blob(chunks, { type: recorder.mimeType })]);
        recorder.onerror = (e) => reject(e.error || new Error('recording failed'));
      });
      return { recorder, done };
    });
    await wait(window.BazaarStrongNoise?.WARM_UP_MS || 0);
    recorders.forEach(({ recorder }) => recorder.start());
    for (let left = SECONDS; left > 0; left--) { onStage?.('recording', left); await wait(1000); }
    recorders.forEach(({ recorder }) => recorder.stop());
    return { suppress: null, strong: null, ...Object.fromEntries(await Promise.all(recorders.map((r) => r.done))) };
  } finally {
    stop(plain);
    stop(raw);
    ctx?.close().catch(() => { /* already closed */ });
  }
}

export default {

_bazaarSetupNoiseTest() {
  const row = document.getElementById('bz-noise-test');
  const start = document.getElementById('bz-noise-test-start');
  const status = document.getElementById('bz-noise-test-status');
  if (!row || !start || !status) return;
  if (!document.getElementById('bz-noise-test-style')) {
    const style = document.createElement('style');
    style.id = 'bz-noise-test-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const player = new Audio();
  let urls = [];
  const label = {
    off: () => t('voice_settings.off'),
    suppress: () => t('voice_settings.suppression_light'),
    strong: () => t('voice_settings.suppression_strong'),
  };
  const unmark = () => row.querySelectorAll('.playing').forEach((b) => b.classList.remove('playing'));
  player.addEventListener('ended', unmark);

  const play = async (button, url) => {
    const again = button.classList.contains('playing');
    player.pause();
    unmark();
    if (again) return; // a second click stops it
    const output = localStorage.getItem('haven_output_device') || '';
    if (player.setSinkId) await player.setSinkId(output).catch(() => { /* that device is gone: the default plays it */ });
    player.src = url;
    button.classList.add('playing');
    player.play().catch((err) => { unmark(); console.warn('[Voice] could not play the recording', err); });
  };

  start.addEventListener('click', async () => {
    if (start.disabled) return;
    start.disabled = true;
    player.pause();
    unmark();
    row.querySelectorAll('[data-noise-play]').forEach((b) => b.remove());
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    try {
      const clips = await recordNoiseComparison({
        onStage: (stage, seconds) => {
          status.textContent = stage === 'loading'
            ? t('bazaar_noise_test.loading')
            : t('bazaar_noise_test.recording', { seconds });
        },
      });
      for (const mode of MODES) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-sm';
        button.dataset.noisePlay = mode;
        button.textContent = `▶ ${label[mode]()}`;
        if (clips[mode]) {
          const url = URL.createObjectURL(clips[mode]);
          urls.push(url);
          button.addEventListener('click', () => play(button, url));
        } else {
          button.disabled = true;
          button.title = t('bazaar_noise_test.unavailable');
        }
        row.insertBefore(button, status);
      }
      status.textContent = t('bazaar_noise_test.done');
    } catch (err) {
      console.warn('[Voice] noise comparison failed', err);
      status.textContent = t('bazaar_noise_test.failed');
    } finally {
      start.disabled = false;
    }
  });

  // Strong could not run in a call: say what is used instead.
  if (this.voice) {
    this.voice.onStrongNoiseProblem = (kind) => {
      if (kind === 'slow') {
        const select = document.getElementById('voice-noise-mode');
        if (select) select.value = 'suppress';
      }
      this._showToast(t(kind === 'slow' ? 'bazaar_noise_test.too_slow' : 'bazaar_noise_test.not_started'), 'info', null, 10000);
    };
  }
},

};
