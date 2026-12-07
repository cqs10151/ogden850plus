import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { WORDS } from './data/words';
import {
  Word,
  CustomStage,
  LearningStage,
  LearningMode,
  SerializedFSRSCard,
  DailySettings,
  DailyLog,
  ReadingArticle,
  ReadingRecord,
  ShareScope,
  StoryParagraph,
} from './types';
import Login from './components/Login';
import Header from './components/Header';
import WordStudy from './components/WordStudy';
import WordSpell from './components/WordSpell';
import SentenceStudy from './components/SentenceStudy';
import SentenceSpell from './components/SentenceSpell';
import FSRSReviewCard from './components/FSRSReviewCard';
import ProfileView, { type BackupRestoreStrategy } from './components/ProfileView';
import DailyCelebrationModal from './components/DailyCelebrationModal';
import StageMap from './components/StageMap';
import ImportWordbookModal from './components/ImportWordbookModal';
import ReadingView, { type AddReadingWordPayload } from './components/ReadingView';
import {
  Award,
  RefreshCw,
  Bookmark,
  CheckCircle2,
  BookOpen,
  Clock,
  Map as MapIcon,
  Check,
  Sparkles,
  Coffee,
  ArrowRight,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  createInitialFSRSCard,
  createMasteredFSRSCard,
  isCardDue,
  applyFSRSRating,
  sanitizeFSRSCards,
  formatInterval,
  Rating,
  type Grade,
} from './utils/fsrs';
import {
  DEFAULT_DAILY_SETTINGS,
  DEFAULT_TTS_VOICE,
  getLocalDateKey,
  getEmptyDailyLog,
  getTodayLog,
  calculateStreak,
  sanitizeDailySettings,
  sanitizeDailyLogs,
  resolveLevelChunkSize,
} from './utils/dailyLoop';
import { sanitizeCustomStages } from './utils/wordbookImport';
import { setPreferredTtsVoice, stopAllAudio } from './utils/audio';
import {
  playCorrectSound,
  playCycleCompleteSound,
  playDailyCelebrationSound,
} from './utils/sound';

interface LevelCompletionNotice {
  stageId: string;
  stageLabel: string;
  stageTitle: string;
  levelNum: number;
  levelWordCount: number;
  nextLevelNum: number;
  dailyGoalReachedToday: boolean;
  todayNewWordsCount: number;
  dailyNewWordGoal: number;
}

export default function App() {
  const [username, setUsername] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0); // Saved Stage 1 progressIndex
  const [notebook, setNotebook] = useState<number[]>([]);
  const [fsrsCards, setFsrsCards] = useState<Record<number, SerializedFSRSCard>>({});
  const [dailySettings, setDailySettings] = useState<DailySettings>(DEFAULT_DAILY_SETTINGS);
  const [dailyLogs, setDailyLogs] = useState<Record<string, DailyLog>>({});
  const [customStages, setCustomStages] = useState<CustomStage[]>([]);
  const [readingWords, setReadingWords] = useState<Word[]>([]);
  const [readingHistory, setReadingHistory] = useState<ReadingRecord[]>([]);
  const [customArticles, setCustomArticles] = useState<ReadingArticle[]>([]);
  const [savedAiStories, setSavedAiStories] = useState<ReadingArticle[]>([]);
  const [activeStageId, setActiveStageId] = useState<string>('stage-1');
  const [stageCursors, setStageCursors] = useState<Record<string, number>>({});
  const [stage, setStage] = useState<LearningStage>(1);
  const [mode, setMode] = useState<LearningMode>('sequential');
  const [isLoading, setIsLoading] = useState(false);
  const [hasFinishedAll, setHasFinishedAll] = useState(false);
  const [levelCompletionNotice, setLevelCompletionNotice] =
    useState<LevelCompletionNotice | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [confirmReset, setConfirmReset] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importDefaultTarget, setImportDefaultTarget] = useState<'stage-2' | 'new'>('stage-2');
  const [showDailyCelebration, setShowDailyCelebration] = useState(false);
  const [serverMinWordId, setServerMinWordId] = useState<number>(10001);

  const soundEnabled = dailySettings.soundEnabled ?? true;
  const stage4Mode = dailySettings.stage4Mode === 'cloze' ? 'cloze' : 'tiles';
  const levelChunkSize = resolveLevelChunkSize(dailySettings);

  // Word lookup map across Stage 1 (Ogden 850) + custom stages + reading-captured words
  const wordById = useMemo(() => {
    const map = new Map<number, Word>();
    for (const w of WORDS) {
      map.set(w.id, w);
    }
    for (const cs of customStages) {
      for (const w of cs.words) {
        map.set(w.id, w);
      }
    }
    for (const rw of readingWords) {
      map.set(rw.id, rw);
    }
    return map;
  }, [customStages, readingWords]);

  const nextCustomWordId = useMemo(() => {
    let maxId = Math.max(10000, serverMinWordId - 1);
    for (const cs of customStages) {
      for (const w of cs.words) {
        if (w.id > maxId) maxId = w.id;
      }
    }
    for (const rw of readingWords) {
      if (rw.id > maxId) maxId = rw.id;
    }
    return maxId + 1;
  }, [customStages, readingWords, serverMinWordId]);

  // Periodic timer so short-term FSRS cards (e.g. 1 minute) become due automatically
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const sanitizeNotebook = (ids: any[]) => {
    const clean = (ids || [])
      .map((id) => (typeof id === 'string' ? parseInt(id, 10) : Number(id)))
      .filter((id) => !isNaN(id) && id > 0);
    return Array.from(new Set(clean));
  };

  const safeJsonParse = <T,>(raw: string | null, fallback: T): T => {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  };

  // Keep global audio engine in sync with user's preferred accent/voice
  useEffect(() => {
    setPreferredTtsVoice(dailySettings.ttsVoice || DEFAULT_TTS_VOICE);
  }, [dailySettings.ttsVoice]);

  const stopAllSpeech = () => {
    stopAllAudio();
  };

  // Sync state with server and backup to localStorage
  const syncProgress = useCallback(
    async (payload: {
      targetUsername?: string;
      progressIndex: number;
      notebook: number[];
      fsrsCards: Record<number, SerializedFSRSCard>;
      dailySettings: DailySettings;
      dailyLogs: Record<string, DailyLog>;
      customStages: CustomStage[];
      readingWords?: Word[];
      readingHistory?: ReadingRecord[];
      customArticles?: ReadingArticle[];
      savedAiStories?: ReadingArticle[];
    }) => {
      const user = payload.targetUsername || username;
      if (!user) return;

      const finalReadingWords = payload.readingWords ?? readingWords;
      const finalReadingHistory = payload.readingHistory ?? readingHistory;
      const finalCustomArticles = payload.customArticles ?? customArticles;
      const finalSavedAiStories = payload.savedAiStories ?? savedAiStories;

      localStorage.setItem(`vocab_progress_${user}`, payload.progressIndex.toString());
      localStorage.setItem(`vocab_notebook_${user}`, JSON.stringify(payload.notebook));
      localStorage.setItem(`vocab_fsrs_${user}`, JSON.stringify(payload.fsrsCards));
      localStorage.setItem(`vocab_settings_${user}`, JSON.stringify(payload.dailySettings));
      localStorage.setItem(`vocab_daily_${user}`, JSON.stringify(payload.dailyLogs));
      localStorage.setItem(`vocab_stages_${user}`, JSON.stringify(payload.customStages));
      localStorage.setItem(`vocab_reading_words_${user}`, JSON.stringify(finalReadingWords));
      localStorage.setItem(`vocab_reading_history_${user}`, JSON.stringify(finalReadingHistory));
      localStorage.setItem(`vocab_custom_articles_${user}`, JSON.stringify(finalCustomArticles));
      localStorage.setItem(`vocab_ai_stories_${user}`, JSON.stringify(finalSavedAiStories));

      try {
        await fetch('/api/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: user,
            progressIndex: payload.progressIndex,
            notebook: payload.notebook,
            fsrsCards: payload.fsrsCards,
            dailySettings: payload.dailySettings,
            dailyLogs: payload.dailyLogs,
            customStages: payload.customStages,
            readingWords: finalReadingWords,
            readingHistory: finalReadingHistory,
            customArticles: finalCustomArticles,
            savedAiStories: finalSavedAiStories,
          }),
        });
      } catch (err) {
        console.warn('Background saving to server failed, progress stored locally in cache.', err);
      }
    },
    [username, readingWords, readingHistory, customArticles, savedAiStories]
  );

  // Auto-login from localStorage if available
  useEffect(() => {
    const cachedUser = localStorage.getItem('vocab_user');
    if (cachedUser) {
      handleLogin(cachedUser);
    }
  }, []);

  const sanitizeReadingArticles = (raw: unknown, fallbackSource: 'ai-story' | 'custom'): ReadingArticle[] => {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((a: any) => a && typeof a.id === 'string' && Array.isArray(a.paragraphs))
      .map((a: any) => ({
        id: String(a.id),
        title: String(a.title || 'Untitled'),
        titleCn: typeof a.titleCn === 'string' ? a.titleCn : undefined,
        source: a.source === 'custom' || a.source === 'ai-story' ? a.source : fallbackSource,
        paragraphs: a.paragraphs
          .filter((p: any) => p && typeof p.en === 'string')
          .map((p: any) => ({ en: String(p.en), zh: String(p.zh || '') })),
        targetWords: Array.isArray(a.targetWords) ? a.targetWords.map(String) : [],
        createdAt: typeof a.createdAt === 'string' ? a.createdAt : new Date().toISOString(),
        scope: a.scope === 'private' ? 'private' : 'global',
        owner: typeof a.owner === 'string' && a.owner.trim() ? a.owner.trim() : undefined,
      }));
  };

  const applyLoadedUserData = (
    loadedUsername: string,
    rawProgressIndex: number,
    rawNotebook: any[],
    rawFsrsCards: unknown,
    rawDailySettings: unknown,
    rawDailyLogs: unknown,
    rawCustomStages: unknown,
    rawReadingWords: unknown,
    rawReadingHistory: unknown,
    rawCustomArticles: unknown,
    rawSavedAiStories: unknown
  ) => {
    const cleanNotebook = sanitizeNotebook(rawNotebook);
    const cleanCards = sanitizeFSRSCards(rawFsrsCards);
    const cleanSettings = sanitizeDailySettings(rawDailySettings);
    const cleanLogs = sanitizeDailyLogs(rawDailyLogs);
    const cleanStages = sanitizeCustomStages(rawCustomStages);
    const cleanReadingWords: Word[] = Array.isArray(rawReadingWords)
      ? rawReadingWords.filter((w: any) => w && typeof w.id === 'number' && typeof w.word === 'string')
      : [];
    const cleanReadingHistory: ReadingRecord[] = Array.isArray(rawReadingHistory)
      ? rawReadingHistory.filter((r: any) => r && typeof r.id === 'string' && Array.isArray(r.paragraphs))
      : [];
    const cleanCustomArticles = sanitizeReadingArticles(rawCustomArticles, 'custom');
    const cleanSavedAiStories = sanitizeReadingArticles(rawSavedAiStories, 'ai-story');

    // Migrate legacy notebook words into FSRS cards if they do not have one yet
    let migrated = false;
    const now = new Date();
    for (const id of cleanNotebook) {
      if (!cleanCards[id]) {
        cleanCards[id] = createInitialFSRSCard(id, now);
        migrated = true;
      }
    }

    const safeIndex = Math.max(0, Number(rawProgressIndex) || 0);
    const initialCursors: Record<string, number> = { 'stage-1': safeIndex };
    for (const cs of cleanStages) {
      initialCursors[cs.id] = cs.progressIndex;
    }

    stopAllSpeech();
    setUsername(loadedUsername);
    setCurrentIndex(safeIndex);
    setHasFinishedAll(safeIndex >= WORDS.length);
    setNotebook(cleanNotebook);
    setFsrsCards(cleanCards);
    setDailySettings(cleanSettings);
    setDailyLogs(cleanLogs);
    setCustomStages(cleanStages);
    setReadingWords(cleanReadingWords);
    setReadingHistory(cleanReadingHistory);
    setCustomArticles(cleanCustomArticles);
    setSavedAiStories(cleanSavedAiStories);
    setActiveStageId('stage-1');
    setStageCursors(initialCursors);
    setStage(1);
    setMode('sequential');
    setLevelCompletionNotice(null);
    setConfirmReset(false);
    setImportModalOpen(false);
    setShowDailyCelebration(false);
    setNowTick(Date.now());
    localStorage.setItem('vocab_user', loadedUsername);

    if (migrated) {
      syncProgress({
        targetUsername: loadedUsername,
        progressIndex: safeIndex,
        notebook: cleanNotebook,
        fsrsCards: cleanCards,
        dailySettings: cleanSettings,
        dailyLogs: cleanLogs,
        customStages: cleanStages,
        readingWords: cleanReadingWords,
        readingHistory: cleanReadingHistory,
        customArticles: cleanCustomArticles,
        savedAiStories: cleanSavedAiStories,
      });
    }
  };

  const handleLogin = async (inputUsername: string) => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: inputUsername }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.suggestedNextWordId === 'number') {
          setServerMinWordId(data.suggestedNextWordId);
        }
        applyLoadedUserData(
          data.username,
          data.progressIndex || 0,
          data.notebook || [],
          data.fsrsCards,
          data.dailySettings,
          data.dailyLogs,
          data.customStages,
          data.readingWords,
          data.readingHistory,
          data.customArticles,
          data.savedAiStories
        );
      } else {
        throw new Error('Login response not ok');
      }
    } catch (err) {
      console.warn('Network error logging in, falling back to local storage database', err);
      const localProgress = localStorage.getItem(`vocab_progress_${inputUsername}`);
      const localNotebook = localStorage.getItem(`vocab_notebook_${inputUsername}`);
      const localFsrs = localStorage.getItem(`vocab_fsrs_${inputUsername}`);
      const localSettings = localStorage.getItem(`vocab_settings_${inputUsername}`);
      const localDaily = localStorage.getItem(`vocab_daily_${inputUsername}`);
      const localStages = localStorage.getItem(`vocab_stages_${inputUsername}`);
      const localReadingWords = localStorage.getItem(`vocab_reading_words_${inputUsername}`);
      const localReadingHistory = localStorage.getItem(`vocab_reading_history_${inputUsername}`);
      const localCustomArticles = localStorage.getItem(`vocab_custom_articles_${inputUsername}`);
      const localAiStories = localStorage.getItem(`vocab_ai_stories_${inputUsername}`);

      applyLoadedUserData(
        inputUsername,
        localProgress ? parseInt(localProgress, 10) || 0 : 0,
        safeJsonParse(localNotebook, []),
        safeJsonParse(localFsrs, {}),
        safeJsonParse(localSettings, DEFAULT_DAILY_SETTINGS),
        safeJsonParse(localDaily, {}),
        safeJsonParse(localStages, []),
        safeJsonParse(localReadingWords, []),
        safeJsonParse(localReadingHistory, []),
        safeJsonParse(localCustomArticles, []),
        safeJsonParse(localAiStories, [])
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogout = () => {
    stopAllSpeech();
    localStorage.removeItem('vocab_user');
    setUsername(null);
    setCurrentIndex(0);
    setNotebook([]);
    setFsrsCards({});
    setDailySettings(DEFAULT_DAILY_SETTINGS);
    setDailyLogs({});
    setCustomStages([]);
    setReadingWords([]);
    setReadingHistory([]);
    setCustomArticles([]);
    setSavedAiStories([]);
    setActiveStageId('stage-1');
    setStageCursors({});
    setServerMinWordId(10001);
    setStage(1);
    setMode('sequential');
    setHasFinishedAll(false);
    setLevelCompletionNotice(null);
    setConfirmReset(false);
    setImportModalOpen(false);
    setShowDailyCelebration(false);
  };

  const addToNotebook = (wordId: number) => {
    const cleanId = Number(wordId);
    if (!notebook.includes(cleanId)) {
      const updatedNotebook = [...notebook, cleanId];
      setNotebook(updatedNotebook);
      syncProgress({
        progressIndex: currentIndex,
        notebook: updatedNotebook,
        fsrsCards,
        dailySettings,
        dailyLogs,
        customStages,
      });
    }
  };

  const removeFromNotebook = (wordId: number) => {
    const cleanId = Number(wordId);
    const updatedNotebook = notebook.filter((id) => id !== cleanId);
    setNotebook(updatedNotebook);
    syncProgress({
      progressIndex: currentIndex,
      notebook: updatedNotebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
    });
  };

  // Compute due FSRS cards (due <= now), sorted earliest due first
  const dueReviewItems = useMemo(() => {
    const now = new Date(nowTick);
    const allCards = Object.values(fsrsCards) as SerializedFSRSCard[];
    return allCards
      .filter((card) => isCardDue(card, now))
      .sort((a, b) => new Date(a.due).getTime() - new Date(b.due).getTime())
      .map((card) => {
        const word = wordById.get(card.wordId);
        return word ? { card, word } : null;
      })
      .filter((item): item is { card: SerializedFSRSCard; word: Word } => item !== null);
  }, [fsrsCards, nowTick, wordById]);

  // Earliest upcoming card when no cards are currently due
  const nextUpcomingCard = useMemo(() => {
    const nowMs = nowTick;
    let earliest: SerializedFSRSCard | null = null;
    const allCards = Object.values(fsrsCards) as SerializedFSRSCard[];
    for (const card of allCards) {
      const dueMs = new Date(card.due).getTime();
      if (dueMs > nowMs) {
        if (!earliest || dueMs < new Date(earliest.due).getTime()) {
          earliest = card;
        }
      }
    }
    return earliest;
  }, [fsrsCards, nowTick]);

  // Active stage words & cursor resolution
  const activeCustomStage = useMemo(() => {
    if (activeStageId === 'stage-1') return null;
    return customStages.find((s) => s.id === activeStageId) || null;
  }, [activeStageId, customStages]);

  const activeStageWords = activeCustomStage ? activeCustomStage.words : WORDS;
  const activeStageCursor =
    stageCursors[activeStageId] ??
    (activeCustomStage ? activeCustomStage.progressIndex : currentIndex);
  const activeStageLabel = activeCustomStage
    ? `Stage ${activeCustomStage.stageNumber}`
    : 'Stage 1';
  const activeStageTitle = activeCustomStage
    ? activeCustomStage.title
    : 'Ogden 850 核心词';

  const currentSequentialWord: Word | null =
    activeStageCursor < activeStageWords.length ? activeStageWords[activeStageCursor] : null;
  const activeReviewItem = dueReviewItems.length > 0 ? dueReviewItems[0] : null;

  const handleNextStage = () => {
    setStage((prev) => (prev < 4 ? ((prev + 1) as LearningStage) : 1));
  };

  // Stage 4 finished in sequential learning: initialize FSRS card + update daily new word goal
  const handleFinishCycle = () => {
    setStage(1);
    if (mode !== 'sequential' || !currentSequentialWord) return;

    const now = new Date();
    const wordId = currentSequentialWord.id;

    // 1. Initialize FSRS card if not yet in FSRS library
    const nextFsrsCards: Record<number, SerializedFSRSCard> = { ...fsrsCards };
    if (!nextFsrsCards[wordId]) {
      nextFsrsCards[wordId] = createInitialFSRSCard(wordId, now);
    }

    // 2. Update today's daily log
    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const nextNewWordsCount = prevLog.newWordsCount + 1;
    const dueAfter = (Object.values(nextFsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;

    const updatedTodayLog: DailyLog = {
      ...prevLog,
      newWordsCount: nextNewWordsCount,
      completed:
        prevLog.completed ||
        (dueAfter === 0 &&
          nextNewWordsCount >= dailySettings.dailyNewWordGoal &&
          prevLog.readingDone),
    };

    const nextDailyLogs = { ...dailyLogs, [todayKey]: updatedTodayLog };

    // 3. Advance sequential cursor & saved stage progress
    const completedLevelIdx = Math.floor(activeStageCursor / levelChunkSize);
    const levelStart = completedLevelIdx * levelChunkSize;
    const levelEnd = Math.min((completedLevelIdx + 1) * levelChunkSize, activeStageWords.length);

    const nextCursor = activeStageCursor + 1;
    const nextCursors = { ...stageCursors, [activeStageId]: nextCursor };
    setStageCursors(nextCursors);

    let nextProgressIndex = currentIndex;
    let nextCustomStages = customStages;

    if (activeStageId === 'stage-1') {
      nextProgressIndex = Math.max(currentIndex, nextCursor);
      setCurrentIndex(nextProgressIndex);
      if (nextCursor >= WORDS.length) {
        setHasFinishedAll(true);
      }
    } else if (activeCustomStage) {
      nextCustomStages = customStages.map((cs) =>
        cs.id === activeCustomStage.id
          ? { ...cs, progressIndex: Math.max(cs.progressIndex, nextCursor) }
          : cs
      );
      setCustomStages(nextCustomStages);
      if (nextCursor >= activeCustomStage.words.length) {
        setHasFinishedAll(true);
      }
    }

    if (nextCursor === levelEnd && nextCursor < activeStageWords.length) {
      const safeGoal = Math.max(1, dailySettings.dailyNewWordGoal);
      setLevelCompletionNotice({
        stageId: activeStageId,
        stageLabel: activeStageLabel,
        stageTitle: activeStageTitle,
        levelNum: completedLevelIdx + 1,
        levelWordCount: levelEnd - levelStart,
        nextLevelNum: completedLevelIdx + 2,
        dailyGoalReachedToday: nextNewWordsCount >= safeGoal,
        todayNewWordsCount: nextNewWordsCount,
        dailyNewWordGoal: safeGoal,
      });
    } else {
      setLevelCompletionNotice(null);
    }

    setFsrsCards(nextFsrsCards);
    setDailyLogs(nextDailyLogs);
    setNowTick(now.getTime());

    if (!prevLog.completed && updatedTodayLog.completed) {
      playDailyCelebrationSound(soundEnabled);
      setShowDailyCelebration(true);
    } else {
      playCycleCompleteSound(soundEnabled);
    }

    syncProgress({
      progressIndex: nextProgressIndex,
      notebook,
      fsrsCards: nextFsrsCards,
      dailySettings,
      dailyLogs: nextDailyLogs,
      customStages: nextCustomStages,
    });
  };

  // Stage 1 quick skip for already-known words: set long-interval mastered FSRS state & advance
  const handleSkipKnownWord = () => {
    setStage(1);
    if (mode !== 'sequential' || !currentSequentialWord) return;

    const now = new Date();
    const wordId = currentSequentialWord.id;

    const nextFsrsCards: Record<number, SerializedFSRSCard> = {
      ...fsrsCards,
      [wordId]: createMasteredFSRSCard(wordId, now),
    };
    const nextNotebook = notebook.filter((id) => id !== wordId);

    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const nextNewWordsCount = prevLog.newWordsCount + 1;
    const dueAfter = (Object.values(nextFsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;

    const updatedTodayLog: DailyLog = {
      ...prevLog,
      newWordsCount: nextNewWordsCount,
      completed:
        prevLog.completed ||
        (dueAfter === 0 &&
          nextNewWordsCount >= dailySettings.dailyNewWordGoal &&
          prevLog.readingDone),
    };
    const nextDailyLogs = { ...dailyLogs, [todayKey]: updatedTodayLog };

    const completedLevelIdx = Math.floor(activeStageCursor / levelChunkSize);
    const levelStart = completedLevelIdx * levelChunkSize;
    const levelEnd = Math.min((completedLevelIdx + 1) * levelChunkSize, activeStageWords.length);

    const nextCursor = activeStageCursor + 1;
    const nextCursors = { ...stageCursors, [activeStageId]: nextCursor };
    setStageCursors(nextCursors);

    let nextProgressIndex = currentIndex;
    let nextCustomStages = customStages;

    if (activeStageId === 'stage-1') {
      nextProgressIndex = Math.max(currentIndex, nextCursor);
      setCurrentIndex(nextProgressIndex);
      if (nextCursor >= WORDS.length) {
        setHasFinishedAll(true);
      }
    } else if (activeCustomStage) {
      nextCustomStages = customStages.map((cs) =>
        cs.id === activeCustomStage.id
          ? { ...cs, progressIndex: Math.max(cs.progressIndex, nextCursor) }
          : cs
      );
      setCustomStages(nextCustomStages);
      if (nextCursor >= activeCustomStage.words.length) {
        setHasFinishedAll(true);
      }
    }

    if (nextCursor === levelEnd && nextCursor < activeStageWords.length) {
      const safeGoal = Math.max(1, dailySettings.dailyNewWordGoal);
      setLevelCompletionNotice({
        stageId: activeStageId,
        stageLabel: activeStageLabel,
        stageTitle: activeStageTitle,
        levelNum: completedLevelIdx + 1,
        levelWordCount: levelEnd - levelStart,
        nextLevelNum: completedLevelIdx + 2,
        dailyGoalReachedToday: nextNewWordsCount >= safeGoal,
        todayNewWordsCount: nextNewWordsCount,
        dailyNewWordGoal: safeGoal,
      });
    } else {
      setLevelCompletionNotice(null);
    }

    setNotebook(nextNotebook);
    setFsrsCards(nextFsrsCards);
    setDailyLogs(nextDailyLogs);
    setNowTick(now.getTime());

    if (!prevLog.completed && updatedTodayLog.completed) {
      playDailyCelebrationSound(soundEnabled);
      setShowDailyCelebration(true);
    } else {
      playCorrectSound(soundEnabled);
    }

    syncProgress({
      progressIndex: nextProgressIndex,
      notebook: nextNotebook,
      fsrsCards: nextFsrsCards,
      dailySettings,
      dailyLogs: nextDailyLogs,
      customStages: nextCustomStages,
    });
  };

  // FSRS Review rating handler (unchanged)
  const handleRateFSRSCard = (wordId: number, grade: Grade) => {
    const existing = fsrsCards[wordId];
    if (!existing) return;

    const now = new Date();
    const updatedCard = applyFSRSRating(existing, grade, now);
    const nextFsrsCards = { ...fsrsCards, [wordId]: updatedCard };

    const dueAfter = (Object.values(nextFsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;
    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const nextReviewsCount = prevLog.reviewsCount + 1;

    const updatedTodayLog: DailyLog = {
      ...prevLog,
      reviewsCount: nextReviewsCount,
      completed:
        prevLog.completed ||
        (dueAfter === 0 &&
          prevLog.newWordsCount >= dailySettings.dailyNewWordGoal &&
          prevLog.readingDone),
    };
    const nextDailyLogs = { ...dailyLogs, [todayKey]: updatedTodayLog };

    setFsrsCards(nextFsrsCards);
    setDailyLogs(nextDailyLogs);
    setNowTick(now.getTime());

    if (!prevLog.completed && updatedTodayLog.completed) {
      playDailyCelebrationSound(soundEnabled);
      setShowDailyCelebration(true);
    } else if (grade !== Rating.Again) {
      playCorrectSound(soundEnabled);
    }

    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards: nextFsrsCards,
      dailySettings,
      dailyLogs: nextDailyLogs,
      customStages,
    });
  };

  const handleUpdateSettings = (patch: Partial<DailySettings>) => {
    const now = new Date();
    const nextSettings: DailySettings = {
      ...dailySettings,
      ...patch,
    };
    const newGoal = nextSettings.dailyNewWordGoal;
    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const dueNow = (Object.values(fsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;

    const isCompleted =
      dueNow === 0 && prevLog.newWordsCount >= newGoal && prevLog.readingDone;

    const updatedTodayLog: DailyLog = {
      ...prevLog,
      completed:
        newGoal > dailySettings.dailyNewWordGoal
          ? isCompleted
          : prevLog.completed || isCompleted,
    };

    const nextDailyLogs = {
      ...dailyLogs,
      [todayKey]: updatedTodayLog,
    };

    setDailySettings(nextSettings);
    setDailyLogs(nextDailyLogs);

    if (!prevLog.completed && updatedTodayLog.completed) {
      playDailyCelebrationSound(nextSettings.soundEnabled ?? true);
      setShowDailyCelebration(true);
    }

    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings: nextSettings,
      dailyLogs: nextDailyLogs,
      customStages,
    });
  };

  const handleToggleReading = () => {
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const nextReadingDone = !prevLog.readingDone;
    const dueNow = (Object.values(fsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;

    const nextCompleted =
      nextReadingDone &&
      dueNow === 0 &&
      prevLog.newWordsCount >= dailySettings.dailyNewWordGoal;

    const updatedTodayLog: DailyLog = {
      ...prevLog,
      readingDone: nextReadingDone,
      completed: nextReadingDone ? prevLog.completed || nextCompleted : false,
    };

    const nextDailyLogs = {
      ...dailyLogs,
      [todayKey]: updatedTodayLog,
    };

    setDailyLogs(nextDailyLogs);

    if (!prevLog.completed && updatedTodayLog.completed) {
      playDailyCelebrationSound(soundEnabled);
      setShowDailyCelebration(true);
    } else if (nextReadingDone) {
      playCorrectSound(soundEnabled);
    }

    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs: nextDailyLogs,
      customStages,
    });
  };

  const handleSwitchMode = (nextMode: LearningMode) => {
    stopAllAudio();
    setNowTick(Date.now());
    setLevelCompletionNotice(null);
    setMode(nextMode);
  };

  // Add clicked word + sentence from ReadingView into FSRS review queue
  const handleAddWordToFSRS = (payload: AddReadingWordPayload): boolean => {
    const cleanWordText = payload.word.trim();
    if (!cleanWordText) return false;

    const now = new Date();
    const normalized = cleanWordText.toLowerCase();

    // Check if this word already exists in Stage 1, customStages, or readingWords
    let existingWord: Word | undefined;
    for (const w of wordById.values()) {
      if (w.word.trim().toLowerCase() === normalized) {
        existingWord = w;
        break;
      }
    }

    let targetWordId: number;
    let nextReadingWords = readingWords;

    if (existingWord) {
      targetWordId = existingWord.id;
      // If it came from readingWords, refresh its context sentence
      if (readingWords.some((rw) => rw.id === existingWord!.id)) {
        nextReadingWords = readingWords.map((rw) =>
          rw.id === existingWord!.id
            ? {
                ...rw,
                phonetic: payload.phonetic || rw.phonetic,
                def_zh: payload.meaning || rw.def_zh,
                en_example: payload.sentence || rw.en_example,
                zh_example: payload.sentenceCn || rw.zh_example,
              }
            : rw
        );
      }
    } else {
      targetWordId = nextCustomWordId;
      const newReadingWord: Word = {
        id: targetWordId,
        word: cleanWordText,
        phonetic: payload.phonetic,
        def_zh: payload.meaning,
        en_example: payload.sentence,
        zh_example: payload.sentenceCn,
      };
      nextReadingWords = [...readingWords, newReadingWord];
    }

    const nextFsrsCards: Record<number, SerializedFSRSCard> = { ...fsrsCards };
    if (!nextFsrsCards[targetWordId]) {
      nextFsrsCards[targetWordId] = createInitialFSRSCard(targetWordId, now);
    } else {
      // Make card due now so user immediately finds it in FSRS Review queue
      nextFsrsCards[targetWordId] = {
        ...nextFsrsCards[targetWordId],
        due: now.toISOString(),
      };
    }

    setReadingWords(nextReadingWords);
    setFsrsCards(nextFsrsCards);
    setNowTick(now.getTime());

    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards: nextFsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      readingWords: nextReadingWords,
      readingHistory,
    });

    return true;
  };

  // Complete reading from ReadingView: check off daily reading goal & archive article
  const handleCompleteReading = (article: ReadingArticle) => {
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const prevLog = dailyLogs[todayKey] || getEmptyDailyLog(todayKey);
    const dueNow = (Object.values(fsrsCards) as SerializedFSRSCard[]).filter((c) =>
      isCardDue(c, now)
    ).length;

    const nextCompleted =
      prevLog.completed ||
      (dueNow === 0 && prevLog.newWordsCount >= dailySettings.dailyNewWordGoal);

    const nextDailyLogs = {
      ...dailyLogs,
      [todayKey]: {
        ...prevLog,
        readingDone: true,
        completed: nextCompleted,
      },
    };

    const newRecord: ReadingRecord = {
      ...article,
      completedAt: now.toISOString(),
      date: todayKey,
    };

    const nextHistory = [
      newRecord,
      ...readingHistory.filter((r) => !(r.id === article.id && r.date === todayKey)),
    ].slice(0, 100);

    setDailyLogs(nextDailyLogs);
    setReadingHistory(nextHistory);

    if (!prevLog.completed && nextCompleted) {
      playDailyCelebrationSound(soundEnabled);
      setShowDailyCelebration(true);
    } else {
      playCycleCompleteSound(soundEnabled);
    }

    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs: nextDailyLogs,
      customStages,
      readingWords,
      readingHistory: nextHistory,
    });
  };

  const applyServerUserSlices = useCallback(
    (serverUser: any) => {
      if (!serverUser || !username) return;
      if (typeof serverUser.suggestedNextWordId === 'number') {
        setServerMinWordId(serverUser.suggestedNextWordId);
      }
      if (Array.isArray(serverUser.customStages)) {
        const cleanStages = sanitizeCustomStages(serverUser.customStages);
        setCustomStages(cleanStages);
        localStorage.setItem(`vocab_stages_${username}`, JSON.stringify(cleanStages));
        setStageCursors((prev) => {
          const next = { ...prev };
          for (const cs of cleanStages) {
            next[cs.id] = cs.progressIndex;
          }
          return next;
        });
      }
      if (Array.isArray(serverUser.customArticles)) {
        const cleanArticles = sanitizeReadingArticles(serverUser.customArticles, 'custom');
        setCustomArticles(cleanArticles);
        localStorage.setItem(`vocab_custom_articles_${username}`, JSON.stringify(cleanArticles));
      }
      if (Array.isArray(serverUser.savedAiStories)) {
        const cleanStories = sanitizeReadingArticles(serverUser.savedAiStories, 'ai-story');
        setSavedAiStories(cleanStories);
        localStorage.setItem(`vocab_ai_stories_${username}`, JSON.stringify(cleanStories));
      }
    },
    [username]
  );

  const handleSaveCustomArticle = async (article: ReadingArticle) => {
    const normalizedArticle: ReadingArticle = {
      ...article,
      scope: article.scope === 'private' ? 'private' : 'global',
      owner: article.owner || username || undefined,
    };
    const nextArticles = [
      normalizedArticle,
      ...customArticles.filter((a) => a.id !== normalizedArticle.id),
    ].slice(0, 120);
    setCustomArticles(nextArticles);
    if (username) {
      localStorage.setItem(`vocab_custom_articles_${username}`, JSON.stringify(nextArticles));
      try {
        const res = await fetch('/api/articles/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, article: normalizedArticle }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fall through to offline backup
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      customArticles: nextArticles,
    });
  };

  const handleToggleCustomArticleScope = async (articleId: string, scope: ShareScope) => {
    const nextArticles = customArticles.map((a) =>
      a.id === articleId ? { ...a, scope } : a
    );
    setCustomArticles(nextArticles);
    if (username) {
      localStorage.setItem(`vocab_custom_articles_${username}`, JSON.stringify(nextArticles));
      try {
        const res = await fetch('/api/articles/scope', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, articleId, scope }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      customArticles: nextArticles,
    });
  };

  const handleDeleteCustomArticle = async (articleId: string) => {
    const nextArticles = customArticles.filter((a) => a.id !== articleId);
    setCustomArticles(nextArticles);
    if (username) {
      localStorage.setItem(`vocab_custom_articles_${username}`, JSON.stringify(nextArticles));
      try {
        const res = await fetch('/api/articles/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, articleId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      customArticles: nextArticles,
    });
  };

  const handleSaveAiStory = async (article: ReadingArticle) => {
    const normalizedStory: ReadingArticle = {
      ...article,
      source: 'ai-story',
      scope: article.scope === 'private' ? 'private' : 'global',
      owner: article.owner || username || undefined,
    };
    const nextStories = [
      normalizedStory,
      ...savedAiStories.filter((s) => s.id !== normalizedStory.id),
    ].slice(0, 100);
    setSavedAiStories(nextStories);
    if (username) {
      localStorage.setItem(`vocab_ai_stories_${username}`, JSON.stringify(nextStories));
      try {
        const res = await fetch('/api/ai-stories/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, story: normalizedStory }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      savedAiStories: nextStories,
    });
  };

  const handleToggleAiStoryScope = async (storyId: string, scope: ShareScope) => {
    const nextStories = savedAiStories.map((s) =>
      s.id === storyId ? { ...s, scope } : s
    );
    setSavedAiStories(nextStories);
    if (username) {
      localStorage.setItem(`vocab_ai_stories_${username}`, JSON.stringify(nextStories));
      try {
        const res = await fetch('/api/ai-stories/scope', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, storyId, scope }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      savedAiStories: nextStories,
    });
  };

  const handleDeleteAiStory = async (articleId: string) => {
    const nextStories = savedAiStories.filter((s) => s.id !== articleId);
    setSavedAiStories(nextStories);
    if (username) {
      localStorage.setItem(`vocab_ai_stories_${username}`, JSON.stringify(nextStories));
      try {
        const res = await fetch('/api/ai-stories/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, storyId: articleId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      savedAiStories: nextStories,
    });
  };

  const handleDeleteReadingHistory = (recordId: string, date: string) => {
    const nextHistory = readingHistory.filter((r) => !(r.id === recordId && r.date === date));
    setReadingHistory(nextHistory);
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      readingHistory: nextHistory,
    });
  };

  const handleApplyTranslatedArticle = ({
    articleId,
    titleCn,
    paragraphs,
    serverUser,
  }: {
    articleId: string;
    titleCn: string;
    paragraphs: StoryParagraph[];
    serverUser?: any;
  }) => {
    if (serverUser) {
      applyServerUserSlices(serverUser);
    } else {
      setCustomArticles((prev) => {
        let changed = false;
        const next = prev.map((art) => {
          if (art.id === articleId) {
            changed = true;
            return { ...art, titleCn: titleCn || art.titleCn, paragraphs };
          }
          return art;
        });
        if (changed && username) {
          localStorage.setItem(`vocab_custom_articles_${username}`, JSON.stringify(next));
        }
        return changed ? next : prev;
      });
    }

    setReadingHistory((prev) => {
      let changed = false;
      const next = prev.map((rec) => {
        if (rec.id === articleId) {
          changed = true;
          return { ...rec, titleCn: titleCn || rec.titleCn, paragraphs };
        }
        return rec;
      });
      if (changed && username) {
        localStorage.setItem(`vocab_reading_history_${username}`, JSON.stringify(next));
      }
      return changed ? next : prev;
    });
  };

  // Stage Map handlers
  const handleSelectLevel = (targetStageId: string, startWordIndex: number) => {
    setActiveStageId(targetStageId);
    setStageCursors((prev) => ({ ...prev, [targetStageId]: startWordIndex }));
    setStage(1);
    setHasFinishedAll(false);
    setLevelCompletionNotice(null);
    setMode('sequential');
    setNowTick(Date.now());
  };

  const handleOpenImportModal = (defaultTarget: 'stage-2' | 'new') => {
    setImportDefaultTarget(defaultTarget);
    setImportModalOpen(true);
  };

  const handleConfirmImport = async ({
    targetMode,
    newStageTitle,
    importedWords,
    scope,
  }: {
    targetMode: 'stage-2' | 'new';
    newStageTitle: string;
    importedWords: Word[];
    scope: ShareScope;
  }): Promise<string> => {
    if (username) {
      try {
        const res = await fetch('/api/stages/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username,
            targetMode,
            newStageTitle,
            importedWords,
            scope,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || '导入词书失败，请稍后重试。');
        }
        if (data?.user) {
          applyServerUserSlices(data.user);
        }
        return String(data.targetStageId || 'stage-2');
      } catch (err: any) {
        // Re-throw explicit API errors (e.g. 403 Stage 2 owned by another user)
        if (err instanceof Error && err.message && err.message !== 'Failed to fetch') {
          throw err;
        }
      }
    }

    // Offline fallback
    let targetStageId = 'stage-2';
    let nextStages: CustomStage[];

    if (targetMode === 'stage-2') {
      const existingStage2 = customStages.find((s) => s.id === 'stage-2');
      if (existingStage2) {
        nextStages = customStages.map((s) =>
          s.id === 'stage-2'
            ? { ...s, words: [...s.words, ...importedWords], scope }
            : s
        );
      } else {
        const newStage2: CustomStage = {
          id: 'stage-2',
          stageNumber: 2,
          title: newStageTitle || '进阶扩展词库',
          words: importedWords,
          progressIndex: 0,
          createdAt: new Date().toISOString(),
          scope,
          owner: username || undefined,
        };
        nextStages = [newStage2, ...customStages];
      }
    } else {
      const nextNum =
        customStages.length > 0
          ? Math.max(2, ...customStages.map((s) => s.stageNumber)) + 1
          : 3;
      targetStageId = `stage-${nextNum}-${Date.now()}`;
      const created: CustomStage = {
        id: targetStageId,
        stageNumber: nextNum,
        title: newStageTitle,
        words: importedWords,
        progressIndex: 0,
        createdAt: new Date().toISOString(),
        scope,
        owner: username || undefined,
      };
      nextStages = [...customStages, created];
    }

    setCustomStages(nextStages);
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages: nextStages,
    });

    return targetStageId;
  };

  const handleToggleStageScope = async (stageId: string, scope: ShareScope) => {
    const nextStages = customStages.map((s) =>
      s.id === stageId ? { ...s, scope } : s
    );
    setCustomStages(nextStages);
    if (username) {
      localStorage.setItem(`vocab_stages_${username}`, JSON.stringify(nextStages));
      try {
        const res = await fetch('/api/stages/scope', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, stageId, scope }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages: nextStages,
    });
  };

  const handleDeleteCustomStage = async (stageId: string) => {
    const nextStages = customStages.filter((s) => s.id !== stageId);
    setCustomStages(nextStages);
    if (activeStageId === stageId) {
      setActiveStageId('stage-1');
    }
    if (username) {
      localStorage.setItem(`vocab_stages_${username}`, JSON.stringify(nextStages));
      try {
        const res = await fetch('/api/stages/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, stageId }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.user) applyServerUserSlices(data.user);
          return;
        }
      } catch {
        // fallback below
      }
    }
    syncProgress({
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages: nextStages,
    });
  };

  const executeResetAllProgress = () => {
    if (activeStageId === 'stage-1') {
      setCurrentIndex(0);
    }
    const nextStages =
      activeStageId !== 'stage-1'
        ? customStages.map((cs) =>
            cs.id === activeStageId ? { ...cs, progressIndex: 0 } : cs
          )
        : customStages;
    setCustomStages(nextStages);
    setStageCursors((prev) => ({ ...prev, [activeStageId]: 0 }));
    setNotebook([]);
    setFsrsCards({});
    setStage(1);
    setHasFinishedAll(false);
    setLevelCompletionNotice(null);
    setMode('sequential');
    setConfirmReset(false);
    setNowTick(Date.now());
    syncProgress({
      progressIndex: activeStageId === 'stage-1' ? 0 : currentIndex,
      notebook: [],
      fsrsCards: {},
      dailySettings,
      dailyLogs,
      customStages: nextStages,
    });
  };

  const handleExportBackup = () => {
    if (!username) return;
    const todayKey = getLocalDateKey();
    const payload = {
      exportedAt: new Date().toISOString(),
      username,
      progressIndex: currentIndex,
      notebook,
      fsrsCards,
      dailySettings,
      dailyLogs,
      customStages,
      readingWords,
      readingHistory,
      customArticles,
      savedAiStories,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vocab-backup-${username}-${todayKey}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRestoreBackup = (
    backup: Record<string, any>,
    strategy: BackupRestoreStrategy
  ) => {
    const inProgressIndex = Math.max(0, Number(backup.progressIndex) || 0);
    const inNotebook = sanitizeNotebook(Array.isArray(backup.notebook) ? backup.notebook : []);
    const inFsrs = sanitizeFSRSCards(backup.fsrsCards);
    const inSettings = sanitizeDailySettings(backup.dailySettings);
    const inDailyLogs = sanitizeDailyLogs(backup.dailyLogs);
    const inCustomStages = sanitizeCustomStages(backup.customStages);
    const inReadingWords: Word[] = Array.isArray(backup.readingWords)
      ? backup.readingWords.filter((w: any) => w && typeof w.id === 'number' && typeof w.word === 'string')
      : [];
    const inReadingHistory: ReadingRecord[] = Array.isArray(backup.readingHistory)
      ? backup.readingHistory.filter((r: any) => r && typeof r.id === 'string' && Array.isArray(r.paragraphs))
      : [];
    const inCustomArticles = sanitizeReadingArticles(backup.customArticles, 'custom');
    const inSavedAiStories = sanitizeReadingArticles(backup.savedAiStories, 'ai-story');

    // Protect existing global stages/articles from non-owner hijack during JSON backup restore:
    // keep existing global items with their server owner/scope, and mark newly restored items as private
    const existingGlobalStageMap = new Map<string, CustomStage>();
    for (const s of customStages) {
      if (s.scope !== 'private') existingGlobalStageMap.set(s.id, s);
    }
    const existingGlobalArticleMap = new Map<string, ReadingArticle>();
    for (const a of customArticles) {
      if (a.scope !== 'private') existingGlobalArticleMap.set(a.id, a);
    }
    const existingGlobalAiStoryMap = new Map<string, ReadingArticle>();
    for (const s of savedAiStories) {
      if (s.scope !== 'private') existingGlobalAiStoryMap.set(s.id, s);
    }

    const safeInStages: CustomStage[] = inCustomStages.map((cs) => {
      const g = existingGlobalStageMap.get(cs.id);
      if (g) {
        return {
          ...g,
          progressIndex: Math.min(Math.max(0, cs.progressIndex), g.words.length),
        };
      }
      return {
        ...cs,
        scope: 'private',
        owner: username || cs.owner,
      };
    });

    const safeInArticles: ReadingArticle[] = inCustomArticles.map((art) => {
      const g = existingGlobalArticleMap.get(art.id);
      if (g && g.owner && g.owner !== username) {
        return g;
      }
      return {
        ...art,
        scope: g ? g.scope : 'private',
        owner: g?.owner || username || art.owner,
      };
    });

    const safeInAiStories: ReadingArticle[] = inSavedAiStories.map((st) => {
      const g = existingGlobalAiStoryMap.get(st.id);
      if (g && g.owner && g.owner !== username) {
        return g;
      }
      return {
        ...st,
        scope: g ? g.scope : 'private',
        owner: g?.owner || username || st.owner,
      };
    });

    let finalProgressIndex = inProgressIndex;
    let finalNotebook = inNotebook;
    let finalFsrs = inFsrs;
    let finalSettings = inSettings;
    let finalDailyLogs = inDailyLogs;
    let finalCustomStages =
      strategy === 'overwrite'
        ? [
            ...Array.from(existingGlobalStageMap.values()).map((g) => {
              const matched = safeInStages.find((s) => s.id === g.id);
              return matched ? matched : g;
            }),
            ...safeInStages.filter((s) => !existingGlobalStageMap.has(s.id)),
          ]
        : safeInStages;
    let finalReadingWords = inReadingWords;
    let finalReadingHistory = inReadingHistory;
    let finalCustomArticles =
      strategy === 'overwrite'
        ? [
            ...Array.from(existingGlobalArticleMap.values()),
            ...safeInArticles.filter((a) => !existingGlobalArticleMap.has(a.id)),
          ]
        : safeInArticles;
    let finalSavedAiStories =
      strategy === 'overwrite'
        ? [
            ...Array.from(existingGlobalAiStoryMap.values()),
            ...safeInAiStories.filter((s) => !existingGlobalAiStoryMap.has(s.id)),
          ]
        : safeInAiStories;

    if (strategy === 'merge') {
      finalProgressIndex = Math.max(currentIndex, inProgressIndex);
      finalNotebook = Array.from(new Set([...notebook, ...inNotebook]));
      finalFsrs = { ...fsrsCards };
      for (const [idStr, card] of Object.entries(inFsrs)) {
        const idNum = Number(idStr);
        const existing = finalFsrs[idNum];
        if (!existing) {
          finalFsrs[idNum] = card;
        } else {
          // Keep the card with more repetitions or newer review
          const exReps = existing.reps ?? 0;
          const inReps = card.reps ?? 0;
          if (inReps > exReps) finalFsrs[idNum] = card;
        }
      }

      finalSettings = { ...dailySettings, ...inSettings };
      finalDailyLogs = { ...dailyLogs };
      for (const [dateKey, log] of Object.entries(inDailyLogs)) {
        const existingLog = finalDailyLogs[dateKey];
        if (!existingLog) {
          finalDailyLogs[dateKey] = log;
        } else {
          finalDailyLogs[dateKey] = {
            date: dateKey,
            newWordsCount: Math.max(existingLog.newWordsCount, log.newWordsCount),
            reviewsCount: Math.max(existingLog.reviewsCount, log.reviewsCount),
            readingDone: existingLog.readingDone || log.readingDone,
            completed: existingLog.completed || log.completed,
          };
        }
      }

      const stageMap = new Map<string, CustomStage>();
      for (const cs of customStages) stageMap.set(cs.id, cs);
      for (const cs of safeInStages) {
        const ex = stageMap.get(cs.id);
        if (!ex) {
          stageMap.set(cs.id, cs);
        } else if (ex.scope !== 'private') {
          // Global stage: only merge progressIndex, never overwrite global words
          stageMap.set(cs.id, {
            ...ex,
            progressIndex: Math.min(Math.max(ex.progressIndex, cs.progressIndex), ex.words.length),
          });
        } else {
          const existingWordsSet = new Set(ex.words.map((w) => w.word.toLowerCase()));
          const mergedWords = [
            ...ex.words,
            ...cs.words.filter((w) => !existingWordsSet.has(w.word.toLowerCase())),
          ];
          stageMap.set(cs.id, {
            ...ex,
            words: mergedWords,
            progressIndex: Math.max(ex.progressIndex, cs.progressIndex),
          });
        }
      }
      finalCustomStages = Array.from(stageMap.values());

      const rwMap = new Map<number, Word>();
      for (const w of readingWords) rwMap.set(w.id, w);
      for (const w of inReadingWords) rwMap.set(w.id, w);
      finalReadingWords = Array.from(rwMap.values());

      const rhMap = new Map<string, ReadingRecord>();
      for (const r of [...readingHistory, ...inReadingHistory]) {
        rhMap.set(`${r.id}_${r.date}`, r);
      }
      finalReadingHistory = Array.from(rhMap.values()).slice(0, 100);

      const caMap = new Map<string, ReadingArticle>();
      for (const a of [...customArticles, ...safeInArticles]) {
        if (!caMap.has(a.id)) caMap.set(a.id, a);
      }
      finalCustomArticles = Array.from(caMap.values()).slice(0, 120);

      const aiMap = new Map<string, ReadingArticle>();
      for (const s of [...savedAiStories, ...safeInAiStories]) {
        if (!aiMap.has(s.id)) aiMap.set(s.id, s);
      }
      finalSavedAiStories = Array.from(aiMap.values()).slice(0, 100);
    }

    const nextCursors: Record<string, number> = { 'stage-1': finalProgressIndex };
    for (const cs of finalCustomStages) {
      nextCursors[cs.id] = cs.progressIndex;
    }

    setCurrentIndex(finalProgressIndex);
    setHasFinishedAll(finalProgressIndex >= WORDS.length);
    setLevelCompletionNotice(null);
    setNotebook(finalNotebook);
    setFsrsCards(finalFsrs);
    setDailySettings(finalSettings);
    setDailyLogs(finalDailyLogs);
    setCustomStages(finalCustomStages);
    setReadingWords(finalReadingWords);
    setReadingHistory(finalReadingHistory);
    setCustomArticles(finalCustomArticles);
    setSavedAiStories(finalSavedAiStories);
    setStageCursors(nextCursors);
    setActiveStageId('stage-1');
    setNowTick(Date.now());

    syncProgress({
      progressIndex: finalProgressIndex,
      notebook: finalNotebook,
      fsrsCards: finalFsrs,
      dailySettings: finalSettings,
      dailyLogs: finalDailyLogs,
      customStages: finalCustomStages,
      readingWords: finalReadingWords,
      readingHistory: finalReadingHistory,
      customArticles: finalCustomArticles,
      savedAiStories: finalSavedAiStories,
    });
  };

  // If not logged in, present Login Screen
  if (!username) {
    return <Login onLogin={handleLogin} isLoading={isLoading} />;
  }

  const todaySummaryLog = getTodayLog(dailyLogs);
  const currentStreak = calculateStreak(dailyLogs);
  const goalReviewDone = dueReviewItems.length === 0;
  const goalNewWordsDone =
    todaySummaryLog.newWordsCount >= Math.max(1, dailySettings.dailyNewWordGoal);
  const goalReadingDone = todaySummaryLog.readingDone;
  const dailyCompletedGoals =
    (goalReviewDone ? 1 : 0) + (goalNewWordsDone ? 1 : 0) + (goalReadingDone ? 1 : 0);
  const todayCheckedIn = Boolean(todaySummaryLog.completed || dailyCompletedGoals === 3);

  return (
    <div className="min-h-screen bg-natural-bg text-natural-text font-sans">
      <Header
        username={username}
        onLogout={handleLogout}
        mode={mode}
        setMode={handleSwitchMode}
        dueCount={dueReviewItems.length}
        dailyCompletedGoals={dailyCompletedGoals}
        streak={currentStreak}
        todayCheckedIn={todayCheckedIn}
      />

      <main className="mx-auto max-w-[920px] px-3 sm:px-5 pt-3 pb-24 md:py-6 space-y-4">
            {mode === 'profile' ? (
              <ProfileView
                username={username}
                stage1Words={WORDS}
                stage1Progress={currentIndex}
                customStages={customStages}
                dailyLogs={dailyLogs}
                dailySettings={dailySettings}
                dueCount={dueReviewItems.length}
                mode={mode}
                onSwitchMode={handleSwitchMode}
                onUpdateSettings={handleUpdateSettings}
                onToggleReading={handleToggleReading}
                onOpenImportModal={handleOpenImportModal}
                onSelectLevel={handleSelectLevel}
                onDeleteCustomStage={handleDeleteCustomStage}
                onToggleStageScope={handleToggleStageScope}
                onExportBackup={handleExportBackup}
                onRestoreBackup={handleRestoreBackup}
              />
            ) : mode === 'stages' ? (
              <StageMap
                stage1Words={WORDS}
                stage1Progress={currentIndex}
                customStages={customStages}
                activeStageId={activeStageId}
                chunkSize={levelChunkSize}
                fsrsCards={fsrsCards}
                onSelectLevel={handleSelectLevel}
              />
            ) : mode === 'reading' ? (
              <ReadingView
                username={username}
                geminiModel={dailySettings.geminiModel || 'gemini-flash-latest'}
                ttsVoice={dailySettings.ttsVoice || DEFAULT_TTS_VOICE}
                activeStageId={activeStageId}
                todayReadingDone={Boolean(dailyLogs[getLocalDateKey()]?.readingDone)}
                readingHistory={readingHistory}
                customArticles={customArticles}
                savedAiStories={savedAiStories}
                customStages={customStages}
                readingWords={readingWords}
                onCompleteReading={handleCompleteReading}
                onAddWordToFSRS={handleAddWordToFSRS}
                onSaveCustomArticle={handleSaveCustomArticle}
                onDeleteCustomArticle={handleDeleteCustomArticle}
                onToggleCustomArticleScope={handleToggleCustomArticleScope}
                onSaveAiStory={handleSaveAiStory}
                onDeleteAiStory={handleDeleteAiStory}
                onToggleAiStoryScope={handleToggleAiStoryScope}
                onDeleteReadingHistory={handleDeleteReadingHistory}
                onApplyTranslatedArticle={handleApplyTranslatedArticle}
              />
            ) : mode === 'sequential' ? (
              hasFinishedAll || !currentSequentialWord ? (
                /* Finished current Stage screen */
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="rounded-[32px] border border-natural-border/40 bg-white p-8 sm:p-12 text-center shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
                >
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-natural-primary text-white shadow-lg shadow-natural-primary/10 mb-6">
                    <Award className="h-8 w-8" />
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-natural-dark font-serif">
                    {activeStageLabel} · {activeStageTitle} 全部通关！
                  </h3>
                  <p className="mt-4 text-natural-muted text-sm leading-relaxed font-serif italic">
                    您已成功完成了本阶段全部 {activeStageWords.length} 个单词的四大阶段循环记忆。可前往闯关地图开启进阶扩展词书！
                  </p>
                  <div className="mt-8 flex flex-col gap-3 sm:flex-row justify-center">
                    <button
                      type="button"
                      onClick={() => handleSwitchMode('stages')}
                      className="flex items-center justify-center gap-2 rounded-xl bg-natural-primary px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.2)] transition-all hover:bg-natural-dark cursor-pointer"
                    >
                      <MapIcon className="h-4 w-4" />
                      打开闯关地图 / 导入扩展词书
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectLevel(activeStageId, 0)}
                      className="flex items-center justify-center gap-2 rounded-xl bg-natural-light/50 border border-natural-border/30 px-6 py-3 text-sm font-semibold text-natural-muted transition-all hover:bg-natural-light cursor-pointer"
                    >
                      <RefreshCw className="h-4 w-4" />
                      从第 1 关重新温习
                    </button>
                    {dueReviewItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSwitchMode('notebook')}
                        className="flex items-center justify-center gap-2 rounded-xl border border-natural-border bg-white px-6 py-3 text-sm font-semibold text-natural-dark transition-all hover:bg-natural-light cursor-pointer"
                      >
                        <Bookmark className="h-4 w-4 fill-current" />
                        去复习到期生词 ({dueReviewItems.length})
                      </button>
                    )}
                  </div>
                </motion.div>
              ) : levelCompletionNotice ? (
                /* Lightweight Level Completion Rest Prompt Card */
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-6 sm:p-10 text-center shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
                >
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-natural-light/70 text-natural-primary border border-natural-border/40 mb-4">
                    <Coffee className="h-7 w-7" />
                  </div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-natural-primary">
                    {levelCompletionNotice.stageLabel} · {levelCompletionNotice.stageTitle}
                  </p>
                  <h3 className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight text-natural-dark font-serif">
                    🎉 第 {levelCompletionNotice.levelNum} 关通关！
                  </h3>
                  <p className="mt-3 text-xs sm:text-sm text-natural-muted leading-relaxed max-w-md mx-auto">
                    已完成本关全部{' '}
                    <span className="font-bold text-natural-dark font-mono tabular-nums">
                      {levelCompletionNotice.levelWordCount}
                    </span>{' '}
                    个单词的 4 阶段循环学习并存入 FSRS 记忆库。
                  </p>

                  <div className="mt-4 inline-flex items-center gap-2 rounded-xl bg-natural-light/50 border border-natural-border/40 px-4 py-2 text-xs text-natural-dark">
                    <Sparkles className="h-3.5 w-3.5 text-natural-primary shrink-0" />
                    <span>
                      {levelCompletionNotice.dailyGoalReachedToday
                        ? `今日新学目标已达标（${levelCompletionNotice.todayNewWordsCount}/${levelCompletionNotice.dailyNewWordGoal} 词），建议读一篇小故事巩固记忆`
                        : `今日新学进度：${levelCompletionNotice.todayNewWordsCount}/${levelCompletionNotice.dailyNewWordGoal} 词，休息一下或继续下一关`}
                    </span>
                  </div>

                  <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setLevelCompletionNotice(null)}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-natural-primary px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.2)] hover:bg-natural-dark transition-all cursor-pointer"
                    >
                      继续挑战第 {levelCompletionNotice.nextLevelNum} 关
                      <ArrowRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLevelCompletionNotice(null);
                        handleSwitchMode('reading');
                      }}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-natural-border bg-white px-6 py-3 text-sm font-semibold text-natural-dark hover:bg-natural-light/60 transition-all cursor-pointer"
                    >
                      <BookOpen className="h-4 w-4 text-natural-primary" />
                      去情景阅读 / 生成今日故事巩固
                    </button>
                  </div>
                </motion.div>
              ) : (
                <>
                  {/* Compact Horizontal 4-Step Dot Progress Bar */}
                  <div className="rounded-2xl border border-natural-border/40 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3 shadow-[0_8px_24px_rgba(138,154,91,0.04)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center justify-between sm:justify-start flex-1 gap-1 sm:gap-2">
                      {[
                        { num: 1, label: '观察学词' },
                        { num: 2, label: '拼写单词' },
                        { num: 3, label: '学习例句' },
                        { num: 4, label: '例句巩固' },
                      ].map((stepItem, idx) => {
                        const isActive = stage === stepItem.num;
                        const isDone = stage > stepItem.num;
                        return (
                          <React.Fragment key={stepItem.num}>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <div
                                className={`flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[10px] sm:text-xs font-bold transition-all ${
                                  isActive
                                    ? 'bg-natural-primary text-white ring-3 ring-natural-light'
                                    : isDone
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-natural-light/70 text-natural-muted border border-natural-border/50'
                                }`}
                              >
                                {isDone ? <Check className="h-3 w-3 stroke-[3]" /> : stepItem.num}
                              </div>
                              <span
                                className={`text-[11px] sm:text-xs whitespace-nowrap ${
                                  isActive
                                    ? 'font-bold text-natural-dark'
                                    : isDone
                                    ? 'font-semibold text-emerald-700'
                                    : 'font-medium text-natural-muted hidden sm:inline'
                                }`}
                              >
                                {stepItem.label}
                              </span>
                            </div>
                            {idx < 3 && (
                              <div
                                className={`h-0.5 flex-1 min-w-2 rounded-full transition-colors ${
                                  stage > stepItem.num ? 'bg-emerald-500/60' : 'bg-natural-light'
                                }`}
                              />
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSwitchMode('stages')}
                      className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-natural-primary hover:text-natural-dark transition-colors shrink-0 cursor-pointer"
                    >
                      <MapIcon className="h-3 w-3" />
                      {activeStageLabel} · 第 {Math.floor(activeStageCursor / levelChunkSize) + 1} 关
                    </button>
                  </div>

                  {/* 4-Stage Sequential Learning Card Container */}
                  <div className="min-h-[260px] sm:min-h-[400px] flex items-center justify-center rounded-2xl sm:rounded-[32px] bg-white border border-natural-border/30 shadow-[0_20px_50px_rgba(138,154,91,0.03)]">
                    <AnimatePresence mode="wait">
                      {stage === 1 && (
                        <motion.div
                          key="stage1"
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          transition={{ duration: 0.2 }}
                          className="w-full"
                        >
                          <WordStudy
                            word={currentSequentialWord}
                            onNext={handleNextStage}
                            onSkipKnown={handleSkipKnownWord}
                          />
                        </motion.div>
                      )}
                      {stage === 2 && (
                        <motion.div
                          key="stage2"
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          transition={{ duration: 0.2 }}
                          className="w-full"
                        >
                          <WordSpell
                            word={currentSequentialWord}
                            onNext={handleNextStage}
                            addToNotebook={addToNotebook}
                            soundEnabled={soundEnabled}
                          />
                        </motion.div>
                      )}
                      {stage === 3 && (
                        <motion.div
                          key="stage3"
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          transition={{ duration: 0.2 }}
                          className="w-full"
                        >
                          <SentenceStudy word={currentSequentialWord} onNext={handleNextStage} />
                        </motion.div>
                      )}
                      {stage === 4 && (
                        <motion.div
                          key="stage4"
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          transition={{ duration: 0.2 }}
                          className="w-full"
                        >
                          <SentenceSpell
                            word={currentSequentialWord}
                            isInNotebook={notebook.includes(currentSequentialWord.id)}
                            removeFromNotebook={removeFromNotebook}
                            addToNotebook={addToNotebook}
                            onFinishCycle={handleFinishCycle}
                            stage4Mode={stage4Mode}
                            onChangeStage4Mode={(nextMode) =>
                              handleUpdateSettings({ stage4Mode: nextMode })
                            }
                            soundEnabled={soundEnabled}
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Progress and quick reset footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-xs text-natural-muted font-medium">
                    <span>
                      当前：{activeStageLabel} · {activeStageTitle}（第{' '}
                      {Math.floor(activeStageCursor / levelChunkSize) + 1} 关 · 第 {activeStageCursor + 1}/
                      {activeStageWords.length} 词）
                    </span>
                    {!confirmReset ? (
                      <button
                        type="button"
                        onClick={() => setConfirmReset(true)}
                        className="font-semibold text-natural-muted hover:text-natural-coral transition-colors cursor-pointer"
                      >
                        重置我的学习进度
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="text-natural-coral font-semibold">
                          确定重置进度与记忆库？
                        </span>
                        <button
                          type="button"
                          onClick={executeResetAllProgress}
                          className="rounded-md bg-natural-coral px-2 py-0.5 text-[11px] font-bold text-white cursor-pointer"
                        >
                          确认重置
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReset(false)}
                          className="rounded-md bg-natural-light px-2 py-0.5 text-[11px] font-semibold text-natural-dark cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )
            ) : /* FSRS Due Review Mode ('notebook') */
            activeReviewItem ? (
              <div className="min-h-[300px] sm:min-h-[440px] flex items-center justify-center rounded-2xl sm:rounded-[32px] bg-white border border-natural-border/30 shadow-[0_20px_50px_rgba(138,154,91,0.03)]">
                <FSRSReviewCard
                  word={activeReviewItem.word}
                  card={activeReviewItem.card}
                  dueIndex={0}
                  totalDue={dueReviewItems.length}
                  isInNotebook={notebook.includes(activeReviewItem.word.id)}
                  onRate={(grade) => handleRateFSRSCard(activeReviewItem.word.id, grade)}
                  onRemoveFromNotebook={removeFromNotebook}
                />
              </div>
            ) : (
              /* No Due FSRS Cards Screen */
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                className="rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-6 sm:p-10 text-center shadow-[0_20px_50px_rgba(138,154,91,0.06)]"
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 mb-4">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h3 className="text-xl sm:text-2xl font-bold text-natural-dark font-serif">
                  {Object.keys(fsrsCards).length > 0
                    ? '当前到期生词已全部复习完毕！'
                    : 'FSRS 记忆库暂无待复习卡片'}
                </h3>
                <p className="mt-2.5 text-natural-muted text-xs sm:text-sm leading-relaxed max-w-md mx-auto">
                  {Object.keys(fsrsCards).length > 0
                    ? `记忆库共收录 ${Object.keys(fsrsCards).length} 个单词，FSRS 算法将在最佳遗忘临界点再次推送给你复习。`
                    : '在“顺序学习”中完成某个单词的第 4 阶段后，系统将自动为它创建 FSRS 科学记忆卡片。'}
                </p>

                {nextUpcomingCard && (
                  <div className="mt-4 inline-flex items-center gap-2 rounded-xl bg-natural-light/50 border border-natural-border/40 px-4 py-2 text-xs text-natural-dark font-mono tabular-nums">
                    <Clock className="h-3.5 w-3.5 text-natural-primary" />
                    <span>
                      下一张到期卡片：约{' '}
                      <strong>
                        {formatInterval(new Date(nextUpcomingCard.due), new Date(nowTick))}
                      </strong>{' '}
                      后
                    </span>
                  </div>
                )}

                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('sequential')}
                    className="inline-flex items-center gap-2 rounded-xl bg-natural-primary px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.2)] hover:bg-natural-dark transition-all cursor-pointer"
                  >
                    <BookOpen className="h-4 w-4" />
                    返回顺序学习新词
                  </button>
                </div>
              </motion.div>
            )}
      </main>

      {/* Daily 3/3 Loop Celebration Modal */}
      <DailyCelebrationModal
        isOpen={showDailyCelebration}
        onClose={() => setShowDailyCelebration(false)}
        streak={calculateStreak(dailyLogs)}
        newWordsCount={getTodayLog(dailyLogs).newWordsCount}
        newWordGoal={dailySettings.dailyNewWordGoal}
        reviewsCount={getTodayLog(dailyLogs).reviewsCount}
      />

      {/* CSV / JSON Wordbook Import Modal */}
      <ImportWordbookModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        username={username}
        stage1Words={WORDS}
        customStages={customStages}
        defaultTarget={importDefaultTarget}
        nextWordId={nextCustomWordId}
        onConfirmImport={handleConfirmImport}
        onStartStage={(stageId) => handleSelectLevel(stageId, 0)}
      />
    </div>
  );
}
