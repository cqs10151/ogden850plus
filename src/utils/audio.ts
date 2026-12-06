export interface DictionaryData {
  phonetic?: string;
  audioUrl?: string;
}

const dictionaryCache: Record<string, DictionaryData> = {};

// Speak text using Web Speech API (iOS Safari safe)
export function speak(text: string, rate: number = 0.95) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    console.warn('Speech synthesis not supported in this browser.');
    return;
  }

  const synth = window.speechSynthesis;
  // iOS Safari drops the next utterance if cancel() is called while idle
  if (synth.speaking || synth.pending) {
    synth.cancel();
  }

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  utterance.rate = rate;

  const voices = synth.getVoices ? synth.getVoices() : [];
  const usVoice =
    voices.find((v) => v.lang === 'en-US' && v.name.includes('Google')) ||
    voices.find((v) => v.lang.startsWith('en-US')) ||
    voices.find((v) => v.lang.startsWith('en'));
  if (usVoice) {
    utterance.voice = usVoice;
  }

  synth.speak(utterance);
}

// Fetch US pronunciation IPA and Audio url
export async function fetchWordDetails(word: string): Promise<DictionaryData> {
  const cleanWord = word.trim().toLowerCase();
  if (cleanWord in dictionaryCache) {
    return dictionaryCache[cleanWord];
  }

  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${cleanWord}`);
    if (!res.ok) {
      throw new Error('Word not found');
    }
    const data = await res.json();
    if (data && data[0]) {
      const entry = data[0];
      const phonetic =
        entry.phonetic || entry.phonetics?.find((p: any) => p.text)?.text || '';

      const audioObj =
        entry.phonetics?.find((p: any) => p.audio && p.audio.includes('-us.mp3')) ||
        entry.phonetics?.find((p: any) => p.audio);
      const audioUrl = audioObj ? audioObj.audio : '';

      const result: DictionaryData = { phonetic, audioUrl };
      dictionaryCache[cleanWord] = result;
      return result;
    }
  } catch (err) {
    console.warn(`Failed to fetch dictionary details for "${word}":`, err);
  }

  const result: DictionaryData = { phonetic: `/${cleanWord}/` };
  dictionaryCache[cleanWord] = result;
  return result;
}
