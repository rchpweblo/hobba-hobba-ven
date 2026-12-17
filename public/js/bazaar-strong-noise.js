// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: "Strong (AI)" noise reduction (DeepFilterNet3).
//
// Loads the model and makes the audio node that cleans the mic. voice.js
// decides when it runs; the 5 second comparison in Voice Settings uses it too.
// Nothing here is downloaded until someone picks Strong or runs the
// comparison (about 12 MB, kept by the browser afterwards), and everything
// comes from this server. Files and licences: js/vendor/dfn3/NOTICE.txt.
// ═══════════════════════════════════════════════════════════

(function (global) {
  'use strict';

  const BASE = '/js/vendor/dfn3/';
  const VERSION = '?v=0.2.0';
  const PROCESSOR = 'workadventure-deepfilternet';
  const READY_TIMEOUT_MS = 15000;

  // The model needs a moment of audio before it removes noise well: typing in
  // its first half second gets through. Callers feed it this long before use.
  const WARM_UP_MS = 700;

  const OPTIONS = {
    // Tuned on recorded typing and speech: the library's own defaults (25, 20,
    // 15) let typing between words open the gate about five times as often.
    speechAttenuationDb: 32,      // most it removes while someone is speaking
    pauseGate: {                  // closes the mic further between words
      extraAttenuationDb: 28,
      lookaheadFrames: 3,         // opens 30 ms early, so words keep their start
      hangoverFrames: 10,
      releaseDbPerFrame: 0.6,
      speechAboveFloorDb: 10,
      maxSpeechAttenuationDb: 10, // lower removes more typing, but cuts words spoken over it
      minSpeechFrames: 2,         // one stray key press does not open it
    },
    bypassUntilReady: true,
    maxLoad: 0.7,                 // share of real time before it counts as too slow
    loadReportAfterMs: 0,
  };

  let files = null;
  const modules = new WeakMap();  // AudioContext → addModule promise

  async function fetchBytes(name) {
    const res = await fetch(BASE + name + VERSION);
    if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
    return res.arrayBuffer();
  }

  async function wasmBytes() {
    const packed = await fetchBytes('df_bg.wasm.gz');
    const head = new Uint8Array(packed, 0, 2);
    // A proxy that adds Content-Encoding makes the browser unpack it already.
    if (head[0] !== 0x1f || head[1] !== 0x8b) return packed;
    return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }

  function loadFiles() {
    if (!files) {
      files = Promise.all([
        wasmBytes().then((bytes) => WebAssembly.compile(bytes)),
        fetchBytes('DeepFilterNet3_onnx.tar.gz'),
      ]).then(([module, model]) => ({ module, model }));
      files.catch(() => { files = null; }); // a failed download can be tried again
    }
    return files;
  }

  function addModule(ctx) {
    if (!modules.has(ctx)) modules.set(ctx, ctx.audioWorklet.addModule(`${BASE}deepfilternet-worklet-processor.js${VERSION}`));
    return modules.get(ctx);
  }

  function startNode(ctx, wasm, model) {
    return new Promise((resolve, reject) => {
      const node = new AudioWorkletNode(ctx, PROCESSOR, {
        channelCount: 1, channelCountMode: 'explicit',
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        processorOptions: { ...OPTIONS, wasmModule: wasm, modelBytes: model },
      });
      const timer = setTimeout(() => finish(new Error('no answer from the audio thread')), READY_TIMEOUT_MS);
      const onMessage = (e) => {
        if (e.data?.type === 'ready') finish();
        else if (e.data?.type === 'error') finish(new Error(e.data.message));
      };
      const onCrash = () => finish(new Error('the audio processor stopped'));
      function finish(err) {
        clearTimeout(timer);
        node.port.removeEventListener('message', onMessage);
        node.removeEventListener('processorerror', onCrash);
        if (!err) return resolve(node);
        try { node.disconnect(); } catch { /* never connected */ }
        reject(err);
      }
      node.port.addEventListener('message', onMessage);
      node.port.start();
      node.addEventListener('processorerror', onCrash);
    });
  }

  /**
   * Makes a ready DeepFilterNet3 node. Make ONE per AudioContext and rewire
   * it as needed: its memory is only given back when the context closes.
   * onProblem('slow' | 'failed') fires at most once, after it was ready.
   */
  async function createNode(ctx, { onProblem } = {}) {
    if (ctx.sampleRate !== 48000) throw new Error(`needs 48 kHz audio, got ${ctx.sampleRate} Hz`);
    const [{ module, model }] = await Promise.all([loadFiles(), addModule(ctx)]);
    let node;
    try {
      node = await startNode(ctx, module, model);
    } catch (err) {
      // Some Chromium builds could not hand a compiled module to the audio
      // thread (#5458). The plain bytes always get there; it compiles them.
      console.warn('[Voice] Strong noise reduction: retrying with plain bytes:', err.message);
      node = await startNode(ctx, await wasmBytes(), model);
    }
    let told = false;
    const problem = (kind, detail) => {
      if (told) return;
      told = true;
      console.warn(`[Voice] Strong noise reduction: ${kind}`, detail ?? '');
      onProblem?.(kind);
    };
    node.port.addEventListener('message', (e) => {
      if (e.data?.type === 'overload') problem('slow', e.data.load);
      else if (e.data?.type === 'error') problem('failed', e.data.message);
    });
    node.addEventListener('processorerror', () => problem('failed', 'the audio processor stopped'));
    return node;
  }

  const api = { createNode, WARM_UP_MS, OPTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.BazaarStrongNoise = api;
})(typeof window !== 'undefined' ? window : globalThis);
