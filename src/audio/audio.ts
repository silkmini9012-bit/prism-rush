// WebAudio-only synthesis. No files. Graph: voices → sfx/music bus → master → compressor → out.

import { C4_MIDI, comboGain, comboSemis } from './scale';

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

// 8-bar loop in A minor: Am | Am | F | F | C | C | G | Em  (root midi notes for the bass)
const BASS_ROOTS = [45, 45, 41, 41, 48, 48, 43, 40];
const CHORDS: number[][] = [
  [57, 60, 64], [57, 60, 64], [53, 57, 60], [53, 57, 60],
  [55, 60, 64], [55, 60, 64], [55, 59, 62], [52, 55, 59],
];
const BPM = 112;
/** −8 dB */
export const DUCK = Math.pow(10, -8 / 20);
/** lead hook offsets (semitones over the chord root + 2 oct) by 16th step */
const LEAD: Record<number, number> = { 2: 0, 3: 3, 6: 7, 10: 5, 11: 3, 14: 0 };
const STEP = 60 / BPM / 4; // 16th note

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private noise!: AudioBuffer;
  private layers: GainNode[] = [];
  /** 0 bass · 1 arp · 2 hats · 3 pad · 4 kick (LV4+) · 5 lead (LV7+) */
  private layerTarget = [1, 0, 0, 0, 0, 0];
  private musicFilter!: BiquadFilterNode;
  private duckGain!: GainNode;
  private ducked = false;
  private nextStep = 0;
  private stepIdx = 0;
  private musicOn = true;
  private sfxOn = true;
  private lastHit = 0;
  private lastWall = 0;
  private playing = false;

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx) this.music.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.1);
  }

  setSfx(on: boolean): void {
    this.sfxOn = on;
    if (this.ctx) this.sfx.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05);
  }

  /** Must be called from a user gesture (first tap). Safe to call repeatedly. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp);
      this.sfx = ctx.createGain();
      this.sfx.gain.value = this.sfxOn ? 0.8 : 0;
      this.sfx.connect(this.master);
      this.music = ctx.createGain();
      this.music.gain.value = this.musicOn ? 0.5 : 0;
      // music → lowpass (game-over sweep) → duck (pause −8 dB) → master
      this.musicFilter = ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 18000;
      this.duckGain = ctx.createGain();
      this.duckGain.gain.value = 1;
      this.music.connect(this.musicFilter).connect(this.duckGain).connect(this.master);
      for (let i = 0; i < 6; i++) {
        const gnode = ctx.createGain();
        gnode.gain.value = this.layerTarget[i]!;
        gnode.connect(this.music);
        this.layers.push(gnode);
      }
      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  // ───────────────────────── music ─────────────────────────

  /** Pause: duck the music by 8 dB instead of stopping it (×0.398). */
  duck(on: boolean): void {
    this.ducked = on;
    if (this.ctx) this.duckGain.gain.setTargetAtTime(on ? DUCK : 1, this.ctx.currentTime, 0.06);
  }

  get isDucked(): boolean {
    return this.ducked;
  }

  /** Game over: sweep the music lowpass down, then stop scheduling. */
  filterDown(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setValueAtTime(Math.max(400, this.musicFilter.frequency.value), t);
    this.musicFilter.frequency.exponentialRampToValueAtTime(260, t + 1.1);
    window.setTimeout(() => this.stopMusic(), 1200);
  }

  startMusic(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setTargetAtTime(18000, t, 0.1);
    this.duck(false);
    if (!this.playing) {
      this.playing = true;
      this.nextStep = this.ctx.currentTime + 0.05;
      this.stepIdx = 0;
    }
  }

  stopMusic(): void {
    this.playing = false;
  }

  /** layer 0 bass pulse (always), 1 arpeggio, 2 hats, 3 high pad. Intensity 0..3. */
  setIntensity(level: number, combo: number): void {
    this.layerTarget[1] = level >= 2 || combo >= 2 ? 1 : 0;
    this.layerTarget[2] = level >= 3 || combo >= 4 ? 1 : 0;
    this.layerTarget[3] = level >= 5 || combo >= 6 ? 1 : 0;
    this.layerTarget[4] = level >= 4 ? 1 : 0; // four-on-the-floor kick from LV4
    this.layerTarget[5] = level >= 7 || combo >= 8 ? 1 : 0; // lead hook from LV7
  }

  /** active music layer flags (for tests / debug) */
  get layerState(): number[] {
    return this.layerTarget.slice();
  }

  /** Called every frame; schedules ~150ms ahead using oscillators only. */
  tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.playing || ctx.state !== 'running') return;
    for (let i = 0; i < 6; i++) this.layers[i]!.gain.setTargetAtTime(this.layerTarget[i]!, ctx.currentTime, 0.4);
    if (this.nextStep < ctx.currentTime - 0.2) this.nextStep = ctx.currentTime + 0.02; // after a stall
    while (this.nextStep < ctx.currentTime + 0.15) {
      this.scheduleStep(this.stepIdx, this.nextStep);
      this.nextStep += STEP;
      this.stepIdx = (this.stepIdx + 1) % (16 * 8);
    }
  }

  private scheduleStep(i: number, t: number): void {
    const bar = (i / 16) | 0;
    const s = i % 16;
    const root = BASS_ROOTS[bar]!;
    const chord = CHORDS[bar]!;
    // bass pulse on 8ths, octave jump on off-beats
    if (s % 2 === 0) this.note(this.layers[0]!, 'sawtooth', midiHz(root + (s % 4 === 2 ? 12 : 0)), t, STEP * 1.6, 0.11, 600);
    // arpeggio 16ths
    const arp = chord[s % 3]! + 12 + (s >= 8 ? 12 : 0);
    this.note(this.layers[1]!, 'square', midiHz(arp), t, STEP * 0.8, 0.035, 2400);
    // hats
    if (s % 2 === 1) this.hat(this.layers[2]!, t, s % 4 === 3 ? 0.06 : 0.03);
    // pad: whole-bar sustained chord
    if (s === 0) for (const n of chord) this.note(this.layers[3]!, 'triangle', midiHz(n + 12), t, STEP * 16, 0.03, 3000, 0.4);
    // kick on quarters (sine pitch drop)
    if (s % 4 === 0) this.kick(this.layers[4]!, t);
    // lead hook: pentatonic phrase on the off-beats of bars 2/4/6/8
    if (bar % 2 === 1 && LEAD[s] !== undefined) this.note(this.layers[5]!, 'square', midiHz(chord[0]! + 24 + LEAD[s]!), t, STEP * 1.8, 0.03, 3200);
  }

  private note(dest: GainNode, type: OscillatorType, hz: number, t: number, dur: number, vol: number, cutoff: number, attack = 0.005): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const gnode = ctx.createGain();
    o.type = type;
    o.frequency.value = hz;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    gnode.gain.setValueAtTime(0, t);
    gnode.gain.linearRampToValueAtTime(vol, t + attack);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(gnode).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private kick(dest: GainNode, t: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    gnode.gain.setValueAtTime(0.32, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(gnode).connect(dest);
    o.start(t);
    o.stop(t + 0.2);
  }

  private hat(dest: GainNode, t: number, vol: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const gnode = ctx.createGain();
    gnode.gain.setValueAtTime(vol, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(f).connect(gnode).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.06);
  }

  // ───────────────────────── sfx ─────────────────────────

  private ok(): boolean {
    return !!this.ctx && this.sfxOn && this.ctx.state === 'running';
  }

  fire(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(320, t);
    o.frequency.exponentialRampToValueAtTime(880, t + 0.08);
    gnode.gain.setValueAtTime(0.22, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.15);
  }

  wall(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastWall < 0.03) return;
    this.lastWall = t;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = 1240;
    o.detune.value = (Math.random() * 2 - 1) * 30; // ±30 cents
    gnode.gain.setValueAtTime(0.08, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.06);
  }

  /**
   * Hit by material: 0 normal = soft glass tick, 1 tough / 6 shield = metallic clank (inharmonic
   * bandpassed square pair), 4 prism / 5 mirror = bright FM ting. `semis` = combo ladder offset
   * (src/audio/scale.ts): timbre stays per material, only the pitch climbs; gain is normalised.
   */
  hitMaterial(kind: number, semis = 0): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastHit < 0.022) return;
    this.lastHit = t;
    this.lastMaterial = kind;
    this.lastSemis = semis;
    const gk = comboGain(semis);
    if (kind === 1 || kind === 6) {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2400;
      f.Q.value = 6;
      const gnode = ctx.createGain();
      gnode.gain.setValueAtTime(0.12 * gk, t);
      gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      f.connect(gnode).connect(this.sfx);
      for (const ratio of [1, 2.76]) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = midiHz(C4_MIDI + semis) * ratio;
        o.connect(f);
        o.start(t);
        o.stop(t + 0.17);
      }
      return;
    }
    if (kind === 4 || kind === 5) {
      const car = ctx.createOscillator(), mod = ctx.createOscillator(), mg = ctx.createGain(), gnode = ctx.createGain();
      car.type = 'sine'; mod.type = 'sine';
      const hz = midiHz(C4_MIDI + 36 + semis);
      car.frequency.value = hz;
      mod.frequency.value = hz * 2.01;
      mg.gain.setValueAtTime(600, t);
      mg.gain.exponentialRampToValueAtTime(1, t + 0.12);
      gnode.gain.setValueAtTime(0.07 * gk, t);
      gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      mod.connect(mg).connect(car.frequency);
      car.connect(gnode).connect(this.sfx);
      car.start(t); mod.start(t); car.stop(t + 0.15); mod.stop(t + 0.15);
      return;
    }
    this.softTick(semis, t, gk);
  }

  /** last combo-ladder offset used by a hit (tests / debug) */
  lastSemis = 0;

  /** last material voice used (tests / debug) */
  lastMaterial = -1;

  hit(pitch = 0): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastHit < 0.022) return;
    this.lastHit = t;
    this.softTick(pitch, t);
  }

  private softTick(semis: number, t: number, gk = 1): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(midiHz(C4_MIDI + 12 + semis), t);
    o.frequency.exponentialRampToValueAtTime(midiHz(C4_MIDI + semis), t + 0.05);
    gnode.gain.setValueAtTime(0.07 * gk, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.08);
  }

  /** noise down-sweep + sub thump; `semis` shifts the sweep/thump per block colour */
  destroy(big = false, semis = 0): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const k = Math.pow(2, semis / 12);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime((big ? 2600 : 5200) * k, t);
    f.frequency.exponentialRampToValueAtTime((big ? 120 : 300) * k, t + (big ? 0.45 : 0.22));
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(big ? 0.5 : 0.28, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + (big ? 0.5 : 0.25));
    src.connect(f).connect(ng).connect(this.sfx);
    src.start(t, Math.random() * 0.4);
    src.stop(t + 0.55);
    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime((big ? 120 : 160) * k, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    og.gain.setValueAtTime(big ? 0.7 : 0.35, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + (big ? 0.35 : 0.2));
    o.connect(og).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.4);
  }

  /** combo note: C4 D4 E4 G4 A4 C5 D5 E5 G5 for combo 1..9, an octave up in fever (level-normalised) */
  combo(n: number, fever = false): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const semis = comboSemis(n, fever);
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = midiHz(C4_MIDI + semis);
    gnode.gain.setValueAtTime(0.0001, t);
    gnode.gain.linearRampToValueAtTime(0.16 * comboGain(semis), t + 0.01);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.27);
  }

  prism(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator();
      const gnode = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(midiHz(88 + i * 7), t);
      gnode.gain.setValueAtTime(0.06, t);
      gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(gnode).connect(this.sfx);
      o.start(t + i * 0.03);
      o.stop(t + 0.35);
    }
  }

  private lastRefract = 0;

  /** P2-11 prism split: glassy FM "ting" with a falling spectral shimmer; one per split moment. */
  refract(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastRefract < 0.09) return;
    this.lastRefract = t;
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const gnode = ctx.createGain();
    car.type = 'sine';
    mod.type = 'sine';
    car.frequency.setValueAtTime(midiHz(91), t);
    car.frequency.exponentialRampToValueAtTime(midiHz(84), t + 0.25);
    mod.frequency.value = midiHz(91) * 3.5; // inharmonic ratio = glass
    modGain.gain.setValueAtTime(900, t);
    modGain.gain.exponentialRampToValueAtTime(1, t + 0.3);
    gnode.gain.setValueAtTime(0.0001, t);
    gnode.gain.linearRampToValueAtTime(0.11, t + 0.004);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    mod.connect(modGain).connect(car.frequency);
    car.connect(gnode).connect(this.sfx);
    car.start(t);
    mod.start(t);
    car.stop(t + 0.37);
    mod.stop(t + 0.37);
  }

  /** PRISM OVERDRIVE stinger: spectral up-sweep (C major arpeggio) + shimmer, ~0.6 s */
  fever(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    [72, 76, 79, 84, 88].forEach((m, i) => {
      const o = ctx.createOscillator();
      const gnode = ctx.createGain();
      o.type = i % 2 ? 'triangle' : 'square';
      o.frequency.value = midiHz(m);
      const st = t + i * 0.055;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.07 * comboGain(m - 72), st + 0.01);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.34);
      o.connect(gnode).connect(this.sfx);
      o.start(st);
      o.stop(st + 0.36);
    });
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 3;
    f.frequency.setValueAtTime(800, t);
    f.frequency.exponentialRampToValueAtTime(9000, t + 0.5);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.12, t + 0.25);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    src.connect(f).connect(ng).connect(this.sfx);
    src.start(t, Math.random() * 0.3);
    src.stop(t + 0.62);
    this.fevers++;
  }

  /** stingers played (tests / debug) */
  fevers = 0;

  /** fever over: short soft fall */
  feverEnd(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(midiHz(84), t);
    o.frequency.exponentialRampToValueAtTime(midiHz(72), t + 0.28);
    gnode.gain.setValueAtTime(0.06, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.32);
  }

  private lastGlint = 0;

  /**
   * MIRROR bounce (v1.4.0): its own material voice — a dry metallic "tick": four inharmonic sine
   * partials (bell-like ratios) with a 60 ms decay + an 8 ms high-passed noise click. Rate-limited.
   */
  mirrorTick(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastGlint < 0.045) return;
    this.lastGlint = t;
    this.mirrorTicks++;
    const gnode = ctx.createGain();
    gnode.gain.setValueAtTime(0.09, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    gnode.connect(this.sfx);
    const base = 2350 * (1 + (Math.random() * 2 - 1) * 0.015);
    for (const ratio of MIRROR_PARTIALS) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = base * ratio;
      o.connect(gnode);
      o.start(t);
      o.stop(t + 0.08);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6000;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.06, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.008);
    src.connect(hp).connect(ng).connect(this.sfx);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.012);
  }

  /** mirror ticks played (tests / debug) */
  mirrorTicks = 0;

  /** BOSS CORE entered: low two-note alarm */
  bossSpawn(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const o = ctx.createOscillator();
      const f = ctx.createBiquadFilter();
      const gnode = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.value = midiHz(i ? 45 : 50);
      f.type = 'lowpass';
      f.frequency.value = 900;
      const st = t + i * 0.22;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.14, st + 0.02);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.32);
      o.connect(f).connect(gnode).connect(this.sfx);
      o.start(st);
      o.stop(st + 0.34);
    }
  }

  /** BOSS CORE broken: sub drop + spectral shimmer sweep + bright chord, ~0.9 s */
  bossDown(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, t);
    sub.frequency.exponentialRampToValueAtTime(38, t + 0.4);
    sg.gain.setValueAtTime(0.4, t);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    sub.connect(sg).connect(this.sfx);
    sub.start(t);
    sub.stop(t + 0.52);
    [72, 79, 84, 88, 91].forEach((m, i) => {
      const o = ctx.createOscillator();
      const gnode = ctx.createGain();
      o.type = i % 2 ? 'square' : 'triangle';
      o.frequency.value = midiHz(m);
      const st = t + 0.08 + i * 0.04;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.06 * comboGain(m - 72), st + 0.01);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.8);
      o.connect(gnode).connect(this.sfx);
      o.start(st);
      o.stop(st + 0.82);
    });
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(10000, t + 0.7);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.18, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
    src.connect(f).connect(ng).connect(this.sfx);
    src.start(t, Math.random() * 0.3);
    src.stop(t + 0.78);
    this.bossDowns++;
  }

  /** boss stingers played (tests / debug) */
  bossDowns = 0;

  /** SHIELD broke: metallic crash + low thump */
  shieldBreak(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(700, t + 0.3);
    f.Q.value = 4;
    const gnode = ctx.createGain();
    gnode.gain.setValueAtTime(0.16, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    f.connect(gnode).connect(this.sfx);
    for (const ratio of [1, 2.76, 4.1]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = midiHz(55) * ratio;
      o.connect(f);
      o.start(t);
      o.stop(t + 0.35);
    }
    this.destroy(false, -5);
  }

  /**
   * v1.5.0 LEVEL UP fanfare: sub hit + rising major arpeggio (key climbs a semitone per level,
   * wrapping each octave) + a bright held chord and a shimmer sweep. ~1 s.
   */
  levelUpBig(level: number): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const key = (Math.max(1, level) - 1) % 12;
    const sub = ctx.createOscillator(), sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, t);
    sub.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    sg.gain.setValueAtTime(0.32, t);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    sub.connect(sg).connect(this.sfx);
    sub.start(t); sub.stop(t + 0.34);
    const arp = [60, 64, 67, 72, 76, 79, 84];
    arp.forEach((m, i) => {
      const o = ctx.createOscillator(), gnode = ctx.createGain();
      o.type = i % 2 ? 'triangle' : 'square';
      o.frequency.value = midiHz(m + key);
      const st = t + i * 0.045;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.07 * comboGain(m - 60), st + 0.01);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.28);
      o.connect(gnode).connect(this.sfx);
      o.start(st); o.stop(st + 0.3);
    });
    for (const m of [72, 76, 79, 84]) {
      const o = ctx.createOscillator(), gnode = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = midiHz(m + key);
      const st = t + 0.32;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.045, st + 0.02);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.75);
      o.connect(gnode).connect(this.sfx);
      o.start(st); o.stop(st + 0.78);
    }
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), ng = ctx.createGain();
    src.buffer = this.noise;
    f.type = 'bandpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(1500, t + 0.2);
    f.frequency.exponentialRampToValueAtTime(11000, t + 0.9);
    ng.gain.setValueAtTime(0.0001, t + 0.2);
    ng.gain.linearRampToValueAtTime(0.08, t + 0.4);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    src.connect(f).connect(ng).connect(this.sfx);
    src.start(t + 0.2, Math.random() * 0.3); src.stop(t + 0.97);
    this.levelUps++;
  }

  /** fanfares played (tests / debug) */
  levelUps = 0;

  /** v1.5.0 combo 10/15/20 … milestone: octave sparkle over the ladder note */
  comboMilestone(n: number): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const step = Math.min(6, Math.floor(n / 5) - 2);
    [0, 7, 12].forEach((d, i) => {
      const o = ctx.createOscillator(), gnode = ctx.createGain();
      o.type = 'square';
      o.frequency.value = midiHz(C4_MIDI + 19 + step * 2 + d);
      const st = t + i * 0.035;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.05, st + 0.008);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.22);
      o.connect(gnode).connect(this.sfx);
      o.start(st); o.stop(st + 0.24);
    });
  }

  private lastOver = 0;

  /** v1.5.0 Lab OVERCHARGE bonus hit: short bright zap (rate-limited) */
  overcharge(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    if (t - this.lastOver < 0.07) return;
    this.lastOver = t;
    const o = ctx.createOscillator(), gnode = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1800, t);
    o.frequency.exponentialRampToValueAtTime(600, t + 0.06);
    gnode.gain.setValueAtTime(0.05, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(gnode).connect(this.sfx);
    o.start(t); o.stop(t + 0.08);
  }

  /** v1.5.0 a 0-hp protected block passed the hit to its shield: metallic zip upward */
  shieldRelay(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator(), gnode = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(midiHz(67), t);
    o.frequency.exponentialRampToValueAtTime(midiHz(91), t + 0.09);
    gnode.gain.setValueAtTime(0.05, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(gnode).connect(this.sfx);
    o.start(t); o.stop(t + 0.13);
  }

  levelUp(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const notes = [69, 72, 76, 81, 84];
    notes.forEach((m, i) => {
      const o = ctx.createOscillator();
      const gnode = ctx.createGain();
      o.type = 'square';
      o.frequency.value = midiHz(m);
      const st = t + i * 0.07;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.08, st + 0.01);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.3);
      o.connect(gnode).connect(this.sfx);
      o.start(st);
      o.stop(st + 0.32);
    });
  }

  gain(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(midiHz(81), t);
    o.frequency.setValueAtTime(midiHz(88), t + 0.06);
    gnode.gain.setValueAtTime(0.14, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.24);
  }

  gameOver(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const notes = [76, 72, 69, 64, 57];
    notes.forEach((m, i) => {
      const o = ctx.createOscillator();
      const gnode = ctx.createGain();
      o.type = 'sawtooth';
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1400;
      o.frequency.value = midiHz(m);
      const st = t + i * 0.16;
      gnode.gain.setValueAtTime(0.0001, st);
      gnode.gain.linearRampToValueAtTime(0.09, st + 0.02);
      gnode.gain.exponentialRampToValueAtTime(0.0001, st + 0.45);
      o.connect(f).connect(gnode).connect(this.sfx);
      o.start(st);
      o.stop(st + 0.5);
    });
    this.destroy(true);
  }

  click(): void {
    if (!this.ok()) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const gnode = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = 900;
    gnode.gain.setValueAtTime(0.08, t);
    gnode.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(gnode).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.06);
  }
}

/** MIRROR tick partials (inharmonic, bell-like) */
const MIRROR_PARTIALS = [1, 2.32, 3.67, 5.11];
