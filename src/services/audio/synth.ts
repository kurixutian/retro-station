// ============================================================================
// RETRO WEB AUDIO SYNTHESIZER
// ============================================================================
export class RetroAudioSynth {
  ctx: AudioContext | null;
  muted: boolean;

  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  init() {
    if ((!this.ctx || this.ctx.state === 'closed') && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  tone(
    freq = 440,
    duration = 0.08,
    type: OscillatorType = 'square',
    slide: number | null = null,
    vol = 0.06
  ) {
    if (this.muted) return;
    try {
      this.init();
      if (!this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(0.001, freq), now);
      if (slide !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(0.001, slide), now + duration);
      }
      gain.gain.setValueAtTime(Math.max(0.001, vol), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };
      osc.start(now);
      osc.stop(now + duration);
    } catch {
      // Ignore audio policy restrictions before user gesture
    }
  }

  coin() {
    this.tone(987.77, 0.06, 'square', null, 0.06);
    setTimeout(() => this.tone(1318.51, 0.14, 'square', null, 0.06), 60);
  }
  save() {
    this.tone(523.25, 0.06, 'triangle', null, 0.07);
    setTimeout(() => this.tone(659.25, 0.06, 'triangle', null, 0.07), 65);
    setTimeout(() => this.tone(1046.5, 0.14, 'triangle', null, 0.07), 130);
  }
}

export const soundFX = new RetroAudioSynth();
