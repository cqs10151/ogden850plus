import type { DailyLog, DailySettings, LevelChunkSizeSetting, TtsVoice } from '../types';

export const LEVEL_CHUNK_PRESETS: readonly number[] = [10, 15, 20, 30, 50];

export const DEFAULT_TTS_VOICE: TtsVoice = 'en-US-AriaNeural';

export const TTS_VOICE_OPTIONS: ReadonlyArray<{
  id: TtsVoice;
  label: string;
  accentLabel: string;
  sampleText: string;
}> = [
  {
    id: 'en-US-AriaNeural',
    label: '美音女声 Aria',
    accentLabel: 'US · 清晰温柔',
    sampleText: 'Learning a few words every day builds lasting confidence.',
  },
  {
    id: 'en-US-GuyNeural',
    label: '美音男声 Guy',
    accentLabel: 'US · 沉稳自然',
    sampleText: 'Learning a few words every day builds lasting confidence.',
  },
  {
    id: 'en-GB-SoniaNeural',
    label: '英音女声 Sonia',
    accentLabel: 'UK · 优雅标准',
    sampleText: 'Learning a few words every day builds lasting confidence.',
  },
  {
    id: 'en-GB-RyanNeural',
    label: '英音男声 Ryan',
    accentLabel: 'UK · 醇厚地道',
    sampleText: 'Learning a few words every day builds lasting confidence.',
  },
];

export const DEFAULT_DAILY_SETTINGS: DailySettings = {
  dailyNewWordGoal: 15,
  levelChunkSize: 'follow_daily',
  soundEnabled: true,
  stage4Mode: 'tiles',
  geminiModel: 'gemini-flash-latest',
  ttsVoice: DEFAULT_TTS_VOICE,
};

export function resolveLevelChunkSize(settings?: DailySettings): number {
  const raw = settings?.levelChunkSize;
  if (typeof raw === 'number' && LEVEL_CHUNK_PRESETS.includes(raw)) {
    return raw;
  }
  const goal = Number(settings?.dailyNewWordGoal);
  if (!isNaN(goal) && goal >= 1 && goal <= 200) {
    return Math.round(goal);
  }
  return 15;
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getEmptyDailyLog(dateKey: string): DailyLog {
  return {
    date: dateKey,
    newWordsCount: 0,
    reviewsCount: 0,
    readingDone: false,
    completed: false,
  };
}

export function getTodayLog(dailyLogs: Record<string, DailyLog>, now: Date = new Date()): DailyLog {
  const key = getLocalDateKey(now);
  return dailyLogs[key] || getEmptyDailyLog(key);
}

export function calculateStreak(
  dailyLogs: Record<string, DailyLog>,
  now: Date = new Date()
): number {
  const todayKey = getLocalDateKey(now);
  const todayCompleted = Boolean(dailyLogs[todayKey]?.completed);

  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (!todayCompleted) {
    // If today is not yet completed, check if yesterday's streak is active
    cursor.setDate(cursor.getDate() - 1);
  }

  for (let i = 0; i < 3650; i++) {
    const key = getLocalDateKey(cursor);
    if (dailyLogs[key]?.completed) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  return streak;
}

export interface HeatmapDay {
  date: string;
  label: string;
  newWordsCount: number;
  reviewsCount: number;
  readingDone: boolean;
  completed: boolean;
  isToday: boolean;
  level: 0 | 1 | 2 | 3; // 0: none, 1: light activity, 2: strong activity, 3: completed check-in
}

export function getLast30DaysHeatmap(
  dailyLogs: Record<string, DailyLog>,
  now: Date = new Date()
): HeatmapDay[] {
  const todayKey = getLocalDateKey(now);
  const days: HeatmapDay[] = [];

  for (let offset = 29; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = getLocalDateKey(d);
    const log = dailyLogs[key];
    const newWordsCount = log?.newWordsCount ?? 0;
    const reviewsCount = log?.reviewsCount ?? 0;
    const readingDone = Boolean(log?.readingDone);
    const completed = Boolean(log?.completed);

    let level: 0 | 1 | 2 | 3 = 0;
    if (completed) {
      level = 3;
    } else {
      const activityScore = newWordsCount + reviewsCount + (readingDone ? 5 : 0);
      if (activityScore >= 8) {
        level = 2;
      } else if (activityScore > 0) {
        level = 1;
      }
    }

    const month = d.getMonth() + 1;
    const dayNum = d.getDate();

    days.push({
      date: key,
      label: `${month}月${dayNum}日`,
      newWordsCount,
      reviewsCount,
      readingDone,
      completed,
      isToday: key === todayKey,
      level,
    });
  }

  return days;
}

export function sanitizeDailySettings(raw: unknown): DailySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DAILY_SETTINGS };
  const r = raw as Record<string, unknown>;
  const goal = Number(r.dailyNewWordGoal);
  const rawChunk = r.levelChunkSize;
  let levelChunkSize: LevelChunkSizeSetting = 'follow_daily';
  if (rawChunk !== 'follow_daily' && rawChunk !== undefined && rawChunk !== null) {
    const parsedChunk = Number(rawChunk);
    if (LEVEL_CHUNK_PRESETS.includes(parsedChunk)) {
      levelChunkSize = parsedChunk as LevelChunkSizeSetting;
    }
  }
  const soundEnabled = typeof r.soundEnabled === 'boolean' ? r.soundEnabled : true;
  const stage4Mode = r.stage4Mode === 'cloze' ? 'cloze' : 'tiles';
  const geminiModel =
    typeof r.geminiModel === 'string' && r.geminiModel.trim()
      ? r.geminiModel.trim()
      : 'gemini-flash-latest';
  const validVoice = TTS_VOICE_OPTIONS.some((v) => v.id === r.ttsVoice)
    ? (r.ttsVoice as TtsVoice)
    : DEFAULT_TTS_VOICE;
  return {
    dailyNewWordGoal: !isNaN(goal) && goal >= 1 && goal <= 200 ? Math.round(goal) : 15,
    levelChunkSize,
    soundEnabled,
    stage4Mode,
    geminiModel,
    ttsVoice: validVoice,
  };
}

export function sanitizeDailyLogs(raw: unknown): Record<string, DailyLog> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, DailyLog> = {};
  for (const [key, val] of Object.entries(raw as Record<string, any>)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && val && typeof val === 'object') {
      result[key] = {
        date: key,
        newWordsCount: Math.max(0, Number(val.newWordsCount ?? 0) || 0),
        reviewsCount: Math.max(0, Number(val.reviewsCount ?? 0) || 0),
        readingDone: Boolean(val.readingDone),
        completed: Boolean(val.completed),
      };
    }
  }
  return result;
}
