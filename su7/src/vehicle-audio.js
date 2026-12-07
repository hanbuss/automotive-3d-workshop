// Local Web Audio demonstrations. These are not OEM Xiaomi recordings.
// No AudioContext or oscillator is created before an explicit user gesture.
export class VehicleAudio {
  constructor({ contextFactory, onStatus } = {}) {
    this.contextFactory = contextFactory || (() => {
      const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContext) throw new Error('此浏览器不支持声音试听。');
      return new AudioContext();
    });
    this.onStatus = onStatus || (() => {});
    this.context = null;
    this.master = null;
    this.enabled = false;
    this.voices = new Map();
    this.desired = {};
    this.generation = 0;
    this.status = '未开启';
  }

  async enable() {
    const generation = ++this.generation;
    try {
      if (!this.context) {
        this.context = this.contextFactory();
        this.master = this.context.createGain();
        this.master.gain.value = .13;
        this.master.connect(this.context.destination);
      }
      await this.context.resume();
      // A release, blur or assembly request can arrive while resume awaits.
      if (generation !== this.generation) return false;
      this.enabled = true;
      this.status = '已开启 · 本地合成';
      this.onStatus(this.status);
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      this.enabled = false;
      this.status = error.message || '声音未能开启';
      this.onStatus(this.status);
      return false;
    }
  }

  disable() {
    ++this.generation;
    this.enabled = false;
    this.desired = {};
    this.stopAll();
    this.status = '未开启';
    this.onStatus(this.status);
  }

  setState(state) {
    this.desired = { ...state };
  }

  createVoice(id, frequencies, wave = 'sine') {
    const ctx = this.context;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    const oscillators = frequencies.map(frequency => {
      const oscillator = ctx.createOscillator();
      oscillator.type = wave;
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start();
      return oscillator;
    });
    const voice = { gain, oscillators, frequencies };
    this.voices.set(id, voice);
    return voice;
  }

  stopVoice(id) {
    const voice = this.voices.get(id);
    if (!voice || !this.context) return;
    const now = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, .009);
    let remaining = voice.oscillators.length;
    for (const oscillator of voice.oscillators) {
      oscillator.onended = () => {
        oscillator.disconnect();
        if (--remaining === 0) voice.gain.disconnect();
      };
      // Each oscillator is removed from the graph after the release envelope.
      oscillator.stop(now + .06);
    }
    this.voices.delete(id);
  }

  update(seconds = 0) {
    if (!this.enabled || this.context?.state !== 'running') {
      this.stopAll();
      return;
    }
    const { horn = false, avas = false, reverse = false, parking = false,
      speed = 8, parkingDistance = 1.2 } = this.desired;
    const active = new Set();
    const play = (id, frequencies, level, wave = 'sine') => {
      active.add(id);
      const voice = this.voices.get(id) || this.createVoice(id, frequencies, wave);
      const now = this.context.currentTime;
      voice.oscillators.forEach((oscillator, i) =>
        oscillator.frequency.setTargetAtTime(frequencies[i], now, .08));
      voice.gain.gain.setTargetAtTime(level, now, .018);
    };
    if (horn) play('horn', [390, 490], .24, 'triangle');
    if (avas) {
      const pitch = 165 + Math.max(0, Math.min(20, speed)) * 7;
      play('avas', [pitch, pitch * 2, pitch * 3.01],
        .065 + .015 * Math.sin(seconds * 2.3), 'sine');
    }
    // A reverse warning example is intentionally distinct from the horn.
    if (reverse) play('reverse', [680], (seconds % .86) < .19 ? .11 : 0);
    if (parking) {
      const distance = Math.max(.15, Math.min(2, parkingDistance));
      const continuous = distance <= .3;
      const period = .15 + (distance - .3) / 1.7 * .85;
      const gate = continuous || (seconds % period) < Math.min(.1, period * .45);
      play('parking', [1040], gate ? .12 : 0);
    }
    for (const id of this.voices.keys()) if (!active.has(id)) this.stopVoice(id);
  }

  stopAll() {
    for (const id of [...this.voices.keys()]) this.stopVoice(id);
  }

  dispose() {
    this.disable();
    this.context?.close();
    this.context = null;
    this.master = null;
  }
}
