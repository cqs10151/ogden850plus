import type { TtsVoice } from '../types';

export interface DictionaryData {
  phonetic?: string;
  audioUrl?: string;
  usAudioUrl?: string;
  ukAudioUrl?: string;
}

export type AudioEngineMode =
  | 'edge-neural'
  | 'dictionary-audio'
  | 'speech-synthesis'
  | 'idle';

export interface AudioEngineStatus {
  activeEngine: AudioEngineMode;
  isPlaying: boolean;
  lastVoice: TtsVoice;
  lastError?: string;
}

export interface SpeakOptions {
  voice?: TtsVoice;
  audioUrl?: string;
  forceTts?: boolean;
}

const DEFAULT_VOICE: TtsVoice = 'en-US-AriaNeural';
const MAX_BLOB_CACHE_SIZE = 250;
const DICT_TIMEOUT_MS = 2500;
const TTS_FETCH_TIMEOUT_MS = 15000;

const dictionaryCache: Record<string, DictionaryData> = {};
const dictionaryInFlight = new Map<string, Promise<DictionaryData>>();
const ttsBlobCache = new Map<string, string>(); // key -> ObjectURL
const ttsBlobInFlight = new Map<string, Promise<string>>();

let preferredTtsVoice: TtsVoice = DEFAULT_VOICE;
let activeAudio: HTMLAudioElement | null = null;
let activeRequestId = 0;
let activeAbortController: AbortController | null = null;
let activeResolve: (() => void) | null = null;

let currentStatus: AudioEngineStatus = {
  activeEngine: 'idle',
  isPlaying: false,
  lastVoice: DEFAULT_VOICE,
};

const statusListeners = new Set<(status: AudioEngineStatus) => void>();

function updateStatus(patch: Partial<AudioEngineStatus>) {
  currentStatus = { ...currentStatus, ...patch };
  statusListeners.forEach((listener) => {
    try {
      listener(currentStatus);
    } catch {
      // Ignore subscriber callback errors
    }
  });
}

export function getAudioEngineStatus(): AudioEngineStatus {
  return currentStatus;
}

export function subscribeAudioStatus(
  listener: (status: AudioEngineStatus) => void
): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

export function setPreferredTtsVoice(voice: TtsVoice) {
  preferredTtsVoice = voice;
  updateStatus({ lastVoice: voice });
}

export function getPreferredTtsVoice(): TtsVoice {
  return preferredTtsVoice;
}

function normalizeTtsText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function getBlobCacheKey(text: string, voice: TtsVoice): string {
  return `${voice}\n${text}`;
}

function setTtsBlobCacheEntry(key: string, objectUrl: string) {
  if (ttsBlobCache.has(key)) {
    const existing = ttsBlobCache.get(key);
    if (existing && existing !== objectUrl) {
      URL.revokeObjectURL(existing);
    }
    ttsBlobCache.delete(key);
  }
  ttsBlobCache.set(key, objectUrl);

  while (ttsBlobCache.size > MAX_BLOB_CACHE_SIZE) {
    const oldestKey = ttsBlobCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldUrl = ttsBlobCache.get(oldestKey);
    ttsBlobCache.delete(oldestKey);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
    }
  }
}

function stopActiveAudioElement() {
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.removeAttribute('src');
      activeAudio.load();
    } catch {
      // Ignore audio element teardown errors
    }
    activeAudio = null;
  }
}

export function stopAllAudio() {
  activeRequestId += 1;
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  stopActiveAudioElement();

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
  }

  if (activeResolve) {
    const resolve = activeResolve;
    activeResolve = null;
    resolve();
  }

  updateStatus({ isPlaying: false });
}

export function setActiveAudioPlaybackRate(rate: number): boolean {
  const clamped = Math.max(0.5, Math.min(2.0, rate || 1.0));
  if (activeAudio && !activeAudio.paused) {
    activeAudio.playbackRate = clamped;
    return true;
  }
  return false;
}

async function fetchOrGetTtsBlobUrl(
  text: string,
  voice: TtsVoice,
  signal?: AbortSignal
): Promise<string> {
  const normalized = normalizeTtsText(text);
  const key = getBlobCacheKey(normalized, voice);
  const cachedUrl = ttsBlobCache.get(key);
  if (cachedUrl) {
    // Refresh insertion order for LRU behavior
    ttsBlobCache.delete(key);
    ttsBlobCache.set(key, cachedUrl);
    return cachedUrl;
  }

  let sharedFetch = ttsBlobInFlight.get(key);
  if (!sharedFetch) {
    sharedFetch = (async () => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), TTS_FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(
          `/api/tts?text=${encodeURIComponent(normalized)}&voice=${encodeURIComponent(voice)}`,
          { signal: controller.signal }
        );
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore JSON parse failure
          }
          throw new Error(errMsg);
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('audio')) {
          throw new Error('Unexpected TTS content-type');
        }
        const blob = await res.blob();
        if (!blob || blob.size === 0) {
          throw new Error('Empty TTS audio payload');
        }
        const objectUrl = URL.createObjectURL(blob);
        setTtsBlobCacheEntry(key, objectUrl);
        return objectUrl;
      } finally {
        window.clearTimeout(timeoutId);
      }
    })().finally(() => {
      ttsBlobInFlight.delete(key);
    });
    ttsBlobInFlight.set(key, sharedFetch);
  }

  if (!signal) {
    return sharedFetch;
  }

  return await new Promise<string>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    sharedFetch!.then(
      (url) => {
        signal.removeEventListener('abort', onAbort);
        resolve(url);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function preloadTtsAudio(text: string, voice?: TtsVoice): Promise<void> {
  if (typeof window === 'undefined') return;
  const normalized = normalizeTtsText(text);
  if (!normalized) return;
  const targetVoice = voice || preferredTtsVoice;
  try {
    await fetchOrGetTtsBlobUrl(normalized, targetVoice);
  } catch {
    // Silent preload failure is non-fatal; live playback will retry or fall back
  }
}

function playAudioUrl(
  url: string,
  rate: number,
  requestId: number,
  engine: 'dictionary-audio' | 'edge-neural'
): Promise<boolean> {
  return new Promise((resolve) => {
    if (requestId !== activeRequestId || typeof Audio === 'undefined') {
      resolve(false);
      return;
    }

    stopActiveAudioElement();
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.playbackRate = Math.max(0.5, Math.min(2.0, rate || 1.0));
    activeAudio = audio;

    let finished = false;
    const finish = (success: boolean) => {
      if (finished) return;
      finished = true;
      if (activeAudio === audio) {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio = null;
      }
      if (activeResolve === resolveDone) {
        activeResolve = null;
      }
      if (requestId === activeRequestId) {
        updateStatus({ isPlaying: false });
      }
      resolve(success);
    };

    const resolveDone = () => finish(true);
    activeResolve = resolveDone;

    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);

    updateStatus({
      activeEngine: engine,
      isPlaying: true,
      lastError: undefined,
    });

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.catch(() => {
        finish(false);
      });
    }
  });
}

function selectBestBrowserVoice(
  voices: SpeechSynthesisVoice[],
  targetVoice: TtsVoice
): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const preferUk = targetVoice.startsWith('en-GB');
  const preferLang = preferUk ? 'en-gb' : 'en-us';

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const name = v.name || '';
    const lang = (v.lang || '').toLowerCase();
    if (!lang.startsWith('en')) return -100;

    let score = 0;
    if (lang === preferLang) score += 40;
    else if (lang.startsWith(preferLang.slice(0, 5))) score += 30;
    else if (lang.startsWith('en-us') || lang.startsWith('en-gb')) score += 15;

    if (/natural/i.test(name)) score += 60;
    if (/online/i.test(name)) score += 45;
    if (/google us english/i.test(name) && !preferUk) score += 50;
    if (/google uk english/i.test(name) && preferUk) score += 50;
    if (/google/i.test(name)) score += 30;
    if (/enhanced|premium|neural|siri/i.test(name)) score += 35;
    return score;
  };

  let best: SpeechSynthesisVoice | undefined;
  let bestScore = -999;
  for (const v of voices) {
    const s = scoreVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return bestScore > -100 ? best : undefined;
}

function speakViaBrowserSynthesis(
  text: string,
  rate: number,
  targetVoice: TtsVoice,
  requestId: number
): Promise<void> {
  return new Promise((resolve) => {
    if (
      requestId !== activeRequestId ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      resolve();
      return;
    }

    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = targetVoice.startsWith('en-GB') ? 'en-GB' : 'en-US';
    utterance.rate = Math.max(0.5, Math.min(2.0, rate || 0.95));

    const voices = synth.getVoices ? synth.getVoices() : [];
    const chosenVoice = selectBestBrowserVoice(voices, targetVoice);
    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }

    let settled = false;
    let safetyTimer: number | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (safetyTimer !== null) window.clearTimeout(safetyTimer);
      if (activeResolve === finish) {
        activeResolve = null;
      }
      if (requestId === activeRequestId) {
        updateStatus({ isPlaying: false });
      }
      resolve();
    };

    activeResolve = finish;
    utterance.onend = finish;
    utterance.onerror = finish;

    // Fallback safety timer if mobile browser drops onend event
    const approxMs = Math.max(3500, Math.min(25000, (text.length / 8) * 1000));
    safetyTimer = window.setTimeout(finish, approxMs);

    updateStatus({
      activeEngine: 'speech-synthesis',
      isPlaying: true,
    });

    synth.speak(utterance);
  });
}

function pickDictionaryAudioUrl(
  data: DictionaryData | undefined,
  voice: TtsVoice
): string | undefined {
  if (!data) return undefined;
  if (voice.startsWith('en-GB')) {
    return data.ukAudioUrl || data.audioUrl || data.usAudioUrl;
  }
  return data.usAudioUrl || data.audioUrl || data.ukAudioUrl;
}

async function fetchWordDetailsFast(
  word: string,
  timeoutMs: number
): Promise<DictionaryData | undefined> {
  const cleanWord = word.trim().toLowerCase();
  if (cleanWord in dictionaryCache) {
    return dictionaryCache[cleanWord];
  }
  return await Promise.race([
    fetchWordDetails(cleanWord),
    new Promise<undefined>((resolve) => {
      window.setTimeout(() => resolve(undefined), timeoutMs);
    }),
  ]);
}

/**
 * Three-Tier Pronunciation Engine:
 * Tier 1: Real-human dictionary MP3 (single words, fast lookup)
 * Tier 2: Backend Edge Neural TTS (/api/tts with local disk + client Blob cache)
 * Tier 3: High-priority browser speechSynthesis fallback (offline / emergency)
 */
export async function speak(
  text: string,
  rate: number = 0.95,
  options: SpeakOptions = {}
): Promise<void> {
  if (typeof window === 'undefined') return;
  const normalized = normalizeTtsText(text);
  if (!normalized) return;

  stopAllAudio();
  const requestId = activeRequestId;
  const controller = new AbortController();
  activeAbortController = controller;

  const targetVoice = options.voice || preferredTtsVoice;
  const clampedRate = Math.max(0.5, Math.min(2.0, rate || 0.95));
  const isSingleWord =
    !options.forceTts && /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(normalized);

  updateStatus({ lastVoice: targetVoice, lastError: undefined });

  // Tier 1: Real-human Dictionary MP3 for single words
  if (isSingleWord) {
    let dictAudioUrl = options.audioUrl;
    if (!dictAudioUrl) {
      const details = await fetchWordDetailsFast(normalized, DICT_TIMEOUT_MS);
      if (requestId !== activeRequestId || controller.signal.aborted) {
        return;
      }
      dictAudioUrl = pickDictionaryAudioUrl(details, targetVoice);
    }

    if (dictAudioUrl) {
      const playedDict = await playAudioUrl(
        dictAudioUrl,
        clampedRate,
        requestId,
        'dictionary-audio'
      );
      if (playedDict || requestId !== activeRequestId || controller.signal.aborted) {
        return;
      }
    }
  }

  // Tier 2: Backend Edge Neural TTS (/api/tts)
  if (requestId !== activeRequestId || controller.signal.aborted) return;

  let ttsErrorMsg: string | undefined;
  try {
    const blobUrl = await fetchOrGetTtsBlobUrl(
      normalized,
      targetVoice,
      controller.signal
    );
    if (requestId !== activeRequestId || controller.signal.aborted) return;

    const playedNeural = await playAudioUrl(
      blobUrl,
      clampedRate,
      requestId,
      'edge-neural'
    );
    if (playedNeural || requestId !== activeRequestId || controller.signal.aborted) {
      return;
    }
    ttsErrorMsg = '音频播放被浏览器拦截或解码失败';
  } catch (err: any) {
    if (requestId !== activeRequestId || controller.signal.aborted || err?.name === 'AbortError') {
      return;
    }
    ttsErrorMsg = err?.message || 'Edge Neural TTS 暂不可用';
  }

  if (requestId !== activeRequestId || controller.signal.aborted) return;

  // Tier 3: Seamless browser speechSynthesis fallback
  updateStatus({ lastError: ttsErrorMsg });
  await speakViaBrowserSynthesis(normalized, clampedRate, targetVoice, requestId);
}

// Fetch pronunciation IPA and real-human audio URLs (US & UK)
export async function fetchWordDetails(word: string): Promise<DictionaryData> {
  const cleanWord = word.trim().toLowerCase();
  if (!cleanWord) return {};
  if (cleanWord in dictionaryCache) {
    return dictionaryCache[cleanWord];
  }

  const inFlight = dictionaryInFlight.get(cleanWord);
  if (inFlight) return inFlight;

  const task = (async () => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`,
        { signal: controller.signal }
      );
      if (!res.ok) {
        throw new Error('Word not found');
      }
      const data = await res.json();
      if (data && data[0]) {
        const entry = data[0];
        const phonetic =
          entry.phonetic || entry.phonetics?.find((p: any) => p.text)?.text || '';

        const phoneticsList = Array.isArray(entry.phonetics) ? entry.phonetics : [];
        const usAudioObj = phoneticsList.find(
          (p: any) => typeof p.audio === 'string' && p.audio.includes('-us.mp3')
        );
        const ukAudioObj = phoneticsList.find(
          (p: any) => typeof p.audio === 'string' && p.audio.includes('-uk.mp3')
        );
        const anyAudioObj = phoneticsList.find(
          (p: any) => typeof p.audio === 'string' && p.audio.trim().length > 0
        );

        const usAudioUrl = usAudioObj?.audio || undefined;
        const ukAudioUrl = ukAudioObj?.audio || undefined;
        const audioUrl = usAudioUrl || ukAudioUrl || anyAudioObj?.audio || '';

        const result: DictionaryData = {
          phonetic,
          audioUrl,
          usAudioUrl,
          ukAudioUrl,
        };
        dictionaryCache[cleanWord] = result;
        return result;
      }
    } catch (err) {
      console.warn(`Failed to fetch dictionary details for "${word}":`, err);
    } finally {
      window.clearTimeout(timeoutId);
    }

    const result: DictionaryData = { phonetic: `/${cleanWord}/` };
    dictionaryCache[cleanWord] = result;
    return result;
  })().finally(() => {
    dictionaryInFlight.delete(cleanWord);
  });

  dictionaryInFlight.set(cleanWord, task);
  return task;
}
