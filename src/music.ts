// Generative ambient soundtrack, made live with the Web Audio API (no audio files, no
// licensing). Slow evolving pad chords plus occasional soft bell notes; the harmony and
// colour follow the era on screen. Browsers only allow sound after a tap, so it starts
// from the ♪ button.

type Mood = { root: number; chords: number[][]; bells: number[]; bright: number; tempo: number };

// semitone offsets from the root
const MOODS: Record<string, Mood> = {
  // molten / early Earth: low, open fifths, dark
  origins: { root: 38, chords: [[0, 7, 12], [0, 5, 12], [-2, 5, 10]], bells: [12, 19, 24], bright: 0.25, tempo: 1.6 },
  // ancient oceans and supercontinents: suspended, floating
  deep: { root: 41, chords: [[0, 5, 7, 12], [-2, 5, 9, 14], [-4, 3, 7, 12], [0, 7, 10, 14]], bells: [12, 14, 17, 19, 24], bright: 0.45, tempo: 1.2 },
  // age of life (Paleozoic-Mesozoic): lydian, wide and curious
  life: { root: 43, chords: [[0, 7, 11, 16], [2, 9, 14, 18], [-3, 4, 9, 12], [-5, 2, 7, 11]], bells: [12, 14, 16, 18, 19, 23, 24], bright: 0.6, tempo: 1.0 },
  // mammals and humans: warm major / add9
  human: { root: 45, chords: [[0, 4, 7, 14], [-3, 4, 9, 12], [-7, 0, 7, 9], [-5, 2, 7, 11]], bells: [12, 14, 16, 19, 21, 24, 26], bright: 0.75, tempo: 0.9 },
  // the diorama: light music-box
  diorama: { root: 52, chords: [[0, 4, 7, 12], [-3, 4, 9, 12], [-7, 0, 4, 9], [-5, 2, 7, 11]], bells: [12, 14, 16, 19, 21, 24, 26, 28], bright: 0.9, tempo: 0.55 },
};

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class Music {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private padBus!: GainNode;
  private bellBus!: GainNode;
  private filter!: BiquadFilterNode;
  private mood: Mood = MOODS.deep;
  private moodName = "deep";
  private chordIdx = 0;
  private nextChord = 0;
  private nextBell = 0;
  private voices: { osc: OscillatorNode[]; gain: GainNode }[] = [];
  private timer = 0;
  on = false;
  volume = 0.5;

  /** Map a time (Ma) to a mood. */
  setTime(t: number) {
    const name = t > 2500 ? "origins" : t > 540 ? "deep" : t > 66 ? "life" : "human";
    this.setMood(name);
  }

  setMood(name: string) {
    if (name === this.moodName || !MOODS[name]) return;
    this.moodName = name;
    this.mood = MOODS[name];
    this.nextChord = 0; // change chord at the next tick
  }

  get mode() {
    return this.moodName;
  }

  toggle(): boolean {
    if (this.on) this.stop();
    else this.start();
    return this.on;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(this.on ? v * 0.5 : 0, this.ctx.currentTime, 0.3);
  }

  private start() {
    if (!this.ctx) this.init();
    const ctx = this.ctx!;
    if (ctx.state === "suspended") ctx.resume();
    this.on = true;
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setTargetAtTime(this.volume * 0.5, ctx.currentTime, 1.2);
    this.nextChord = 0;
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 200);
  }

  private stop() {
    this.on = false;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.6);
    window.setTimeout(() => {
      if (!this.on) {
        clearInterval(this.timer);
        this.ctx?.suspend();
      }
    }, 2500);
  }

  private init() {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // a long, soft reverb made from decaying noise
    const len = ctx.sampleRate * 5;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.75;
    const dry = ctx.createGain();
    dry.gain.value = 0.45;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 1200;
    this.filter.Q.value = 0.4;
    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.16;
    this.bellBus = ctx.createGain();
    this.bellBus.gain.value = 0.11;
    this.padBus.connect(this.filter);
    this.filter.connect(dry);
    this.filter.connect(verb);
    this.bellBus.connect(verb);
    this.bellBus.connect(dry);
    verb.connect(wet);
    wet.connect(this.master);
    dry.connect(this.master);
    this.master.connect(ctx.destination);
    // the filter breathes slowly
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.04;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 450;
    lfo.connect(lfoAmt);
    lfoAmt.connect(this.filter.frequency);
    lfo.start();
  }

  private tick() {
    const ctx = this.ctx;
    if (!ctx || !this.on) return;
    const now = ctx.currentTime;
    const m = this.mood;
    this.filter.frequency.setTargetAtTime(500 + m.bright * 1600, now, 2);
    if (now >= this.nextChord) {
      this.playChord(m.chords[this.chordIdx % m.chords.length]);
      this.chordIdx++;
      this.nextChord = now + 9 + Math.random() * 4;
    }
    if (now >= this.nextBell) {
      const n = m.root + 12 + m.bells[Math.floor(Math.random() * m.bells.length)];
      this.bell(midi(n));
      this.nextBell = now + (1.5 + Math.random() * 4) * m.tempo;
    }
  }

  private playChord(intervals: number[]) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    // fade out the old chord
    for (const v of this.voices) {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 2.5);
      const o = v.osc;
      window.setTimeout(() => o.forEach((x) => x.stop()), 12000);
    }
    this.voices = [];
    for (const iv of intervals) {
      const f = midi(this.mood.root + iv);
      const g = ctx.createGain();
      g.gain.value = 0;
      g.gain.setTargetAtTime(0.22 / intervals.length + 0.04, now, 2.8);
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.2 - 0.6;
      g.connect(pan);
      pan.connect(this.padBus);
      const osc = [-6, 6].map((detune) => {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = f;
        o.detune.value = detune + Math.random() * 3;
        o.connect(g);
        o.start();
        return o;
      });
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.value = f / 2;
      sub.connect(g);
      sub.start();
      osc.push(sub);
      this.voices.push({ osc, gain: g });
    }
  }

  private bell(freq: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.linearRampToValueAtTime(0.5, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.5);
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    g.connect(pan);
    pan.connect(this.bellBus);
    for (const [mult, amp] of [[1, 1], [2.01, 0.25], [3.98, 0.08]]) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = freq * mult;
      const og = ctx.createGain();
      og.gain.value = amp;
      o.connect(og);
      og.connect(g);
      o.start(now);
      o.stop(now + 3.6);
    }
  }
}
