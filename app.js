/**
 * Namamasko po! — Interactive Filipino Christmas Card
 * Clean Vanilla JS, zero dependencies, strictly CSP-safe.
 */

'use strict';

/* ==========================================================================
   USER CONFIGURATION (Edit greetings, timing, account number & volumes here)
   ========================================================================== */
const CONFIG = {
  // Speech bubble text for each character state
  greetings: {
    CAROLING: 'Namamasko po! 🎄✨',
    PAMASKO: 'Thank you, thank you, ang babait ninyo! 🎶💛',
    RECEIPT: 'Maraming salamat po! Eto ang official receipt mo! 🧾💛',
    PATAWAD: 'Aww... okay lang po, Merry Christmas pa rin po! 🥺🎄',
  },

  // 2-frame face-swapping intervals in milliseconds
  faceSwapMs: {
    CAROLING: 550, // sav-smile <-> sav-grin
    PAMASKO: 500,  // sav-grin  <-> sav-wow
    RECEIPT: 500,  // sav-grin  <-> sav-wow
    PATAWAD: 650,  // sav-sad   <-> sav-cry
  },

  // Optional: fill in your MariBank account number to reveal "Copy Account No."
  accountNumber: '',

  // Playful rotating captions shown under the QR card (rotates each visit or on tap)
  qrCaptions: [
    'Tumatanggap po ng MariBank, GCash, Maya, o kahit lumpia 🥟',
    '100% napupunta sa pang-Noche Buena 🎄',
    'Kahit pang-kape lang po, masaya na ako ☕💛',
    'God bless you po! Merry Christmas! ✨',
  ],

  // Drop-in MP3 paths (automatically take precedence over Web Audio synth when present)
  audio: {
    paths: {
      caroling: 'assets/audio/caroling.mp3',
      thankYou: 'assets/audio/thank-you.mp3',
      awww: 'assets/audio/awww.mp3',
      christmasSong: 'assets/audio/christmas-song.mp3',
    },
    volumes: {
      caroling: 0.72,
      thankYou: 0.8,
      awww: 0.85,
      christmasSong: 0.68,
      synthMaster: 0.24,
    },
  },

  // All 5 face expressions to preload on startup
  faces: [
    'assets/images/sav-smile.webp',
    'assets/images/sav-grin.webp',
    'assets/images/sav-wow.webp',
    'assets/images/sav-sad.webp',
    'assets/images/sav-cry.webp',
  ],
};

/* ==========================================================================
   STATE CONSTANTS
   ========================================================================== */
const STATES = Object.freeze({
  CAROLING: 'CAROLING',
  PAMASKO: 'PAMASKO',
  RECEIPT: 'RECEIPT',
  PATAWAD: 'PATAWAD',
});

/* ==========================================================================
   AUDIO MANAGER (Race-condition-safe HTML5 <audio> + Web Audio API fallback)
   ========================================================================== */
class AudioManager {
  constructor(audioConfig) {
    this.config = audioConfig;
    this.playToken = 0;
    this.isMuted = false;

    // HTML5 audio state
    this.activeAudio = null;
    this.activeEndedHandler = null;
    this.trackAvailability = new Map(); // key -> boolean (true if MP3 exists)

    // Web Audio fallback state
    this.audioCtx = null;
    this.masterGain = null;
    this.activeSynthNodes = new Set();
    this.activeSynthTimers = new Set();
  }

  /**
   * Ensures Web Audio context exists and is wired to masterGain.
   */
  _ensureAudioContext() {
    if (this.audioCtx) return this.audioCtx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    this.audioCtx = new AudioCtx();
    this.masterGain = this.audioCtx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : this.config.volumes.synthMaster;
    this.masterGain.connect(this.audioCtx.destination);
    return this.audioCtx;
  }

  /**
   * Checks whether a drop-in MP3 file exists on the server (cached per session).
   */
  async _isMp3Available(trackKey) {
    if (this.trackAvailability.has(trackKey)) {
      return this.trackAvailability.get(trackKey);
    }

    const url = this.config.paths[trackKey];
    if (!url) {
      this.trackAvailability.set(trackKey, false);
      return false;
    }

    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      // Guard against SPA fallback returning text/html for missing files
      const ok = response.ok && !contentType.includes('text/html');
      this.trackAvailability.set(trackKey, ok);
      return ok;
    } catch (_err) {
      this.trackAvailability.set(trackKey, false);
      return false;
    }
  }

  /**
   * Immediately stops all HTML5 audio, Web Audio synth oscillators, and pending chains.
   */
  stopAll() {
    this.playToken += 1;

    if (this.activeAudio) {
      if (this.activeEndedHandler) {
        this.activeAudio.removeEventListener('ended', this.activeEndedHandler);
        this.activeEndedHandler = null;
      }
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch (_err) {
        // Ignore media reset errors
      }
      this.activeAudio = null;
    }

    for (const timerId of this.activeSynthTimers) {
      clearTimeout(timerId);
    }
    this.activeSynthTimers.clear();

    for (const node of this.activeSynthNodes) {
      try {
        if (typeof node.stop === 'function') {
          node.stop();
        }
        node.disconnect();
      } catch (_err) {
        // Node may already be stopped
      }
    }
    this.activeSynthNodes.clear();

    return this.playToken;
  }

  /**
   * Toggles mute across both HTML5 <audio> and Web Audio fallback.
   */
  setMuted(muted) {
    this.isMuted = Boolean(muted);

    if (this.activeAudio) {
      this.activeAudio.muted = this.isMuted;
    }

    if (this.masterGain && this.audioCtx) {
      const target = this.isMuted ? 0 : this.config.volumes.synthMaster;
      this.masterGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.02);
    }
  }

  /**
   * Attempts to unlock Web Audio context on user gesture (never hangs if blocked).
   */
  async unlock() {
    const ctx = this._ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise((resolve) => setTimeout(resolve, 120)),
        ]);
      } catch (_err) {
        // Autoplay still blocked
      }
    }
  }

  /**
   * Plays a single track (MP3 if available, otherwise Web Audio synth).
   * Returns { started: boolean, blocked: boolean }.
   */
  async _playTrack(trackKey, { loop = false, onEnded = null, token }) {
    if (token !== this.playToken) {
      return { started: false, blocked: false };
    }

    const hasMp3 = await this._isMp3Available(trackKey);
    if (token !== this.playToken) {
      return { started: false, blocked: false };
    }

    if (hasMp3) {
      const mp3Result = await this._playHtmlAudio(trackKey, { loop, onEnded, token });
      if (mp3Result.started || mp3Result.blocked || token !== this.playToken) {
        return mp3Result;
      }
      // If MP3 failed to decode/load, fall back cleanly to synth
      this.trackAvailability.set(trackKey, false);
    }

    return this._playSynthTrack(trackKey, { loop, onEnded, token });
  }

  /**
   * Plays an HTML5 <audio> element with token-guarded ended handling.
   */
  async _playHtmlAudio(trackKey, { loop, onEnded, token }) {
    const url = this.config.paths[trackKey];
    const audio = new Audio(url);
    audio.loop = loop;
    audio.preload = 'auto';
    audio.volume = this.config.volumes[trackKey] ?? 0.75;
    audio.muted = this.isMuted;

    if (token !== this.playToken) {
      return { started: false, blocked: false };
    }

    this.activeAudio = audio;

    if (!loop && typeof onEnded === 'function') {
      const handler = () => {
        if (token !== this.playToken) return;
        onEnded();
      };
      this.activeEndedHandler = handler;
      audio.addEventListener('ended', handler, { once: true });
    }

    try {
      await audio.play();
      if (token !== this.playToken) {
        audio.pause();
        return { started: false, blocked: false };
      }
      return { started: true, blocked: false };
    } catch (err) {
      if (token !== this.playToken) {
        return { started: false, blocked: false };
      }
      // Autoplay restriction before user interaction
      if (err && err.name === 'NotAllowedError') {
        return { started: false, blocked: true };
      }
      // Missing/corrupt file — let caller fall back to Web Audio synth
      this.activeAudio = null;
      this.activeEndedHandler = null;
      return { started: false, blocked: false };
    }
  }

  /* ------------------------------------------------------------------------
     Public State Choreography Methods
     ------------------------------------------------------------------------ */

  async playCaroling() {
    const token = this.stopAll();
    return this._playTrack('caroling', { loop: true, token });
  }

  async playPamasko() {
    const token = this.stopAll();
    return this._playTrack('thankYou', { loop: true, token });
  }

  async playPatawad() {
    const token = this.stopAll();
    return this._playTrack('awww', {
      loop: false,
      token,
      onEnded: () => {
        if (token !== this.playToken) return;
        this._playTrack('christmasSong', { loop: true, token });
      },
    });
  }

  /* ------------------------------------------------------------------------
     Built-In Web Audio API Synth Fallbacks (pleasant festive melodies)
     ------------------------------------------------------------------------ */

  async _playSynthTrack(trackKey, { loop, onEnded, token }) {
    const ctx = this._ensureAudioContext();
    if (!ctx) {
      return { started: false, blocked: false };
    }

    if (ctx.state === 'suspended') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise((resolve) => setTimeout(resolve, 120)),
        ]);
      } catch (_err) {
        return { started: false, blocked: true };
      }
    }

    if (ctx.state !== 'running') {
      return { started: false, blocked: true };
    }

    if (token !== this.playToken) {
      return { started: false, blocked: false };
    }

    if (trackKey === 'awww') {
      this._playSynthAwww(ctx, token, onEnded);
      return { started: true, blocked: false };
    }

    const pattern = this._getMelodyPattern(trackKey);
    this._scheduleMelodyLoop(ctx, pattern, { loop, token, onEnded });
    return { started: true, blocked: false };
  }

  /**
   * Plays a soft descending cartoon "awww" sigh tone (~1.05s) and triggers onEnded.
   */
  _playSynthAwww(ctx, token, onEnded) {
    const now = ctx.currentTime;
    const duration = 1.05;

    const osc = ctx.createOscillator();
    const oscHarmonic = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = 'triangle';
    oscHarmonic.type = 'sine';

    // Gentle descending sigh glide (G4 -> D4 -> Bb3)
    osc.frequency.setValueAtTime(392, now);
    osc.frequency.exponentialRampToValueAtTime(293.66, now + 0.48);
    osc.frequency.exponentialRampToValueAtTime(220, now + duration);

    oscHarmonic.frequency.setValueAtTime(587.33, now);
    oscHarmonic.frequency.exponentialRampToValueAtTime(329.63, now + duration);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.45, now + 0.08);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.25;

    osc.connect(env);
    oscHarmonic.connect(harmonicGain);
    harmonicGain.connect(env);
    env.connect(this.masterGain);

    this.activeSynthNodes.add(osc);
    this.activeSynthNodes.add(oscHarmonic);

    osc.start(now);
    oscHarmonic.start(now);
    osc.stop(now + duration + 0.03);
    oscHarmonic.stop(now + duration + 0.03);

    const timerId = setTimeout(() => {
      this.activeSynthTimers.delete(timerId);
      this.activeSynthNodes.delete(osc);
      this.activeSynthNodes.delete(oscHarmonic);
      if (token !== this.playToken) return;
      if (typeof onEnded === 'function') {
        onEnded();
      }
    }, Math.round(duration * 1000) + 60);

    this.activeSynthTimers.add(timerId);
  }

  /**
   * Schedules a pleasant bell/music-box note sequence, optionally looping.
   */
  _scheduleMelodyLoop(ctx, pattern, { loop, token, onEnded }) {
    if (token !== this.playToken) return;

    const now = ctx.currentTime + 0.04;
    let offsetSec = 0;

    for (const [freq, dur, wave = 'triangle', vol = 0.34] of pattern.notes) {
      if (freq > 0) {
        this._playBellNote(ctx, freq, now + offsetSec, dur * 0.92, wave, vol);
      }
      offsetSec += dur;
    }

    const totalMs = Math.round((offsetSec + pattern.gap) * 1000);
    const timerId = setTimeout(() => {
      this.activeSynthTimers.delete(timerId);
      if (token !== this.playToken) return;

      if (loop) {
        this._scheduleMelodyLoop(ctx, pattern, { loop: true, token, onEnded });
      } else if (typeof onEnded === 'function') {
        onEnded();
      }
    }, totalMs);

    this.activeSynthTimers.add(timerId);
  }

  /**
   * Synthesizes a warm festive chime / music-box note.
   */
  _playBellNote(ctx, freq, startTime, duration, wave, volume) {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const env = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, startTime);

    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, startTime);
    overtoneGain.gain.value = 0.16;

    env.gain.setValueAtTime(0.0008, startTime);
    env.gain.linearRampToValueAtTime(volume, startTime + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + Math.max(duration, 0.14));

    osc.connect(env);
    overtone.connect(overtoneGain);
    overtoneGain.connect(env);
    env.connect(this.masterGain);

    this.activeSynthNodes.add(osc);
    this.activeSynthNodes.add(overtone);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + duration + 0.04);
    overtone.stop(startTime + duration + 0.04);

    osc.onended = () => {
      this.activeSynthNodes.delete(osc);
      this.activeSynthNodes.delete(overtone);
    };
  }

  /**
   * Festive Web Audio melody definitions for the 3 musical loops.
   */
  _getMelodyPattern(trackKey) {
    if (trackKey === 'caroling') {
      // Cheerful bright carol bells (Jingle Bells chorus feel)
      return {
        gap: 0.25,
        notes: [
          [659.25, 0.24], [659.25, 0.24], [659.25, 0.48],
          [659.25, 0.24], [659.25, 0.24], [659.25, 0.48],
          [659.25, 0.24], [783.99, 0.24], [523.25, 0.34], [587.33, 0.16], [659.25, 0.65],
          [698.46, 0.24], [698.46, 0.24], [698.46, 0.32], [698.46, 0.18],
          [698.46, 0.24], [659.25, 0.24], [659.25, 0.24], [659.25, 0.24],
          [659.25, 0.24], [587.33, 0.24], [587.33, 0.24], [659.25, 0.24], [587.33, 0.46], [783.99, 0.46],
        ],
      };
    }

    if (trackKey === 'thankYou') {
      // Upbeat celebratory "Thank you, thank you, ang babait ninyo!" chime
      return {
        gap: 0.22,
        notes: [
          [523.25, 0.2, 'sine', 0.38], [659.25, 0.2, 'sine', 0.38],
          [783.99, 0.22, 'sine', 0.4], [783.99, 0.22, 'sine', 0.4],
          [880.0, 0.2, 'sine', 0.42], [783.99, 0.2, 'sine', 0.4],
          [659.25, 0.2, 'sine', 0.38], [587.33, 0.2, 'sine', 0.38], [523.25, 0.42, 'sine', 0.4],
          [587.33, 0.2, 'sine', 0.38], [659.25, 0.2, 'sine', 0.38],
          [783.99, 0.24, 'sine', 0.42], [1046.5, 0.46, 'sine', 0.44],
          [880.0, 0.22, 'sine', 0.4], [783.99, 0.44, 'sine', 0.4],
        ],
      };
    }

    // christmasSong: Warm, gentle music-box Christmas lullaby (Silent Night feel)
    return {
      gap: 0.4,
      notes: [
        [392.0, 0.5, 'sine', 0.3], [440.0, 0.2, 'sine', 0.28], [392.0, 0.35, 'sine', 0.3], [329.63, 0.75, 'sine', 0.3],
        [392.0, 0.5, 'sine', 0.3], [440.0, 0.2, 'sine', 0.28], [392.0, 0.35, 'sine', 0.3], [329.63, 0.75, 'sine', 0.3],
        [587.33, 0.65, 'sine', 0.32], [587.33, 0.35, 'sine', 0.3], [493.88, 0.75, 'sine', 0.3],
        [523.25, 0.65, 'sine', 0.32], [523.25, 0.35, 'sine', 0.3], [392.0, 0.85, 'sine', 0.3],
      ],
    };
  }
}

/* ==========================================================================
   LIGHTWEIGHT CANVAS CONFETTI BURST (Gold, Crimson, Pine Green)
   ========================================================================== */
class ConfettiBurst {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.particles = [];
    this.rafId = null;
    this.colors = ['#D99B26', '#B92B27', '#1D5B3F', '#F4C95D', '#FFF4D6'];
  }

  fire() {
    if (!this.canvas || !this.ctx) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const originX = width * 0.5;
    const originY = Math.min(height * 0.34, 280);

    for (let i = 0; i < 64; i += 1) {
      const angle = (Math.random() * Math.PI * 1.4) - Math.PI * 1.2;
      const speed = 3.5 + Math.random() * 6.5;
      this.particles.push({
        x: originX + (Math.random() - 0.5) * 36,
        y: originY + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed + (Math.random() - 0.5) * 2.5,
        vy: Math.sin(angle) * speed - 2.2,
        size: 5 + Math.random() * 5,
        color: this.colors[i % this.colors.length],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.24,
        alpha: 1,
        shape: i % 3 === 0 ? 'circle' : 'rect',
      });
    }

    if (!this.rafId) {
      this._tick();
    }
  }

  _tick() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.ctx.clearRect(0, 0, width, height);

    const next = [];
    for (const p of this.particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.18; // gentle gravity
      p.vx *= 0.99;
      p.rotation += p.vRot;
      if (p.y > height * 0.65) {
        p.alpha -= 0.025;
      }

      if (p.alpha > 0.02 && p.y < height + 24) {
        next.push(p);
        this.ctx.save();
        this.ctx.globalAlpha = Math.max(0, p.alpha);
        this.ctx.translate(p.x, p.y);
        this.ctx.rotate(p.rotation);
        this.ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          this.ctx.beginPath();
          this.ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
          this.ctx.fill();
        } else {
          this.ctx.fillRect(-p.size * 0.5, -p.size * 0.32, p.size, p.size * 0.64);
        }
        this.ctx.restore();
      }
    }

    this.particles = next;
    if (this.particles.length > 0) {
      this.rafId = requestAnimationFrame(() => this._tick());
    } else {
      this.ctx.clearRect(0, 0, width, height);
      this.rafId = null;
    }
  }
}

/* ==========================================================================
   MAIN APPLICATION CONTROLLER
   ========================================================================== */
(function initNamamaskoApp() {
  const dom = {
    body: document.body,
    speechBubble: document.getElementById('speech-bubble'),
    muteBtn: document.getElementById('mute-btn'),
    unlockAudioBtn: document.getElementById('unlock-audio-btn'),
    faceImages: Array.from(document.querySelectorAll('.face-img')),
    panelCaroling: document.getElementById('panel-caroling'),
    panelPamasko: document.getElementById('panel-pamasko'),
    panelReceipt: document.getElementById('panel-receipt'),
    panelPatawad: document.getElementById('panel-patawad'),
    btnPamasko: document.getElementById('btn-pamasko'),
    btnPatawad: document.getElementById('btn-patawad'),
    btnChangeMind: document.getElementById('btn-change-mind'),
    btnBackFromPamasko: document.getElementById('btn-back-from-pamasko'),
    btnBackFromPatawad: document.getElementById('btn-back-from-patawad'),
    btnOpenReceipt: document.getElementById('btn-open-receipt'),
    btnSaveReceipt: document.getElementById('btn-save-receipt'),
    btnBackToQr: document.getElementById('btn-back-to-qr'),
    btnBackFromReceipt: document.getElementById('btn-back-from-receipt'),
    receiptNameInput: document.getElementById('receipt-name-input'),
    receiptOr: document.getElementById('receipt-or'),
    receiptDate: document.getElementById('receipt-date'),
    receiptFrom: document.getElementById('receipt-from'),
    qrImage: document.getElementById('qr-image'),
    qrFallback: document.getElementById('qr-fallback'),
    btnSaveQr: document.getElementById('btn-save-qr'),
    btnCopyAccount: document.getElementById('btn-copy-account'),
    qrCaption: document.getElementById('qr-caption'),
    copyFeedback: document.getElementById('copy-feedback'),
    confettiCanvas: document.getElementById('confetti-canvas'),
  };

  const audioManager = new AudioManager(CONFIG.audio);
  const confetti = new ConfettiBurst(dom.confettiCanvas);

  let currentState = STATES.CAROLING;
  let faceTimerId = null;
  let copyFeedbackTimerId = null;
  let qrCaptionIndex = 0;
  let firstTapArmed = false;
  let receiptData = {
    orNumber: '',
    dateLabel: '',
    senderName: 'Generous Sender',
  };

  function generateReceiptMeta() {
    const now = new Date();
    const rand = String(Math.floor(1000 + Math.random() * 9000));
    const year = now.getFullYear();
    const dateLabel = now.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timeLabel = now.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });

    receiptData.orNumber = `OR #PASKO-${year}-${rand}`;
    receiptData.dateLabel = `${dateLabel} • ${timeLabel}`;

    if (dom.receiptOr) dom.receiptOr.textContent = receiptData.orNumber;
    if (dom.receiptDate) dom.receiptDate.textContent = receiptData.dateLabel;
    updateReceiptSender();
  }

  function updateReceiptSender() {
    const raw = dom.receiptNameInput ? dom.receiptNameInput.value.trim() : '';
    receiptData.senderName = raw || 'Generous Sender';
    if (dom.receiptFrom) {
      dom.receiptFrom.textContent = raw ? `${raw} 💛` : 'Generous Sender 💛';
    }
  }

  /**
   * Renders a crisp high-DPI Official Pamasko Receipt PNG using pure Canvas API.
   */
  function downloadReceiptImage() {
    const canvas = document.createElement('canvas');
    const w = 720;
    const h = 980;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Warm Capiz Cream backdrop
    ctx.fillStyle = '#FDF8EE';
    ctx.fillRect(0, 0, w, h);

    // Subtle warm radial glow
    const glow = ctx.createRadialGradient(w / 2, 220, 40, w / 2, 340, 460);
    glow.addColorStop(0, 'rgba(255, 228, 168, 0.55)');
    glow.addColorStop(1, 'rgba(253, 248, 238, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Receipt paper body with serrated top & bottom edges
    const px = 70;
    const py = 64;
    const pw = w - px * 2;
    const ph = h - 128;
    const toothW = 20;
    const toothH = 12;

    ctx.save();
    ctx.shadowColor = 'rgba(43, 29, 22, 0.14)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = '#FFFEFA';
    ctx.beginPath();
    ctx.moveTo(px, py + toothH);
    for (let x = px; x < px + pw; x += toothW) {
      ctx.lineTo(x + toothW / 2, py);
      ctx.lineTo(x + toothW, py + toothH);
    }
    ctx.lineTo(px + pw, py + ph - toothH);
    for (let x = px + pw; x > px; x -= toothW) {
      ctx.lineTo(x - toothW / 2, py + ph);
      ctx.lineTo(x - toothW, py + ph - toothH);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const drawDashedLine = (y) => {
      ctx.save();
      ctx.strokeStyle = 'rgba(107, 83, 71, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(px + 34, y);
      ctx.lineTo(px + pw - 34, y);
      ctx.stroke();
      ctx.restore();
    };

    // Header
    ctx.textAlign = 'center';
    ctx.fillStyle = '#B92B27';
    ctx.font = '700 32px "Fredoka", "Segoe UI", sans-serif';
    ctx.fillText('★ SAV CAROLING CO. ★', w / 2, py + 76);

    ctx.fillStyle = '#6B5347';
    ctx.font = '700 18px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText('OFFICIAL PAMASKO RECEIPT', w / 2, py + 110);

    ctx.font = '500 16px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText(`${receiptData.orNumber}  •  ${receiptData.dateLabel}`, w / 2, py + 142);

    drawDashedLine(py + 174);

    // From / To rows
    const leftX = px + 36;
    const rightX = px + pw - 36;

    const drawRow = (label, value, y, bold = false, color = '#2B1D16') => {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6B5347';
      ctx.font = `${bold ? '700' : '600'} 20px ui-monospace, Menlo, Consolas, monospace`;
      ctx.fillText(label, leftX, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = color;
      ctx.font = `${bold ? '700' : '600'} 20px ui-monospace, Menlo, Consolas, monospace`;
      ctx.fillText(value, rightX, y);
    };

    drawRow('FROM:', receiptData.senderName, py + 220, true);
    drawRow('TO:', 'Sav (Certified Mabait)', py + 258, true);

    drawDashedLine(py + 292);

    // Line items
    drawRow('1x Pamasko / Aginaldo', 'PRICELESS', py + 342, false);
    drawRow('1x Unli Blessings & Karma', 'FREE', py + 382, false);

    drawDashedLine(py + 418);

    // Total / Status
    drawRow('STATUS', '100% APPRECIATED', py + 470, true, '#1D5B3F');

    // Rotated PAID stamp
    ctx.save();
    ctx.translate(w / 2, py + 558);
    ctx.rotate(-0.07);
    ctx.strokeStyle = '#B92B27';
    ctx.lineWidth = 4;
    ctx.strokeRect(-145, -30, 290, 60);
    ctx.fillStyle = '#B92B27';
    ctx.textAlign = 'center';
    ctx.font = '700 26px "Fredoka", "Segoe UI", sans-serif';
    ctx.fillText('PAID • THANK YOU!', 0, 9);
    ctx.restore();

    // Footer quote
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6B5347';
    ctx.font = '600 19px "Plus Jakarta Sans", "Segoe UI", sans-serif';
    ctx.fillText('"Thank you, thank you, ang babait ninyo!"', w / 2, py + 658);
    ctx.font = '500 17px "Plus Jakarta Sans", "Segoe UI", sans-serif';
    ctx.fillText('Valid for 1x big smile & prayers all year round.', w / 2, py + 690);

    // Decorative barcode
    const barStart = px + 100;
    const barEnd = px + pw - 100;
    const barY = py + 732;
    const widths = [3, 2, 5, 2, 3, 4, 2, 6, 2, 3, 2, 5, 3, 2, 4, 2];
    let bx = barStart;
    let idx = 0;
    ctx.fillStyle = 'rgba(43, 29, 22, 0.72)';
    while (bx < barEnd) {
      const bw = widths[idx % widths.length];
      if (idx % 2 === 0 && bx + bw <= barEnd) {
        ctx.fillRect(bx, barY, bw, 56);
      }
      bx += bw + 2;
      idx += 1;
    }

    // Trigger PNG download
    const link = document.createElement('a');
    link.download = 'pamasko-receipt.png';
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /**
   * If browser autoplay policy blocks sound on initial load, let the user
   * tap anywhere on the page (not just the pill) to start caroling immediately.
   */
  function armFirstTapUnlock() {
    if (firstTapArmed) return;
    firstTapArmed = true;

    const handleFirstGesture = async (event) => {
      // Let action buttons and links handle their own click transitions
      if (event.target && event.target.closest('button, a')) {
        cleanup();
        return;
      }
      cleanup();
      await audioManager.unlock();
      if (currentState === STATES.CAROLING) {
        const result = await audioManager.playCaroling();
        dom.unlockAudioBtn.hidden = !result.blocked;
      }
    };

    const cleanup = () => {
      firstTapArmed = false;
      document.removeEventListener('pointerdown', handleFirstGesture);
      document.removeEventListener('keydown', handleFirstGesture);
    };

    document.addEventListener('pointerdown', handleFirstGesture, { passive: true });
    document.addEventListener('keydown', handleFirstGesture);
  }

  function rotateQrCaption() {
    const captions = CONFIG.qrCaptions || [];
    if (!dom.qrCaption || captions.length === 0) return;
    dom.qrCaption.textContent = captions[qrCaptionIndex % captions.length];
    qrCaptionIndex = (qrCaptionIndex + 1) % captions.length;
  }

  /* ------------------------------------------------------------------------
     Preload all 5 WebP faces for zero-flicker expression swaps
     ------------------------------------------------------------------------ */
  function preloadFaces() {
    for (const src of CONFIG.faces) {
      const img = new Image();
      img.src = src;
    }
  }

  /* ------------------------------------------------------------------------
     2-Frame Expression Swapper
     ------------------------------------------------------------------------ */
  function showFace(faceKey) {
    for (const img of dom.faceImages) {
      const isMatch = img.dataset.face === faceKey;
      img.classList.toggle('is-active', isMatch);
    }
  }

  function startFaceLoop(initialFace, altFace, intervalMs) {
    if (faceTimerId !== null) {
      clearInterval(faceTimerId);
      faceTimerId = null;
    }

    let showingFirst = true;
    showFace(initialFace);

    faceTimerId = setInterval(() => {
      showingFirst = !showingFirst;
      showFace(showingFirst ? initialFace : altFace);
    }, intervalMs);
  }

  /* ------------------------------------------------------------------------
     State Transitions
     ------------------------------------------------------------------------ */
  async function setState(nextState, { fromUserInteraction = false } = {}) {
    const prevState = currentState;
    currentState = nextState;
    dom.body.dataset.state = nextState;

    // Update speech bubble
    dom.speechBubble.textContent = CONFIG.greetings[nextState];

    // Toggle visible control panel
    dom.panelCaroling.hidden = nextState !== STATES.CAROLING;
    dom.panelPamasko.hidden = nextState !== STATES.PAMASKO;
    if (dom.panelReceipt) {
      dom.panelReceipt.hidden = nextState !== STATES.RECEIPT;
    }
    dom.panelPatawad.hidden = nextState !== STATES.PATAWAD;

    if (fromUserInteraction) {
      await audioManager.unlock();
    }

    if (nextState === STATES.CAROLING) {
      // Alternates sav-smile <-> sav-grin synced with gentle caroling sway
      startFaceLoop('smile', 'grin', CONFIG.faceSwapMs.CAROLING);
      const result = await audioManager.playCaroling();
      dom.unlockAudioBtn.hidden = !result.blocked;
      if (result.blocked) {
        armFirstTapUnlock();
      }
      return;
    }

    // Hide autoplay helper once user has interacted
    dom.unlockAudioBtn.hidden = true;

    if (nextState === STATES.PAMASKO) {
      // Immediately snap to sav-wow on click, then alternate sav-grin <-> sav-wow
      startFaceLoop('wow', 'grin', CONFIG.faceSwapMs.PAMASKO);
      rotateQrCaption();
      confetti.fire();
      if (prevState !== STATES.RECEIPT) {
        await audioManager.playPamasko();
      }
      return;
    }

    if (nextState === STATES.RECEIPT) {
      startFaceLoop('wow', 'grin', CONFIG.faceSwapMs.RECEIPT);
      generateReceiptMeta();
      confetti.fire();
      if (prevState !== STATES.PAMASKO) {
        await audioManager.playPamasko();
      }
      return;
    }

    if (nextState === STATES.PATAWAD) {
      // Immediately snap to sav-sad on "awww" drop, then alternate sav-sad <-> sav-cry
      startFaceLoop('sad', 'cry', CONFIG.faceSwapMs.PATAWAD);
      await audioManager.playPatawad();
    }
  }

  /* ------------------------------------------------------------------------
     QR Fallback & Optional Copy Account Number Setup
     ------------------------------------------------------------------------ */
  function setupQrCard() {
    if (dom.qrImage) {
      dom.qrImage.addEventListener('error', () => {
        dom.qrImage.hidden = true;
        if (dom.qrFallback) {
          dom.qrFallback.hidden = false;
        }
        if (dom.btnSaveQr) {
          dom.btnSaveQr.hidden = true;
        }
      });
    }

    if (dom.qrCaption) {
      dom.qrCaption.addEventListener('click', rotateQrCaption);
    }

    const accountNo = (CONFIG.accountNumber || '').trim();
    if (accountNo && dom.btnCopyAccount) {
      dom.btnCopyAccount.hidden = false;
      dom.btnCopyAccount.addEventListener('click', async () => {
        let copied = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(accountNo);
            copied = true;
          }
        } catch (_err) {
          copied = false;
        }

        if (!copied) {
          const tempInput = document.createElement('input');
          tempInput.value = accountNo;
          document.body.appendChild(tempInput);
          tempInput.select();
          try {
            copied = document.execCommand('copy');
          } catch (_err) {
            copied = false;
          }
          document.body.removeChild(tempInput);
        }

        if (dom.copyFeedback) {
          dom.copyFeedback.textContent = copied
            ? 'Account number copied! 💛'
            : `Account No.: ${accountNo}`;
          dom.copyFeedback.hidden = false;
          clearTimeout(copyFeedbackTimerId);
          copyFeedbackTimerId = setTimeout(() => {
            dom.copyFeedback.hidden = true;
          }, 2600);
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     Event Bindings (Zero inline handlers — strictly CSP-safe)
     ------------------------------------------------------------------------ */
  function bindEvents() {
    dom.btnPamasko.addEventListener('click', () => {
      setState(STATES.PAMASKO, { fromUserInteraction: true });
    });

    dom.btnPatawad.addEventListener('click', () => {
      setState(STATES.PATAWAD, { fromUserInteraction: true });
    });

    dom.btnChangeMind.addEventListener('click', () => {
      setState(STATES.PAMASKO, { fromUserInteraction: true });
    });

    dom.btnBackFromPamasko.addEventListener('click', () => {
      setState(STATES.CAROLING, { fromUserInteraction: true });
    });

    dom.btnBackFromPatawad.addEventListener('click', () => {
      setState(STATES.CAROLING, { fromUserInteraction: true });
    });

    if (dom.btnOpenReceipt) {
      dom.btnOpenReceipt.addEventListener('click', () => {
        setState(STATES.RECEIPT, { fromUserInteraction: true });
      });
    }

    if (dom.btnBackToQr) {
      dom.btnBackToQr.addEventListener('click', () => {
        setState(STATES.PAMASKO, { fromUserInteraction: true });
      });
    }

    if (dom.btnBackFromReceipt) {
      dom.btnBackFromReceipt.addEventListener('click', () => {
        setState(STATES.CAROLING, { fromUserInteraction: true });
      });
    }

    if (dom.receiptNameInput) {
      dom.receiptNameInput.addEventListener('input', updateReceiptSender);
    }

    if (dom.btnSaveReceipt) {
      dom.btnSaveReceipt.addEventListener('click', downloadReceiptImage);
    }

    dom.unlockAudioBtn.addEventListener('click', async () => {
      await audioManager.unlock();
      if (currentState === STATES.CAROLING) {
        const result = await audioManager.playCaroling();
        dom.unlockAudioBtn.hidden = !result.blocked;
      } else {
        dom.unlockAudioBtn.hidden = true;
      }
    });

    dom.muteBtn.addEventListener('click', async () => {
      const nextMuted = !audioManager.isMuted;
      audioManager.setMuted(nextMuted);
      dom.muteBtn.setAttribute('aria-pressed', String(nextMuted));
      dom.muteBtn.setAttribute('aria-label', nextMuted ? 'Unmute audio' : 'Mute audio');

      // If unmuting while autoplay was previously blocked, start audio cleanly
      if (!nextMuted && !dom.unlockAudioBtn.hidden && currentState === STATES.CAROLING) {
        await audioManager.unlock();
        const result = await audioManager.playCaroling();
        dom.unlockAudioBtn.hidden = !result.blocked;
      }
    });
  }

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  preloadFaces();
  setupQrCard();
  bindEvents();
  setState(STATES.CAROLING, { fromUserInteraction: false });
})();
