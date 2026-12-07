import type { State } from 'ts-fsrs';

export interface Word {
  id: number;
  word: string;
  phonetic?: string;
  def_zh: string;
  en_example: string;
  zh_example: string;
}

export type ShareScope = 'global' | 'private';

export interface CustomStage {
  id: string;
  stageNumber: number;
  title: string;
  subtitle?: string;
  words: Word[];
  progressIndex: number;
  createdAt: string;
  scope?: ShareScope;
  owner?: string;
}

export interface StoryParagraph {
  en: string;
  zh: string;
}

export interface ReadingArticle {
  id: string;
  title: string;
  titleCn?: string;
  source: 'ai-story' | 'custom';
  paragraphs: StoryParagraph[];
  targetWords: string[];
  createdAt: string;
  scope?: ShareScope;
  owner?: string;
}

export interface ReadingRecord extends ReadingArticle {
  completedAt: string;
  date: string; // YYYY-MM-DD
}

export interface SerializedFSRSCard {
  wordId: number;
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: State;
  last_review?: string | null;
}

export type Stage4Mode = 'tiles' | 'cloze';

export type TtsVoice =
  | 'en-US-AriaNeural'
  | 'en-US-GuyNeural'
  | 'en-GB-SoniaNeural'
  | 'en-GB-RyanNeural';

export type LevelChunkSizeSetting = 'follow_daily' | 10 | 15 | 20 | 30 | 50;

export interface DailySettings {
  dailyNewWordGoal: number;
  levelChunkSize?: LevelChunkSizeSetting;
  soundEnabled?: boolean;
  stage4Mode?: Stage4Mode;
  geminiModel?: string;
  ttsVoice?: TtsVoice;
}

export interface DailyLog {
  date: string; // YYYY-MM-DD (local date)
  newWordsCount: number;
  reviewsCount: number;
  readingDone: boolean;
  completed: boolean;
}

export interface UserProgress {
  username: string;
  progressIndex: number; // Index in Stage 1 words array
  notebook: number[];    // List of word IDs in the spelling notebook
  fsrsCards?: Record<number, SerializedFSRSCard>;
  dailySettings?: DailySettings;
  dailyLogs?: Record<string, DailyLog>;
  customStages?: CustomStage[];
  globalStageProgress?: Record<string, number>;
  readingWords?: Word[];
  readingHistory?: ReadingRecord[];
  customArticles?: ReadingArticle[];
  savedAiStories?: ReadingArticle[];
}

export type LearningStage = 1 | 2 | 3 | 4;

export type LearningMode = 'sequential' | 'stages' | 'reading' | 'notebook' | 'profile';

export interface AiEngineStatus {
  groqConfigured: boolean;
  deepseekConfigured: boolean;
  geminiConfigured: boolean;
  ecdictReady: boolean;
  ecdictWordCount?: number;
}
