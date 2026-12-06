// Web Audio API synthesized gentle feedback chimes (zero external audio asset dependencies)

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {
      // Ignore autoplay policy restriction before gesture
    });
  }
  return sharedAudioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number = 0.08,
  type: OscillatorType = 'sine'
) {
  const startTime = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.02);
}

/** Crisp, gentle two-note chime for a correct answer */
export function playCorrectSound(enabled: boolean = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  // C5 -> E5 soft bell
  playTone(ctx, 523.25, 0, 0.16, 0.075, 'sine');
  playTone(ctx, 659.25, 0.075, 0.24, 0.085, 'triangle');
}

/** Soft low wooden tap for an incorrect attempt (non-jarring) */
export function playWrongSound(enabled: boolean = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 220, 0, 0.14, 0.055, 'triangle');
}

/** Uplifting three-note chime for completing a word cycle or FSRS review */
export function playCycleCompleteSound(enabled: boolean = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  // C5 -> E5 -> G5
  playTone(ctx, 523.25, 0, 0.14, 0.065, 'sine');
  playTone(ctx, 659.25, 0.07, 0.16, 0.07, 'sine');
  playTone(ctx, 783.99, 0.14, 0.28, 0.085, 'triangle');
}

/** Bright celebration arpeggio for finishing 3/3 daily goals */
export function playDailyCelebrationSound(enabled: boolean = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  // C5 -> E5 -> G5 -> C6 warm chord cascade
  playTone(ctx, 523.25, 0, 0.2, 0.075, 'sine');
  playTone(ctx, 659.25, 0.08, 0.22, 0.08, 'sine');
  playTone(ctx, 783.99, 0.16, 0.25, 0.085, 'triangle');
  playTone(ctx, 1046.5, 0.24, 0.45, 0.095, 'triangle');
}
