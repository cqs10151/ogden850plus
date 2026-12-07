import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Sparkles,
  Eye,
  EyeOff,
  Volume2,
  Plus,
  Check,
  CheckCircle2,
  FileText,
  BookOpen,
  X,
  Loader2,
  Archive,
  Edit3,
  AlertCircle,
  Play,
  Pause,
  Square,
  Upload,
  Trash2,
  Clock,
  Info,
  Globe,
  Lock,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CustomStage,
  ReadingArticle,
  ReadingRecord,
  ShareScope,
  StoryParagraph,
  TtsVoice,
  Word,
} from '../types';
import { WORDS } from '../data/words';
import { BUILTIN_STORIES } from '../data/builtinStories';
import {
  speak,
  fetchWordDetails,
  stopAllAudio,
  preloadTtsAudio,
  setActiveAudioPlaybackRate,
} from '../utils/audio';
import { getLocalDateKey } from '../utils/dailyLoop';

export interface AddReadingWordPayload {
  word: string;
  phonetic?: string;
  meaning: string;
  sentence: string;
  sentenceCn: string;
}

interface ReadingViewProps {
  username: string;
  geminiModel?: string;
  ttsVoice?: TtsVoice;
  activeStageId: string;
  todayReadingDone: boolean;
  readingHistory: ReadingRecord[];
  customArticles: ReadingArticle[];
  savedAiStories: ReadingArticle[];
  customStages: CustomStage[];
  readingWords: Word[];
  onCompleteReading: (article: ReadingArticle) => void;
  onAddWordToFSRS: (payload: AddReadingWordPayload) => boolean; // returns true when added
  onSaveCustomArticle: (article: ReadingArticle) => void;
  onDeleteCustomArticle: (articleId: string) => void;
  onToggleCustomArticleScope: (articleId: string, scope: ShareScope) => void;
  onSaveAiStory: (article: ReadingArticle) => void;
  onDeleteAiStory: (articleId: string) => void;
  onToggleAiStoryScope: (storyId: string, scope: ShareScope) => void;
  onDeleteReadingHistory?: (recordId: string, date: string) => void;
  onApplyTranslatedArticle: (payload: {
    articleId: string;
    titleCn: string;
    paragraphs: StoryParagraph[];
    serverUser?: any;
  }) => void;
}

interface WordLookupState {
  clickedWord: string;
  baseForm: string;
  sentence: string;
  phonetic: string;
  meaning: string;
  sentenceCn: string;
  sentenceCnSource?: 'bilingual' | 'ai' | 'fallback';
  aiContextMeaning?: string;
  aiEngine?: 'groq' | 'deepseek-flash' | 'gemini';
  audioUrl?: string;
  loading: boolean;
  aiEnriching?: boolean;
  error?: string;
  warning?: string;
  source?:
    | 'groq'
    | 'deepseek-flash'
    | 'gemini'
    | 'ecdict'
    | 'local'
    | 'cache'
    | 'public-api';
  modelUsed?: string;
  aiFallbackUsed?: boolean;
  added: boolean;
}

type SpeechStatus = 'idle' | 'playing' | 'paused';
const SPEECH_RATES = [0.75, 1.0, 1.25] as const;
type SpeechRate = (typeof SPEECH_RATES)[number];

interface SentenceChunk {
  globalIdx: number;
  text: string;
  startOffset: number;
}

function splitParagraphIntoSentences(paragraph: string, startGlobalIdx: number): SentenceChunk[] {
  if (!paragraph) return [];
  const regex = /[^.!?]+(?:[.!?]+["'”’)\]]*)?\s*/g;
  const chunks: SentenceChunk[] = [];
  let match: RegExpExecArray | null;
  let idx = startGlobalIdx;

  while ((match = regex.exec(paragraph)) !== null) {
    if (!match[0]) break;
    chunks.push({
      globalIdx: idx++,
      text: match[0],
      startOffset: match.index,
    });
  }

  if (chunks.length === 0) {
    chunks.push({
      globalIdx: startGlobalIdx,
      text: paragraph,
      startOffset: 0,
    });
  }
  return chunks;
}

function extractSentenceAround(paragraph: string, charIndex: number): string {
  if (!paragraph) return '';
  let start = 0;
  for (let i = charIndex - 1; i >= 0; i--) {
    if (paragraph[i] === '.' || paragraph[i] === '!' || paragraph[i] === '?') {
      start = i + 1;
      break;
    }
  }
  let end = paragraph.length;
  for (let i = charIndex; i < paragraph.length; i++) {
    if (paragraph[i] === '.' || paragraph[i] === '!' || paragraph[i] === '?') {
      end = i + 1;
      break;
    }
  }
  return paragraph.slice(start, end).trim() || paragraph.trim();
}

function isTargetWordMatch(token: string, targetSet: Set<string>): boolean {
  const lower = token.toLowerCase();
  if (targetSet.has(lower)) return true;
  if (lower.endsWith('s') && targetSet.has(lower.slice(0, -1))) return true;
  if (lower.endsWith('es') && targetSet.has(lower.slice(0, -2))) return true;
  if (lower.endsWith('ies') && targetSet.has(lower.slice(0, -3) + 'y')) return true;
  if (lower.endsWith('ed') && targetSet.has(lower.slice(0, -2))) return true;
  if (lower.endsWith('d') && targetSet.has(lower.slice(0, -1))) return true;
  if (lower.endsWith('ied') && targetSet.has(lower.slice(0, -3) + 'y')) return true;
  if (lower.endsWith('ing') && targetSet.has(lower.slice(0, -3))) return true;
  if (lower.endsWith('ing') && targetSet.has(lower.slice(0, -3) + 'e')) return true;
  return false;
}

function getWordCandidates(word: string): string[] {
  const lower = word.trim().toLowerCase();
  const candidates = [lower];
  if (lower.endsWith('ies') && lower.length > 4) candidates.push(lower.slice(0, -3) + 'y');
  if (lower.endsWith('ied') && lower.length > 4) candidates.push(lower.slice(0, -3) + 'y');
  if (lower.endsWith('es') && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('s') && lower.length > 2) candidates.push(lower.slice(0, -1));
  if (lower.endsWith('ed') && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
  }
  if (lower.endsWith('ing') && lower.length > 4) {
    candidates.push(lower.slice(0, -3));
    candidates.push(lower.slice(0, -3) + 'e');
  }
  if (lower.endsWith('ly') && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith('er') && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
  }
  return Array.from(new Set(candidates));
}

function lookupWordFromMap(word: string, wordMap: Map<string, Word>) {
  for (const cand of getWordCandidates(word)) {
    const hit = wordMap.get(cand);
    if (hit) {
      return {
        baseForm: hit.word,
        phonetic: hit.phonetic || '',
        meaning: hit.def_zh,
      };
    }
  }
  return null;
}

async function translateClientFallback(text: string): Promise<string> {
  try {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|zh-CN`
    );
    if (!res.ok) return '';
    const json = await res.json();
    const txt = json?.responseData?.translatedText;
    return typeof txt === 'string' ? txt.trim() : '';
  } catch {
    return '';
  }
}

function countEnglishWords(paragraphs: StoryParagraph[]): number {
  let count = 0;
  for (const p of paragraphs) {
    const matches = p.en.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g);
    if (matches) count += matches.length;
  }
  return count;
}

function formatSavedTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}

export default function ReadingView({
  username,
  geminiModel = 'gemini-flash-latest',
  ttsVoice = 'en-US-AriaNeural',
  activeStageId,
  todayReadingDone,
  readingHistory,
  customArticles,
  savedAiStories,
  customStages,
  readingWords,
  onCompleteReading,
  onAddWordToFSRS,
  onSaveCustomArticle,
  onDeleteCustomArticle,
  onToggleCustomArticleScope,
  onSaveAiStory,
  onDeleteAiStory,
  onToggleAiStoryScope,
  onDeleteReadingHistory,
  onApplyTranslatedArticle,
}: ReadingViewProps) {
  const [subMode, setSubMode] = useState<'ai-story' | 'custom'>('ai-story');
  const [activeArticle, setActiveArticle] = useState<ReadingArticle | null>(
    () => BUILTIN_STORIES[0] || null
  );
  const [showTranslations, setShowTranslations] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [aiStoryScope, setAiStoryScope] = useState<ShareScope>('global');

  // Custom paste article state
  const [customTitle, setCustomTitle] = useState('');
  const [customText, setCustomText] = useState('');
  const [customScope, setCustomScope] = useState<ShareScope>('global');
  const [isEditingCustom, setIsEditingCustom] = useState(true);
  const [fileImportNotice, setFileImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Inline delete confirmations
  const [confirmDeleteCustomId, setConfirmDeleteCustomId] = useState<string | null>(null);
  const [confirmDeleteAiId, setConfirmDeleteAiId] = useState<string | null>(null);
  const [confirmDeleteHistoryKey, setConfirmDeleteHistoryKey] = useState<string | null>(null);

  // Word lookup popover state
  const [lookup, setLookup] = useState<WordLookupState | null>(null);
  const [selectedTokenKey, setSelectedTokenKey] = useState<string | null>(null);

  const [completedArticleIds, setCompletedArticleIds] = useState<Set<string>>(() => new Set());

  // Full-text Read-Aloud state
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>('idle');
  const [speechRate, setSpeechRate] = useState<SpeechRate>(1.0);
  const [activeSentenceIdx, setActiveSentenceIdx] = useState<number | null>(null);
  const speechSessionRef = useRef(0);
  const speechRateRef = useRef<SpeechRate>(1.0);
  const sentenceRefs = useRef<Record<number, HTMLSpanElement | null>>({});
  const lookupAbortRef = useRef<AbortController | null>(null);
  const translateAbortRef = useRef<AbortController | null>(null);
  const prevUsernameRef = useRef(username);

  // Combined local dictionary covering Stage 1 Ogden 850 + Stage 2/3+ customStages + readingWords
  const combinedLocalWordMap = useMemo(() => {
    const map = new Map<string, Word>();
    for (const w of WORDS) {
      map.set(w.word.trim().toLowerCase(), w);
    }
    for (const cs of customStages) {
      for (const w of cs.words) {
        const key = w.word.trim().toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, w);
        }
      }
    }
    for (const rw of readingWords) {
      const key = rw.word.trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, rw);
      }
    }
    return map;
  }, [customStages, readingWords]);

  useEffect(() => {
    speechRateRef.current = speechRate;
  }, [speechRate]);

  const stopReadAloud = useCallback(() => {
    speechSessionRef.current += 1;
    stopAllAudio();
    setSpeechStatus('idle');
    setActiveSentenceIdx(null);
  }, []);

  // Reset user-scoped reading UI state cleanly when switching accounts
  useEffect(() => {
    if (prevUsernameRef.current === username) return;
    prevUsernameRef.current = username;
    stopReadAloud();
    lookupAbortRef.current?.abort();
    translateAbortRef.current?.abort();
    setSubMode('ai-story');
    setActiveArticle(BUILTIN_STORIES[0] || null);
    setShowTranslations(false);
    setIsTranslating(false);
    setTranslateError(null);
    setGenerateError(null);
    setFallbackNotice(null);
    setCustomTitle('');
    setCustomText('');
    setIsEditingCustom(true);
    setFileImportNotice(null);
    setLookup(null);
    setSelectedTokenKey(null);
    setCompletedArticleIds(new Set());
  }, [username, stopReadAloud]);

  useEffect(() => {
    return () => {
      speechSessionRef.current += 1;
      lookupAbortRef.current?.abort();
      translateAbortRef.current?.abort();
      stopAllAudio();
    };
  }, []);

  const targetWordSet = useMemo(() => {
    const words = activeArticle?.targetWords ?? [];
    return new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean));
  }, [activeArticle]);

  const sortedAiStories = useMemo(() => {
    return [...savedAiStories].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return tb - ta;
    });
  }, [savedAiStories]);

  // Pre-split paragraphs into indexed sentences for read-aloud highlighting
  const { paragraphSentences, allSentences } = useMemo(() => {
    if (!activeArticle) {
      return { paragraphSentences: [] as SentenceChunk[][], allSentences: [] as SentenceChunk[] };
    }
    const perParagraph: SentenceChunk[][] = [];
    const flat: SentenceChunk[] = [];
    let nextIdx = 0;

    for (const p of activeArticle.paragraphs) {
      const chunks = splitParagraphIntoSentences(p.en, nextIdx);
      perParagraph.push(chunks);
      for (const c of chunks) {
        flat.push(c);
      }
      nextIdx += chunks.length;
    }
    return { paragraphSentences: perParagraph, allSentences: flat };
  }, [activeArticle]);

  // Smoothly keep the currently highlighted sentence in view during playback
  useEffect(() => {
    if (speechStatus !== 'playing' || activeSentenceIdx === null) return;
    const el = sentenceRefs.current[activeSentenceIdx];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
  }, [activeSentenceIdx, speechStatus]);

  const speakFromSentence = useCallback(
    async (startIdx: number, rate: SpeechRate) => {
      if (typeof window === 'undefined' || allSentences.length === 0) return;

      const sessionId = ++speechSessionRef.current;
      stopAllAudio();
      speechRateRef.current = rate;
      setSpeechStatus('playing');

      const clampedStart = Math.max(0, Math.min(startIdx, allSentences.length - 1));

      for (let idx = clampedStart; idx < allSentences.length; idx++) {
        if (speechSessionRef.current !== sessionId) return;

        const chunk = allSentences[idx];
        const spokenText = chunk.text.trim();
        if (!spokenText) continue;

        setActiveSentenceIdx(chunk.globalIdx);

        // Silently preload sentence N+1 while sentence N is playing
        for (let next = idx + 1; next < allSentences.length; next++) {
          const nextText = allSentences[next].text.trim();
          if (nextText) {
            void preloadTtsAudio(nextText, ttsVoice);
            break;
          }
        }

        await speak(spokenText, speechRateRef.current, {
          voice: ttsVoice,
          forceTts: true,
        });

        if (speechSessionRef.current !== sessionId) return;
      }

      if (speechSessionRef.current === sessionId) {
        setSpeechStatus('idle');
        setActiveSentenceIdx(null);
      }
    },
    [allSentences, ttsVoice]
  );

  const handleTogglePlayPause = () => {
    if (allSentences.length === 0) return;
    if (speechStatus === 'playing') {
      speechSessionRef.current += 1;
      stopAllAudio();
      setSpeechStatus('paused');
    } else if (speechStatus === 'paused') {
      const resumeIdx = activeSentenceIdx ?? 0;
      void speakFromSentence(resumeIdx, speechRateRef.current);
    } else {
      void speakFromSentence(0, speechRateRef.current);
    }
  };

  const handleChangeSpeechRate = (nextRate: SpeechRate) => {
    setSpeechRate(nextRate);
    speechRateRef.current = nextRate;
    if (speechStatus === 'playing') {
      const updatedLive = setActiveAudioPlaybackRate(nextRate);
      if (!updatedLive) {
        const currentIdx = activeSentenceIdx ?? 0;
        void speakFromSentence(currentIdx, nextRate);
      }
    }
  };

  const resetReaderOverlays = () => {
    translateAbortRef.current?.abort();
    setShowTranslations(false);
    setIsTranslating(false);
    setTranslateError(null);
    setLookup(null);
    setSelectedTokenKey(null);
  };

  const handleSelectBuiltinStory = (story: ReadingArticle) => {
    stopReadAloud();
    setSubMode('ai-story');
    setActiveArticle(story);
    resetReaderOverlays();
    setGenerateError(null);
    setFallbackNotice(null);
  };

  const handleOpenSavedAiStory = (story: ReadingArticle) => {
    stopReadAloud();
    setSubMode('ai-story');
    setActiveArticle(story);
    resetReaderOverlays();
    setGenerateError(null);
    setFallbackNotice(null);
  };

  const handleGenerateStory = async () => {
    stopReadAloud();
    setIsGenerating(true);
    setGenerateError(null);
    setFallbackNotice(null);
    resetReaderOverlays();

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 22000);

    try {
      const res = await fetch('/api/reading/generate-story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ username, model: geminiModel, activeStageId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '生成今日小故事失败，请稍后重试。');
      }

      const article: ReadingArticle = {
        id: `ai-${Date.now()}`,
        title: data.title || 'Daily Story',
        titleCn: data.titleCn || '',
        source: 'ai-story',
        paragraphs: Array.isArray(data.paragraphs) ? data.paragraphs : [],
        targetWords: Array.isArray(data.targetWords) ? data.targetWords : [],
        createdAt: new Date().toISOString(),
        scope: aiStoryScope,
        owner: username,
      };
      setActiveArticle(article);
      setSubMode('ai-story');
      onSaveAiStory(article);
      if (data.fallbackUsed && data.fallbackNotice) {
        setFallbackNotice(String(data.fallbackNotice));
      } else if (data.aiFallbackUsed && data.modelUsed) {
        setFallbackNotice(`主 AI 引擎超时或不可用，已自动切换 ${data.modelUsed} 完成本次生成。`);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setGenerateError('生成故事超时（超过 22 秒），请稍后重试或切换至 deepseek-flash 模型。');
      } else {
        setGenerateError(
          err?.message || '生成今日小故事失败，可先阅读下方内置精选故事。'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsGenerating(false);
    }
  };

  const handleImportTextFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const rawContent = (await file.text()).replace(/\r\n/g, '\n').trim();
      if (!rawContent) {
        setFileImportNotice('所选文件内容为空，请选择包含英文正文的 .txt 或 .md 文件。');
        return;
      }

      const baseFilename = file.name.replace(/\.(txt|md|markdown)$/i, '').trim();
      let extractedTitle = baseFilename || '导入文章';
      let bodyText = rawContent;

      // Extract leading markdown # title if present
      if (/\.md$/i.test(file.name)) {
        const lines = rawContent.split('\n');
        const firstHeading = lines[0]?.match(/^#{1,3}\s+(.+)$/);
        if (firstHeading && firstHeading[1].trim()) {
          extractedTitle = firstHeading[1].trim();
          bodyText = lines.slice(1).join('\n').trim() || rawContent;
        }
      }

      setCustomTitle(extractedTitle);
      setCustomText(bodyText);
      setFileImportNotice(`已导入「${file.name}」，点击下方“保存并开始阅读”即可沉浸阅读。`);
    } catch {
      setFileImportNotice('读取文本文件失败，请确认文件为 UTF-8 编码的 .txt 或 .md 文件。');
    }
  };

  const handleLoadCustomArticle = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = customText.trim();
    if (!raw) return;

    stopReadAloud();

    const paragraphs: StoryParagraph[] = raw
      .split(/\n\s*\n|\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((en) => ({ en, zh: '' }));

    const article: ReadingArticle = {
      id: `custom-${Date.now()}`,
      title: customTitle.trim() || '自定义阅读短文',
      source: 'custom',
      paragraphs,
      targetWords: [],
      createdAt: new Date().toISOString(),
      scope: customScope,
      owner: username,
    };

    onSaveCustomArticle(article);
    setActiveArticle(article);
    setIsEditingCustom(false);
    setFileImportNotice(null);
    resetReaderOverlays();
  };

  const handleOpenSavedCustomArticle = (article: ReadingArticle) => {
    stopReadAloud();
    setSubMode('custom');
    setActiveArticle(article);
    setIsEditingCustom(false);
    resetReaderOverlays();
  };

  const handleToggleTranslations = async () => {
    if (!activeArticle || isTranslating) return;

    if (showTranslations) {
      setShowTranslations(false);
      setTranslateError(null);
      return;
    }

    const hasCachedTranslations =
      activeArticle.paragraphs.length > 0 &&
      activeArticle.paragraphs.every(
        (p) => !p.en.trim() || (typeof p.zh === 'string' && p.zh.trim().length > 0)
      );

    if (hasCachedTranslations) {
      setTranslateError(null);
      setShowTranslations(true);
      return;
    }

    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 20000);

    setIsTranslating(true);
    setTranslateError(null);

    try {
      const res = await fetch('/api/reading/translate-article', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          username,
          articleId: activeArticle.id,
          title: activeArticle.title,
          paragraphs: activeArticle.paragraphs,
          model: geminiModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'AI 翻译请求失败，请稍后重试。');
      }

      if (translateAbortRef.current !== controller) return;

      const nextTitleCn =
        typeof data.titleCn === 'string' && data.titleCn.trim()
          ? data.titleCn.trim()
          : activeArticle.titleCn || '';
      const nextParagraphs: StoryParagraph[] = Array.isArray(data.paragraphs)
        ? data.paragraphs
        : activeArticle.paragraphs;

      setActiveArticle((prev) =>
        prev && prev.id === activeArticle.id
          ? { ...prev, titleCn: nextTitleCn, paragraphs: nextParagraphs }
          : prev
      );
      onApplyTranslatedArticle({
        articleId: activeArticle.id,
        titleCn: nextTitleCn,
        paragraphs: nextParagraphs,
        serverUser: data.user,
      });
      setShowTranslations(true);
    } catch (err: any) {
      if (translateAbortRef.current !== controller) return;
      if (err?.name === 'AbortError') {
        setTranslateError('译文生成超时（超过 20 秒），请稍后重试或在设置中切换 deepseek-flash 模型。');
      } else {
        setTranslateError(
          err?.message || '暂未配置可用 AI 翻译引擎，请在「我的 -> AI 阅读引擎」检查配置后再试。'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (translateAbortRef.current === controller) {
        setIsTranslating(false);
      }
    }
  };

  const handleWordClick = async (
    clickedWord: string,
    paragraphText: string,
    charOffset: number,
    tokenKey: string,
    pIndex?: number
  ) => {
    const cleanWord = clickedWord.replace(/^['’"-]+|['’"-]+$/g, '');
    if (!cleanWord) return;

    // Abort any previous in-flight lookup request when user rapidly clicks another word
    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    const sentence = extractSentenceAround(paragraphText, charOffset);
    const existingParagraphZh =
      typeof pIndex === 'number'
        ? activeArticle?.paragraphs?.[pIndex]?.zh?.trim() || ''
        : '';
    setSelectedTokenKey(tokenKey);

    const localQuick = lookupWordFromMap(cleanWord, combinedLocalWordMap);

    // 0. Instant client-side render if word is in Stage 1/2/3 local wordbooks
    setLookup({
      clickedWord: cleanWord,
      baseForm: localQuick?.baseForm || cleanWord,
      sentence,
      phonetic: localQuick?.phonetic || '',
      meaning: localQuick?.meaning || '',
      sentenceCn: localQuick && existingParagraphZh ? existingParagraphZh : '',
      sentenceCnSource: localQuick && existingParagraphZh ? 'bilingual' : undefined,
      source: localQuick ? 'local' : undefined,
      loading: !localQuick,
      aiEnriching: Boolean(localQuick && !existingParagraphZh),
      added: false,
    });

    // Fetch dictionary audio/phonetic in parallel
    fetchWordDetails(localQuick?.baseForm || cleanWord).then((dict) => {
      if (lookupAbortRef.current !== controller) return;
      setLookup((prev) => {
        if (!prev || prev.clickedWord !== cleanWord) return prev;
        return {
          ...prev,
          audioUrl: prev.audioUrl || dict.audioUrl,
          phonetic: prev.phonetic || dict.phonetic || '',
        };
      });
    });

    let hasAuthoritativeMeaning = Boolean(localQuick?.meaning);
    let instantData: any = null;

    // 1. Millisecond Phase: Server-side dict_cache + Stage 1~3 + local ECDICT SQLite (<5ms)
    const instantController = new AbortController();
    const onParentAbort = () => instantController.abort();
    controller.signal.addEventListener('abort', onParentAbort, { once: true });
    const instantTimeoutId = window.setTimeout(() => {
      instantController.abort();
    }, 2500);

    try {
      const instantRes = await fetch('/api/reading/lookup-word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: instantController.signal,
        body: JSON.stringify({
          word: cleanWord,
          sentence,
          username,
          model: geminiModel,
          mode: 'instant',
        }),
      });
      if (instantRes.ok) {
        instantData = await instantRes.json();
      }
    } catch (err: any) {
      if (controller.signal.aborted || lookupAbortRef.current !== controller) return;
    } finally {
      window.clearTimeout(instantTimeoutId);
      controller.signal.removeEventListener('abort', onParentAbort);
    }

    if (lookupAbortRef.current !== controller) return;

    if (instantData) {
      const serverAuthoritative =
        instantData.source === 'local' || instantData.source === 'ecdict';
      if (serverAuthoritative && instantData.meaning) {
        hasAuthoritativeMeaning = true;
      }

      // Exact (word + sentence) AI context cache hit -> 0ms complete!
      if (instantData.hasAiContext && instantData.meaning) {
        setLookup((prev) => {
          if (!prev || prev.clickedWord !== cleanWord) return prev;
          const keepLocalQuick = Boolean(localQuick?.meaning && !serverAuthoritative);
          return {
            ...prev,
            baseForm: keepLocalQuick
              ? prev.baseForm
              : instantData.baseForm || prev.baseForm,
            phonetic: keepLocalQuick
              ? prev.phonetic || instantData.phonetic || `/${cleanWord.toLowerCase()}/`
              : instantData.phonetic || prev.phonetic || `/${cleanWord.toLowerCase()}/`,
            meaning: keepLocalQuick ? prev.meaning : instantData.meaning,
            sentenceCn: instantData.sentenceCn || existingParagraphZh || prev.sentenceCn || '',
            sentenceCnSource: instantData.sentenceCn
              ? 'ai'
              : existingParagraphZh
              ? 'bilingual'
              : prev.sentenceCnSource,
            aiContextMeaning: instantData.aiContextMeaning || undefined,
            aiEngine: instantData.aiEngine || undefined,
            source: keepLocalQuick ? prev.source : instantData.source || 'cache',
            modelUsed: instantData.modelUsed,
            loading: false,
            aiEnriching: false,
            error: undefined,
          };
        });
        return;
      }

      if (instantData.meaning) {
        const hasAnyAuthoritative = hasAuthoritativeMeaning || Boolean(instantData.meaning);
        const canSkipAiForBilingual = Boolean(hasAnyAuthoritative && existingParagraphZh);
        setLookup((prev) => {
          if (!prev || prev.clickedWord !== cleanWord) return prev;
          const keepLocalQuick = Boolean(localQuick?.meaning && !serverAuthoritative);
          return {
            ...prev,
            baseForm: keepLocalQuick ? prev.baseForm : instantData.baseForm || prev.baseForm,
            phonetic: keepLocalQuick
              ? prev.phonetic || instantData.phonetic || `/${cleanWord.toLowerCase()}/`
              : instantData.phonetic || prev.phonetic || `/${cleanWord.toLowerCase()}/`,
            meaning: keepLocalQuick ? prev.meaning : instantData.meaning,
            sentenceCn: existingParagraphZh || prev.sentenceCn || '',
            sentenceCnSource: existingParagraphZh ? 'bilingual' : prev.sentenceCnSource,
            source: keepLocalQuick ? prev.source : instantData.source || prev.source || 'ecdict',
            loading: false,
            aiEnriching: !canSkipAiForBilingual && Boolean(instantData.hasAnyAi || sentence),
            error: undefined,
          };
        });

        // If built-in / translated bilingual story already provides Chinese translation and local/ECDICT hit,
        // skip redundant AI request to respond instantly and save API quota!
        if (canSkipAiForBilingual) {
          return;
        }
      }
    } else if (hasAuthoritativeMeaning && existingParagraphZh) {
      // Even if instant endpoint failed, client local dictionary + bilingual paragraph already suffice
      setLookup((prev) => {
        if (!prev || prev.clickedWord !== cleanWord) return prev;
        return {
          ...prev,
          sentenceCn: existingParagraphZh,
          sentenceCnSource: 'bilingual',
          loading: false,
          aiEnriching: false,
        };
      });
      return;
    }

    // 2. Background Phase: Fast AI contextual enrichment (Groq 4.5s -> DeepSeek 6s -> Gemini 4s)
    let timedOut = false;
    const contextTimeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 11500);

    try {
      const res = await fetch('/api/reading/lookup-word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          word: cleanWord,
          sentence,
          username,
          model: geminiModel,
          mode: 'context',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '查词失败');
      }
      if (lookupAbortRef.current !== controller) return;

      setLookup((prev) => {
        if (!prev || prev.clickedWord !== cleanWord) return prev;
        const serverAuthoritative =
          data.source === 'local' || data.source === 'ecdict';
        const lockedAuthoritative =
          hasAuthoritativeMeaning ||
          prev.source === 'local' ||
          prev.source === 'ecdict';

        // Never overwrite local Stage or ECDICT main meaning/phonetic/source with AI!
        const nextMeaning = lockedAuthoritative
          ? prev.meaning || data.meaning
          : data.meaning || prev.meaning || `${cleanWord}（暂未获取到中文释义）`;
        const nextSource = lockedAuthoritative
          ? prev.source === 'local' || prev.source === 'ecdict'
            ? prev.source
            : serverAuthoritative
            ? data.source
            : prev.source
          : data.source || prev.source;

        const nextSentenceCn =
          data.sentenceCn || prev.sentenceCn || existingParagraphZh || '';
        const nextSentenceCnSource = data.sentenceCn
          ? data.hasAiContext
            ? 'ai'
            : 'fallback'
          : prev.sentenceCnSource || (existingParagraphZh ? 'bilingual' : undefined);

        return {
          ...prev,
          baseForm: lockedAuthoritative
            ? prev.baseForm || data.baseForm || cleanWord
            : data.baseForm || prev.baseForm || cleanWord,
          phonetic: lockedAuthoritative
            ? prev.phonetic || data.phonetic || `/${cleanWord.toLowerCase()}/`
            : data.phonetic || prev.phonetic || `/${cleanWord.toLowerCase()}/`,
          meaning: nextMeaning,
          sentenceCn: nextSentenceCn,
          sentenceCnSource: nextSentenceCnSource,
          aiContextMeaning:
            data.aiContextMeaning ||
            (lockedAuthoritative && data.hasAiContext ? data.meaning : prev.aiContextMeaning),
          aiEngine:
            data.aiEngine ||
            (!serverAuthoritative && data.hasAiContext ? data.source : prev.aiEngine),
          audioUrl: data.audioUrl || prev.audioUrl,
          source: nextSource,
          modelUsed: data.modelUsed || prev.modelUsed,
          aiFallbackUsed: Boolean(data.aiFallbackUsed),
          warning: lockedAuthoritative ? undefined : data.warning,
          loading: false,
          aiEnriching: false,
          error: undefined,
        };
      });
    } catch (err: any) {
      if (lookupAbortRef.current !== controller) return;
      if (err?.name === 'AbortError' && !timedOut) return;

      const fallbackWarning = timedOut
        ? 'AI 语境补充超时，已保留本地词典释义'
        : err?.message;

      // If ECDICT or Stage 1~3 already rendered authoritative meaning, never overwrite it!
      if (hasAuthoritativeMeaning) {
        const sentCn =
          existingParagraphZh ||
          (sentence && sentence.toLowerCase() !== cleanWord.toLowerCase()
            ? await translateClientFallback(sentence)
            : '');
        if (lookupAbortRef.current !== controller) return;
        setLookup((prev) => {
          if (!prev || prev.clickedWord !== cleanWord) return prev;
          return {
            ...prev,
            sentenceCn: prev.sentenceCn || sentCn || '',
            sentenceCnSource:
              prev.sentenceCnSource ||
              (existingParagraphZh ? 'bilingual' : sentCn ? 'fallback' : undefined),
            loading: false,
            aiEnriching: false,
          };
        });
        return;
      }

      // Emergency client-side fallback only when both local Stage 1~3 and ECDICT missed
      const [wordCn, sentCn] = await Promise.all([
        translateClientFallback(cleanWord),
        existingParagraphZh
          ? Promise.resolve(existingParagraphZh)
          : sentence && sentence.toLowerCase() !== cleanWord.toLowerCase()
          ? translateClientFallback(sentence)
          : Promise.resolve(''),
      ]);

      if (lookupAbortRef.current !== controller) return;

      setLookup((prev) => {
        if (!prev || prev.clickedWord !== cleanWord) return prev;
        if (wordCn) {
          return {
            ...prev,
            baseForm: prev.baseForm || cleanWord,
            phonetic: prev.phonetic || `/${cleanWord.toLowerCase()}/`,
            meaning: wordCn,
            sentenceCn: sentCn || '',
            sentenceCnSource: existingParagraphZh ? 'bilingual' : sentCn ? 'fallback' : undefined,
            source: 'public-api',
            warning: fallbackWarning,
            loading: false,
            aiEnriching: false,
            error: undefined,
          };
        }
        return {
          ...prev,
          loading: false,
          aiEnriching: false,
          error: fallbackWarning || '语境查词服务暂不可用，请稍后重试',
        };
      });
    } finally {
      window.clearTimeout(contextTimeoutId);
    }
  };

  const handleSpeakLookup = () => {
    if (!lookup) return;
    stopReadAloud();
    void speak(lookup.clickedWord, 0.95, {
      voice: ttsVoice,
      audioUrl: lookup.audioUrl,
    });
  };

  const handleAddLookupToFSRS = () => {
    if (!lookup) return;
    const wordToSave = lookup.baseForm || lookup.clickedWord;
    const ok = onAddWordToFSRS({
      word: wordToSave,
      phonetic: lookup.phonetic || undefined,
      meaning: (lookup.meaning || '阅读生词').replace(/\s*\n+\s*/g, '；'),
      sentence: lookup.sentence,
      sentenceCn: lookup.sentenceCn || '',
    });
    if (ok) {
      setLookup((prev) => (prev ? { ...prev, added: true } : null));
    }
  };

  const handleCompleteCurrentReading = () => {
    if (!activeArticle) return;
    onCompleteReading(activeArticle);
    setCompletedArticleIds((prev) => {
      const next = new Set(prev);
      next.add(activeArticle.id);
      return next;
    });
  };

  const handleOpenArchivedArticle = (record: ReadingRecord) => {
    stopReadAloud();
    setActiveArticle(record);
    setSubMode(record.source);
    if (record.source === 'custom') {
      setIsEditingCustom(false);
    }
    resetReaderOverlays();
  };

  const renderClickableTokens = (
    textSlice: string,
    paragraphText: string,
    baseCharOffset: number,
    pIndex: number,
    chunkKey: string
  ) => {
    const regex = /([A-Za-z]+(?:['’-][A-Za-z]+)*)/g;
    const nodes: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(textSlice)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(
          <span key={`sep-${chunkKey}-${lastIndex}`}>
            {textSlice.slice(lastIndex, match.index)}
          </span>
        );
      }

      const wordToken = match[0];
      const charOffset = baseCharOffset + match.index;
      const tokenKey = `${pIndex}-${charOffset}`;
      const isTarget =
        activeArticle?.source === 'ai-story' && isTargetWordMatch(wordToken, targetWordSet);
      const isSelected = selectedTokenKey === tokenKey;

      nodes.push(
        <button
          key={tokenKey}
          type="button"
          onClick={() => handleWordClick(wordToken, paragraphText, charOffset, tokenKey, pIndex)}
          className={`inline rounded px-0.5 transition-colors cursor-pointer ${
            isSelected
              ? 'bg-natural-primary text-white font-semibold'
              : isTarget
              ? 'bg-[#e6efd7] text-[#35461b] font-semibold hover:bg-[#d5e5bc]'
              : 'hover:bg-natural-light hover:text-natural-dark'
          }`}
        >
          {wordToken}
        </button>
      );

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < textSlice.length) {
      nodes.push(
        <span key={`tail-${chunkKey}-${lastIndex}`}>{textSlice.slice(lastIndex)}</span>
      );
    }

    return nodes;
  };

  const renderParagraphWithSentences = (paragraphText: string, pIndex: number) => {
    const chunks = paragraphSentences[pIndex] || [];
    if (chunks.length === 0) {
      return renderClickableTokens(paragraphText, paragraphText, 0, pIndex, `p-${pIndex}`);
    }

    return chunks.map((chunk) => {
      const isActiveSentence = activeSentenceIdx === chunk.globalIdx;
      return (
        <span
          key={`sent-${chunk.globalIdx}`}
          ref={(el) => {
            if (el) {
              sentenceRefs.current[chunk.globalIdx] = el;
            } else {
              delete sentenceRefs.current[chunk.globalIdx];
            }
          }}
          className={`transition-colors duration-200 ${
            isActiveSentence
              ? 'bg-[#f4f1de] ring-1 ring-natural-primary/35 rounded-lg px-1 -mx-0.5'
              : ''
          }`}
        >
          {renderClickableTokens(
            chunk.text,
            paragraphText,
            chunk.startOffset,
            pIndex,
            `s-${chunk.globalIdx}`
          )}
        </span>
      );
    });
  };

  const todayKey = getLocalDateKey();
  const isCurrentArchivedToday =
    activeArticle &&
    (completedArticleIds.has(activeArticle.id) ||
      readingHistory.some((r) => r.id === activeArticle.id && r.date === todayKey));

  const showReaderCard =
    activeArticle && (subMode === 'ai-story' || (subMode === 'custom' && !isEditingCustom));

  const isBuiltinArticle = Boolean(
    activeArticle && BUILTIN_STORIES.some((b) => b.id === activeArticle.id)
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Top Mode & Action Card */}
      <div className="rounded-2xl sm:rounded-3xl border border-natural-border/40 bg-white p-4 sm:p-6 shadow-[0_12px_30px_rgba(138,154,91,0.04)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-natural-dark font-serif">
              情景阅读 (Readlang 沉浸练习)
            </h2>
            <p className="text-xs text-natural-muted mt-0.5">
              支持全文跟读高亮、内置精选分级短文，点击任意单词即可查看中文释义并加入 FSRS 复习
            </p>
          </div>

          {/* Sub-mode switcher */}
          <div className="flex items-center rounded-xl bg-natural-light p-1 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => {
                stopReadAloud();
                setSubMode('ai-story');
                if (!activeArticle || activeArticle.source === 'custom') {
                  setActiveArticle(BUILTIN_STORIES[0] || null);
                }
              }}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                subMode === 'ai-story'
                  ? 'bg-white text-natural-dark shadow-sm'
                  : 'text-natural-muted hover:text-natural-dark'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              精选 &amp; AI 故事
            </button>
            <button
              type="button"
              onClick={() => {
                stopReadAloud();
                setSubMode('custom');
                if (activeArticle?.source === 'ai-story') {
                  setActiveArticle(null);
                  setIsEditingCustom(true);
                }
              }}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                subMode === 'custom'
                  ? 'bg-white text-natural-dark shadow-sm'
                  : 'text-natural-muted hover:text-natural-dark'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              粘贴自定义文章
            </button>
          </div>
        </div>

        {/* AI Story Primary CTA + Built-in Ogden 850 Stories */}
        {subMode === 'ai-story' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-natural-light/35 border border-natural-border/30 p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-natural-muted">
                  将自动选取您近 3 天新学或复习的 15~20 个单词，编排为 CEFR A2 趣味短文
                </div>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={handleGenerateStory}
                  className="inline-flex items-center gap-2 rounded-xl bg-natural-primary px-5 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-[0_6px_16px_rgba(138,154,91,0.22)] hover:bg-natural-dark transition-all disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在生成今日小故事...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      用最近学的词生成今日小故事
                    </>
                  )}
                </button>
              </div>

              {/* Lightweight AI Story Visibility Scope Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-natural-border/30 pt-2.5">
                <span className="text-[11px] font-bold text-natural-dark">
                  故事可见范围（生成后可随时调整）：
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAiStoryScope('global')}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                      aiStoryScope === 'global'
                        ? 'border-natural-primary bg-white text-natural-dark shadow-xs'
                        : 'border-natural-border/50 bg-white/50 text-natural-muted hover:text-natural-dark'
                    }`}
                  >
                    <Globe className="h-3 w-3 text-natural-primary" />
                    全局共享（所有用户可见）
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiStoryScope('private')}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                      aiStoryScope === 'private'
                        ? 'border-natural-primary bg-white text-natural-dark shadow-xs'
                        : 'border-natural-border/50 bg-white/50 text-natural-muted hover:text-natural-dark'
                    }`}
                  >
                    <Lock className="h-3 w-3 text-amber-600" />
                    仅自己可见（私有）
                  </button>
                </div>
              </div>
            </div>

            {/* Built-in Graded Stories Shelf */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-natural-dark flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-natural-primary" />
                  内置精选故事（Ogden 850 核心词编写 · 免配置直接读）
                </span>
                <span className="font-mono text-[11px] text-natural-muted">
                  共 {BUILTIN_STORIES.length} 篇
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {BUILTIN_STORIES.map((story, idx) => {
                  const isSelected = activeArticle?.id === story.id;
                  return (
                    <button
                      key={story.id}
                      type="button"
                      onClick={() => handleSelectBuiltinStory(story)}
                      className={`rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-natural-primary bg-[#f3f6ec] shadow-sm'
                          : 'border-natural-border/40 bg-natural-light/20 hover:border-natural-primary/50 hover:bg-natural-light/40'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono text-natural-muted">
                        <span>内置 #{idx + 1} · A2</span>
                        <span>{story.targetWords.length} 核心词</span>
                      </div>
                      <p className="mt-1 text-xs font-bold text-natural-dark font-serif truncate">
                        {story.title}
                      </p>
                      <p className="text-[11px] text-natural-muted truncate">{story.titleCn}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Saved AI Generated Stories History (Global Shared + My Private) */}
            {sortedAiStories.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-natural-light">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-natural-dark flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-natural-primary" />
                    已生成的 AI 故事记录（全局共享 + 我的私有）
                  </span>
                  <span className="font-mono text-[11px] text-natural-muted tabular-nums">
                    {sortedAiStories.length} 篇
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {sortedAiStories.map((story) => {
                    const isSelected = activeArticle?.id === story.id;
                    const isOwner = !story.owner || story.owner === username;
                    const isPrivate = story.scope === 'private';
                    const creatorName = story.owner || username;
                    return (
                      <div
                        key={story.id}
                        className={`rounded-2xl border p-3 transition-all flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'border-natural-primary bg-[#f3f6ec] shadow-xs'
                            : 'border-natural-border/40 bg-natural-light/15 hover:border-natural-primary/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSavedAiStory(story)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {isPrivate ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                <Lock className="h-2.5 w-2.5" />
                                私有 · {creatorName}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[10px] font-semibold text-natural-dark">
                                <Globe className="h-2.5 w-2.5 text-natural-primary" />
                                全局 · {creatorName}
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-natural-muted">
                              {story.targetWords.length} 词 · {formatSavedTime(story.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs font-bold text-natural-dark font-serif truncate">
                            {story.title}
                          </p>
                          {story.titleCn && (
                            <p className="text-[11px] text-natural-muted truncate">{story.titleCn}</p>
                          )}
                        </button>

                        {isOwner && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onToggleAiStoryScope(
                                  story.id,
                                  isPrivate ? 'global' : 'private'
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-natural-border/60 bg-white px-2 py-1 text-[10px] font-semibold text-natural-muted hover:text-natural-dark hover:bg-natural-light cursor-pointer"
                              title={isPrivate ? '切换为全局共享' : '切换为仅自己可见'}
                            >
                              {isPrivate ? '设为全局' : '设为私有'}
                            </button>

                            {confirmDeleteAiId === story.id ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteAiStory(story.id);
                                    if (activeArticle?.id === story.id) {
                                      setActiveArticle(BUILTIN_STORIES[0] || null);
                                    }
                                    setConfirmDeleteAiId(null);
                                  }}
                                  className="rounded-lg bg-natural-coral px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                                >
                                  删
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAiId(null)}
                                  className="rounded-lg bg-natural-light px-2 py-1 text-[10px] font-semibold text-natural-dark cursor-pointer"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAiId(story.id)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-natural-muted hover:bg-natural-coral/10 hover:text-natural-coral transition-colors cursor-pointer shrink-0"
                                title="删除这条 AI 故事"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {fallbackNotice && subMode === 'ai-story' && (
          <div className="flex items-start gap-2 rounded-2xl border border-natural-primary/30 bg-[#f3f6ec] px-4 py-2.5 text-xs font-medium text-natural-dark">
            <Info className="h-4 w-4 shrink-0 text-natural-primary mt-0.5" />
            <span>{fallbackNotice}</span>
          </div>
        )}

        {generateError && subMode === 'ai-story' && (
          <div className="flex items-start gap-2 rounded-2xl border border-natural-coral/30 bg-natural-coral/10 px-4 py-3 text-xs font-semibold text-natural-coral">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{generateError}</span>
          </div>
        )}

        {/* Custom Paste Form + Saved Custom Articles Library */}
        {subMode === 'custom' && (
          <div className="space-y-4 pt-1">
            {isEditingCustom && (
              <form onSubmit={handleLoadCustomArticle} className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="文章标题（可选，例如：VOA News Short Story）"
                    className="flex-1 rounded-xl border border-natural-border/70 bg-natural-light/20 px-3.5 py-2 text-sm font-semibold text-natural-dark placeholder-natural-muted/60 focus:border-natural-primary focus:bg-white focus:outline-none"
                  />

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    onChange={handleImportTextFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-natural-border bg-natural-light/40 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5 text-natural-primary" />
                    导入 .txt / .md 文件
                  </button>
                </div>

                {fileImportNotice && (
                  <p className="text-xs font-medium text-natural-primary bg-[#f3f6ec] border border-natural-primary/25 rounded-xl px-3 py-2">
                    {fileImportNotice}
                  </p>
                )}

                <textarea
                  rows={6}
                  required
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder="在此粘贴任意英文短文或新闻段落，支持导入 .txt / .md 文件、自动保存、全文朗读与点词翻译..."
                  className="w-full rounded-2xl border border-natural-border/70 bg-natural-light/20 px-4 py-3 text-sm leading-relaxed text-natural-dark placeholder-natural-muted/60 focus:border-natural-primary focus:bg-white focus:outline-none"
                />

                {/* Visibility Scope Selector (Default: global) */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-natural-border/50 bg-natural-light/20 px-3.5 py-2.5">
                  <span className="text-xs font-bold text-natural-dark">可见范围：</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomScope('global')}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        customScope === 'global'
                          ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark shadow-xs'
                          : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5 text-natural-primary" />
                      全局共享（所有登录用户可见）
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomScope('private')}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        customScope === 'private'
                          ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark shadow-xs'
                          : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                      }`}
                    >
                      <Lock className="h-3.5 w-3.5 text-amber-600" />
                      仅自己可见（私有）
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-natural-muted font-mono">
                    {customText.trim()
                      ? `约 ${(customText.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || []).length} 词`
                      : '保存后将自动加入下方“自定义文章库”'}
                  </span>
                  <button
                    type="submit"
                    disabled={!customText.trim()}
                    className="inline-flex items-center gap-2 rounded-xl bg-natural-primary px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-natural-dark transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <BookOpen className="h-4 w-4" />
                    保存并开始阅读
                  </button>
                </div>
              </form>
            )}

            {/* Shared + My Custom Articles Library */}
            <div className="space-y-2.5 pt-2 border-t border-natural-light">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-natural-dark flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-natural-primary" />
                  自定义文章库（全局共享 + 我的私有）
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-natural-muted tabular-nums">
                    共 {customArticles.length} 篇
                  </span>
                  {!isEditingCustom && (
                    <button
                      type="button"
                      onClick={() => {
                        stopReadAloud();
                        setIsEditingCustom(true);
                        setCustomTitle('');
                        setCustomText('');
                        setCustomScope('global');
                        setFileImportNotice(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-natural-light/60 px-2.5 py-1 text-[11px] font-semibold text-natural-dark hover:bg-natural-light cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      新建 / 导入
                    </button>
                  )}
                </div>
              </div>

              {customArticles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-natural-border/70 bg-natural-light/15 px-4 py-4 text-center text-xs text-natural-muted">
                  暂无已保存的自定义文章，粘贴英文短文或导入 .txt / .md 文件并点击“保存并开始阅读”即可持久化收藏。
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {customArticles.map((art) => {
                    const isSelected = activeArticle?.id === art.id && !isEditingCustom;
                    const wc = countEnglishWords(art.paragraphs);
                    const isOwner = !art.owner || art.owner === username;
                    const isPrivate = art.scope === 'private';
                    return (
                      <div
                        key={art.id}
                        className={`rounded-2xl border p-3.5 transition-all flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'border-natural-primary bg-[#f3f6ec] shadow-xs'
                            : 'border-natural-border/40 bg-natural-light/15 hover:border-natural-primary/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSavedCustomArticle(art)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {isPrivate ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                <Lock className="h-2.5 w-2.5" />
                                私有
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[10px] font-semibold text-natural-dark">
                                <Globe className="h-2.5 w-2.5 text-natural-primary" />
                                全局{!isOwner && art.owner ? ` · ${art.owner}` : ''}
                              </span>
                            )}
                          </div>
                          <p className="text-xs sm:text-sm font-bold text-natural-dark font-serif truncate">
                            {art.title}
                          </p>
                          <div className="flex items-center gap-2.5 mt-1 text-[11px] font-mono text-natural-muted">
                            <span>{wc} 词</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatSavedTime(art.createdAt)}
                            </span>
                          </div>
                        </button>

                        {isOwner && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onToggleCustomArticleScope(
                                  art.id,
                                  isPrivate ? 'global' : 'private'
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-natural-border/60 bg-white px-2 py-1 text-[10px] font-semibold text-natural-muted hover:text-natural-dark hover:bg-natural-light cursor-pointer"
                              title={isPrivate ? '设为全局共享' : '设为仅自己可见'}
                            >
                              {isPrivate ? '设为全局' : '设为私有'}
                            </button>

                            {confirmDeleteCustomId === art.id ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteCustomArticle(art.id);
                                    if (activeArticle?.id === art.id) {
                                      setActiveArticle(null);
                                      setIsEditingCustom(true);
                                    }
                                    setConfirmDeleteCustomId(null);
                                  }}
                                  className="rounded-lg bg-natural-coral px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                                >
                                  确认
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCustomId(null)}
                                  className="rounded-lg bg-natural-light px-2 py-1 text-[10px] font-semibold text-natural-dark cursor-pointer"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCustomId(art.id)}
                                className="flex h-7 w-7 items-center justify-center rounded-xl text-natural-muted hover:bg-natural-coral/10 hover:text-natural-coral transition-colors cursor-pointer shrink-0"
                                title="删除文章"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Active Reader Article Card */}
      {showReaderCard && activeArticle && (
        <div className="rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-5 sm:p-8 shadow-[0_20px_50px_rgba(138,154,91,0.06)] space-y-5">
          {/* Article Title & Controls */}
          <div className="flex flex-col gap-3 border-b border-natural-light pb-4">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-natural-primary font-mono">
                    {activeArticle.source === 'custom'
                      ? '自定义短文阅读'
                      : isBuiltinArticle
                      ? '内置精选故事 · Ogden 850 (CEFR A2)'
                      : 'AI 定制故事 · CEFR A2'}
                  </span>
                  {(activeArticle.source === 'custom' ||
                    (activeArticle.source === 'ai-story' && !isBuiltinArticle)) && (
                    activeArticle.scope === 'private' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        <Lock className="h-2.5 w-2.5" />
                        仅自己可见
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[10px] font-semibold text-natural-dark">
                        <Globe className="h-2.5 w-2.5 text-natural-primary" />
                        全局共享
                        {activeArticle.owner ? ` · ${activeArticle.owner}` : ''}
                      </span>
                    )
                  )}
                </div>
                <h3 className="text-xl sm:text-2xl font-bold text-natural-dark font-serif mt-1">
                  {activeArticle.title}
                </h3>
                {showTranslations && activeArticle.titleCn && (
                  <p className="text-sm text-natural-muted font-serif italic mt-1">
                    {activeArticle.titleCn}
                  </p>
                )}
              </div>

              {/* Right Controls: Full-Text Read-Aloud Bar + Translation/Edit */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Full-Text Read-Aloud Bar */}
                <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-natural-border/60 bg-natural-light/30 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={handleTogglePlayPause}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      speechStatus === 'playing'
                        ? 'bg-natural-primary text-white'
                        : 'bg-white text-natural-dark hover:bg-natural-light shadow-xs'
                    }`}
                  >
                    {speechStatus === 'playing' ? (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        暂停
                      </>
                    ) : speechStatus === 'paused' ? (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        继续朗读
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-natural-primary" />
                        朗读全文
                      </>
                    )}
                  </button>

                  {speechStatus !== 'idle' && (
                    <button
                      type="button"
                      onClick={stopReadAloud}
                      className="inline-flex items-center justify-center rounded-lg p-1 text-natural-muted hover:bg-white hover:text-natural-dark transition-colors cursor-pointer"
                      title="停止朗读"
                      aria-label="停止朗读"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  )}

                  <div className="flex items-center gap-0.5 border-l border-natural-border/50 pl-1.5">
                    {SPEECH_RATES.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => handleChangeSpeechRate(rate)}
                        className={`rounded-md px-1.5 py-0.5 text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                          speechRate === rate
                            ? 'bg-natural-primary/15 text-natural-dark'
                            : 'text-natural-muted hover:text-natural-dark'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isTranslating}
                  onClick={handleToggleTranslations}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-natural-border/60 bg-natural-light/40 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isTranslating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-natural-primary" />
                      AI 翻译中...
                    </>
                  ) : showTranslations ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      隐藏译文
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      显示译文
                    </>
                  )}
                </button>

                {activeArticle.source === 'custom' &&
                  (!activeArticle.owner || activeArticle.owner === username) && (
                    <button
                      type="button"
                      onClick={() => {
                        stopReadAloud();
                        setCustomTitle(activeArticle.title);
                        setCustomText(activeArticle.paragraphs.map((p) => p.en).join('\n\n'));
                        setCustomScope(activeArticle.scope === 'private' ? 'private' : 'global');
                        setIsEditingCustom(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-natural-border/60 bg-natural-light/40 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      编辑原文
                    </button>
                  )}
              </div>
            </div>
          </div>

          {translateError && (
            <div className="flex items-start justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs font-medium text-amber-900">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <span>{translateError}</span>
              </div>
              <button
                type="button"
                onClick={() => setTranslateError(null)}
                className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
                aria-label="关闭翻译提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Target words list for AI / Built-in story */}
          {activeArticle.source === 'ai-story' && activeArticle.targetWords.length > 0 && (
            <div className="rounded-2xl bg-natural-light/30 border border-natural-border/30 px-4 py-3 text-xs">
              <span className="font-bold text-natural-dark">
                目标词高亮 ({activeArticle.targetWords.length} 词)：
              </span>
              <span className="text-natural-muted leading-relaxed">
                {activeArticle.targetWords.join(' · ')}
              </span>
            </div>
          )}

          {/* Story / Article Paragraphs */}
          <div className="space-y-5">
            {activeArticle.paragraphs.map((p, idx) => (
              <div key={idx} className="space-y-2">
                <p className="text-base sm:text-lg leading-[1.9] text-natural-dark font-serif select-text">
                  {renderParagraphWithSentences(p.en, idx)}
                </p>
                <AnimatePresence>
                  {showTranslations && p.zh && (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="text-xs sm:text-sm text-natural-muted leading-relaxed pl-3 border-l-2 border-natural-primary/40"
                    >
                      {p.zh}
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>

          {/* Bottom Complete Reading Check-in Bar */}
          <div className="pt-4 border-t border-natural-light flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-natural-muted">
              提示：点击任意英文单词即可查看中文释义，并一键加入 FSRS 生词队列
            </p>
            <button
              type="button"
              onClick={handleCompleteCurrentReading}
              className={`inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3 text-sm font-semibold transition-all cursor-pointer shrink-0 ${
                isCurrentArchivedToday || todayReadingDone
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'
                  : 'bg-natural-primary text-white shadow-[0_8px_20px_rgba(138,154,91,0.22)] hover:bg-natural-dark'
              }`}
            >
              <CheckCircle2 className="h-4.5 w-4.5" />
              {isCurrentArchivedToday
                ? '已完成今日阅读 ✓ 已归档'
                : todayReadingDone
                ? '完成今日阅读（记录本篇归档）'
                : '完成今日阅读'}
            </button>
          </div>
        </div>
      )}

      {/* Historical Reading Archive */}
      {readingHistory.length > 0 && (
        <div className="rounded-2xl sm:rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_12px_30px_rgba(138,154,91,0.04)] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-natural-dark flex items-center gap-2">
              <Archive className="h-4 w-4 text-natural-primary" />
              历史阅读归档
            </h3>
            <span className="text-xs font-mono text-natural-muted tabular-nums">
              共 {readingHistory.length} 篇
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {readingHistory.slice(0, 8).map((item) => {
              const histKey = `${item.id}_${item.date}`;
              return (
                <div
                  key={histKey}
                  className={`rounded-2xl border p-3.5 transition-all flex items-center justify-between gap-2 ${
                    activeArticle?.id === item.id
                      ? 'border-natural-primary bg-natural-light/40'
                      : 'border-natural-border/40 bg-natural-light/15 hover:border-natural-primary/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenArchivedArticle(item)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-natural-muted font-mono">
                      <span>{item.source === 'ai-story' ? '精选 / AI 故事' : '自定义短文'}</span>
                      <span>{item.date}</span>
                    </div>
                    <p className="text-xs sm:text-sm font-bold text-natural-dark font-serif mt-1 truncate">
                      {item.title}
                    </p>
                  </button>

                  {onDeleteReadingHistory &&
                    (confirmDeleteHistoryKey === histKey ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteReadingHistory(item.id, item.date);
                            setConfirmDeleteHistoryKey(null);
                          }}
                          className="rounded-lg bg-natural-coral px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                        >
                          删
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHistoryKey(null)}
                          className="rounded-lg bg-natural-light px-2 py-1 text-[10px] font-semibold text-natural-dark cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteHistoryKey(histKey)}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-natural-muted hover:bg-natural-coral/10 hover:text-natural-coral transition-colors cursor-pointer shrink-0"
                        title="删除阅读归档"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Floating Word Lookup Card */}
      <AnimatePresence>
        {lookup && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            className="fixed bottom-20 md:bottom-6 left-3 right-3 md:left-auto md:right-6 z-40 md:w-96 rounded-2xl sm:rounded-3xl border border-natural-border bg-white p-4 sm:p-5 shadow-[0_20px_60px_rgba(74,90,42,0.18)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-lg font-extrabold text-natural-dark font-serif">
                    {lookup.clickedWord}
                  </h4>
                  {lookup.baseForm &&
                    lookup.baseForm.toLowerCase() !== lookup.clickedWord.toLowerCase() && (
                      <span className="text-xs font-mono text-natural-muted">
                        (原形: {lookup.baseForm})
                      </span>
                    )}
                </div>

                <div className="mt-1 flex items-center gap-2">
                  {lookup.phonetic && (
                    <span className="font-mono text-xs font-semibold text-natural-primary bg-natural-light/60 px-2 py-0.5 rounded">
                      {lookup.phonetic}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSpeakLookup}
                    className="inline-flex items-center gap-1 rounded-full bg-natural-light/60 px-2.5 py-1 text-[11px] font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
                    title="朗读发音"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    发音
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setLookup(null);
                  setSelectedTokenKey(null);
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-natural-muted hover:bg-natural-light hover:text-natural-dark transition-colors cursor-pointer"
                aria-label="关闭查词浮窗"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2.5 border-t border-natural-light pt-3">
              {lookup.loading && !lookup.meaning ? (
                <div className="flex items-center gap-2 text-xs text-natural-muted py-2">
                  <Loader2 className="h-4 w-4 animate-spin text-natural-primary" />
                  <span>正在查询中文释义与原句语境...</span>
                </div>
              ) : lookup.error && !lookup.meaning ? (
                <p className="text-xs font-medium text-natural-coral">{lookup.error}</p>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-semibold text-natural-muted">
                      <span className="inline-flex items-center gap-1.5">
                        {lookup.source === 'ecdict' ? (
                          <span className="rounded bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[#35461b]">
                            本地 ECDICT 词典
                          </span>
                        ) : lookup.source === 'local' ? (
                          <span className="rounded bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[#35461b]">
                            本地词库
                          </span>
                        ) : lookup.source === 'groq' ? (
                          `AI 语境释义 (Groq 极速${lookup.aiFallbackUsed ? ' · 自动切换' : ''})`
                        ) : lookup.source === 'deepseek-flash' ? (
                          `AI 语境释义 (deepseek-flash${lookup.aiFallbackUsed ? ' · 自动切换' : ''})`
                        ) : lookup.source === 'gemini' ? (
                          `AI 语境释义 (Gemini${lookup.aiFallbackUsed ? ' · 自动切换' : ''})`
                        ) : lookup.source === 'cache' ? (
                          '词库缓存释义'
                        ) : (
                          '在线词典释义'
                        )}
                      </span>
                      {(lookup.loading || lookup.aiEnriching) && (
                        <span className="inline-flex items-center gap-1 text-natural-primary">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          AI 补充语境中...
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-natural-dark mt-1 whitespace-pre-line">
                      {lookup.meaning}
                    </p>
                  </div>

                  {/* Independent AI / Bilingual Sentence Context Section */}
                  <div className="rounded-xl bg-natural-light/35 border border-natural-border/30 p-2.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-natural-muted">
                      <span>原句语境简析与中文翻译</span>
                      <span>
                        {lookup.sentenceCnSource === 'bilingual'
                          ? '双语原文'
                          : lookup.aiEngine === 'groq'
                          ? 'Groq'
                          : lookup.aiEngine === 'deepseek-flash'
                          ? 'DeepSeek'
                          : lookup.aiEngine === 'gemini'
                          ? 'Gemini'
                          : lookup.sentenceCnSource === 'ai'
                          ? 'AI 语境'
                          : ''}
                      </span>
                    </div>
                    <p className="text-natural-dark font-medium leading-relaxed">
                      {lookup.sentence}
                    </p>
                    {lookup.aiContextMeaning &&
                      (lookup.source === 'local' || lookup.source === 'ecdict') && (
                        <p className="text-[11px] font-semibold text-natural-primary">
                          语境简析：{lookup.aiContextMeaning}
                        </p>
                      )}
                    {lookup.sentenceCn && (
                      <p className="text-natural-muted italic">{lookup.sentenceCn}</p>
                    )}
                  </div>

                  {lookup.warning && (
                    <p className="text-[11px] text-natural-muted/80 leading-snug">
                      提示：已自动切换为离线/免费词典释义（{lookup.warning}）
                    </p>
                  )}
                </>
              )}

              <button
                type="button"
                disabled={(lookup.loading && !lookup.meaning) || lookup.added}
                onClick={handleAddLookupToFSRS}
                className={`w-full flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                  lookup.added
                    ? 'bg-emerald-600 text-white'
                    : 'bg-natural-primary text-white hover:bg-natural-dark disabled:opacity-50'
                }`}
              >
                {lookup.added ? (
                  <>
                    <Check className="h-4 w-4" />
                    已加入 FSRS 复习队列
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    加入 FSRS 复习（词 + 原句）
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
