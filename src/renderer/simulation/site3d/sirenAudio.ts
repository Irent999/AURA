/**
 * Web Audio API MCHS fire-truck two-tone siren synthesizer.
 * Used exclusively for the Fire Truck emergency siren — zero dosimeter sounds.
 */
export class FireTruckSirenAudio {
  private ctx: AudioContext | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private lfo: OscillatorNode | null = null;
  private lfoGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private running = false;

  isPlaying(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running || typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }

      const now = this.ctx.currentTime;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1900, now);
      filter.Q.setValueAtTime(1.5, now);

      const masterGain = this.ctx.createGain();
      masterGain.gain.setValueAtTime(0.001, now);
      masterGain.gain.exponentialRampToValueAtTime(0.11, now + 0.12);

      const oscMain = this.ctx.createOscillator();
      oscMain.type = "sawtooth";
      oscMain.frequency.setValueAtTime(720, now);

      const oscHarmonic = this.ctx.createOscillator();
      oscHarmonic.type = "triangle";
      oscHarmonic.frequency.setValueAtTime(1440, now);

      const harmonicGain = this.ctx.createGain();
      harmonicGain.gain.setValueAtTime(0.28, now);

      // Yelp/wail two-tone sweep: 580 Hz <-> 860 Hz at ~1.35 Hz
      const lfo = this.ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.setValueAtTime(1.35, now);

      const lfoGain = this.ctx.createGain();
      lfoGain.gain.setValueAtTime(140, now);

      const lfoHarmonicGain = this.ctx.createGain();
      lfoHarmonicGain.gain.setValueAtTime(280, now);

      lfo.connect(lfoGain);
      lfoGain.connect(oscMain.frequency);
      lfo.connect(lfoHarmonicGain);
      lfoHarmonicGain.connect(oscHarmonic.frequency);

      oscMain.connect(filter);
      oscHarmonic.connect(harmonicGain);
      harmonicGain.connect(filter);
      filter.connect(masterGain);
      masterGain.connect(this.ctx.destination);

      oscMain.start(now);
      oscHarmonic.start(now);
      lfo.start(now);

      this.oscMain = oscMain;
      this.oscHarmonic = oscHarmonic;
      this.lfo = lfo;
      this.lfoGain = lfoGain;
      this.masterGain = masterGain;
      this.running = true;
    } catch {
      this.running = false;
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;

    const ctx = this.ctx;
    const oscMain = this.oscMain;
    const oscHarmonic = this.oscHarmonic;
    const lfo = this.lfo;
    const masterGain = this.masterGain;

    this.oscMain = null;
    this.oscHarmonic = null;
    this.lfo = null;
    this.lfoGain = null;
    this.masterGain = null;

    if (ctx && masterGain) {
      try {
        const now = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(Math.max(0.001, masterGain.gain.value), now);
        masterGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.08);
        window.setTimeout(() => {
          try {
            oscMain?.stop();
            oscHarmonic?.stop();
            lfo?.stop();
            oscMain?.disconnect();
            oscHarmonic?.disconnect();
            lfo?.disconnect();
            masterGain.disconnect();
          } catch {
            // ignore already stopped
          }
        }, 110);
      } catch {
        // ignore audio teardown errors
      }
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 150);
    }
  }
}
