import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Bookmark,
  BookmarkX,
  Volume2,
  RotateCcw,
  Eye,
} from 'lucide-react';
import { Word, Stage4Mode } from '../types';
import { speak } from '../utils/audio';
import { playCorrectSound, playWrongSound } from '../utils/sound';
import { motion } from 'motion/react';

interface SentenceSpellProps {
  word: Word;
  isInNotebook: boolean;
  removeFromNotebook: (wordId: number) => void;
  addToNotebook: (wordId: number) => void;
  onFinishCycle: () => void;
  stage4Mode: Stage4Mode;
  onChangeStage4Mode: (mode: Stage4Mode) => void;
  soundEnabled: boolean;
}

interface TileItem {
  id: string;
  text: string;
}

interface ClozeMatch {
  before: string;
  target: string;
  after: string;
  foundInSentence: boolean;
}

function buildSentenceTiles(sentence: string): TileItem[] {
  const rawTokens = sentence.trim().split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) return [];

  // Keep tile count comfortable on mobile by pairing short glue words if sentence is long (> 11 tokens)
  let chunks: string[] = rawTokens;
  if (rawTokens.length > 11) {
    const glueWords = new Set([
      'a', 'an', 'the', 'in', 'on', 'at', 'to', 'of', 'for', 'by', 'with',
      'is', 'are', 'was', 'were', 'am', 'be', 'it', 'i', 'he', 'she', 'we',
      'they', 'you', 'my', 'his', 'her', 'our', 'their', 'and', 'or', 'but',
    ]);
    const grouped: string[] = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const curr = rawTokens[i];
      const cleanCurr = curr.replace(/[^a-zA-Z]/g, '').toLowerCase();
      if (glueWords.has(cleanCurr) && i + 1 < rawTokens.length && grouped.length + (rawTokens.length - i) > 9) {
        grouped.push(`${curr} ${rawTokens[i + 1]}`);
        i += 1;
      } else {
        grouped.push(curr);
      }
    }
    chunks = grouped;
  }

  return chunks.map((text, idx) => ({
    id: `tile-${idx}-${text}`,
    text,
  }));
}

function shuffleTiles(items: TileItem[]): TileItem[] {
  if (items.length <= 1) return [...items];
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  // Ensure shuffled order differs from original when possible
  const sameOrder = arr.every((item, idx) => item.id === items[idx].id);
  if (sameOrder && arr.length >= 2) {
    [arr[0], arr[arr.length - 1]] = [arr[arr.length - 1], arr[0]];
  }
  return arr;
}

function extractClozeMatch(sentence: string, targetWord: string): ClozeMatch {
  const cleanTarget = targetWord.trim();
  if (!sentence.trim() || !cleanTarget) {
    return { before: sentence, target: cleanTarget, after: '', foundInSentence: false };
  }

  const escaped = cleanTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match exact word or common inflections (e.g. walk -> walks/walked/walking, happy -> happily, study -> studied)
  const stem = cleanTarget.length > 3 && cleanTarget.toLowerCase().endsWith('e')
    ? cleanTarget.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    : cleanTarget.length > 3 && cleanTarget.toLowerCase().endsWith('y')
    ? cleanTarget.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    : null;

  const patterns = [
    new RegExp(`\\b(${escaped}(?:s|es|ed|d|ing|er|est|ly)?)\\b`, 'i'),
    ...(stem ? [new RegExp(`\\b(${stem}(?:ies|ied|ing|ed|es|ily|er|est))\\b`, 'i')] : []),
  ];

  for (const regex of patterns) {
    const match = regex.exec(sentence);
    if (match && match.index !== undefined) {
      return {
        before: sentence.slice(0, match.index),
        target: match[1],
        after: sentence.slice(match.index + match[1].length),
        foundInSentence: true,
      };
    }
  }

  return {
    before: sentence,
    target: cleanTarget,
    after: '',
    foundInSentence: false,
  };
}

function normalizeStr(str: string): string {
  return str
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()?'"’‘“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function SentenceSpell({
  word,
  isInNotebook,
  removeFromNotebook,
  addToNotebook,
  onFinishCycle,
  stage4Mode,
  onChangeStage4Mode,
  soundEnabled,
}: SentenceSpellProps) {
  const [attempts, setAttempts] = useState(0);
  const [status, setStatus] = useState<'pending' | 'correct' | 'failed'>('pending');
  const [removed, setRemoved] = useState(false);
  const [showTempHint, setShowTempHint] = useState(false);
  const [wrongFeedback, setWrongFeedback] = useState<string | null>(null);

  // Mode A (Cloze) state
  const [clozeInput, setClozeInput] = useState('');
  const clozeInputRef = useRef<HTMLInputElement>(null);

  // Mode B (Word Tiles) state
  const orderedTiles = useMemo(() => buildSentenceTiles(word.en_example), [word.en_example]);
  const [poolTiles, setPoolTiles] = useState<TileItem[]>([]);
  const [selectedTiles, setSelectedTiles] = useState<TileItem[]>([]);

  const hintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clozeMatch = useMemo(
    () => extractClozeMatch(word.en_example, word.word),
    [word.en_example, word.word]
  );

  // Reset state when word changes
  useEffect(() => {
    setAttempts(0);
    setStatus('pending');
    setRemoved(false);
    setShowTempHint(false);
    setWrongFeedback(null);
    setClozeInput('');
    setSelectedTiles([]);
    setPoolTiles(shuffleTiles(orderedTiles));

    if (stage4Mode === 'cloze') {
      setTimeout(() => clozeInputRef.current?.focus(), 100);
    }

    return () => {
      if (hintTimeoutRef.current) clearTimeout(hintTimeoutRef.current);
    };
  }, [word, orderedTiles, stage4Mode]);

  const hasExample = word.en_example.trim().length > 0;

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditableInput =
        (target?.tagName === 'INPUT' && !(target as HTMLInputElement).readOnly) ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.code === 'Space' || e.key === ' ') {
        if (!isEditableInput && hasExample) {
          e.preventDefault();
          speak(word.en_example, 0.9);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (!hasExample || status !== 'pending') {
          e.preventDefault();
          onFinishCycle();
        } else if (
          stage4Mode === 'tiles' &&
          poolTiles.length === 0 &&
          selectedTiles.length > 0
        ) {
          e.preventDefault();
          const assembled = selectedTiles.map((t) => t.text).join(' ');
          if (normalizeStr(assembled) === normalizeStr(word.en_example)) {
            setStatus('correct');
            setWrongFeedback(null);
            playCorrectSound(soundEnabled);
            speak(word.en_example, 0.9);
          } else {
            const nextAttempts = attempts + 1;
            setAttempts(nextAttempts);
            playWrongSound(soundEnabled);
            if (nextAttempts >= 3) {
              setStatus('failed');
              setWrongFeedback(null);
              addToNotebook(word.id);
              speak(word.en_example, 0.9);
            } else {
              setWrongFeedback('语序还差一点点，请调整词块顺序后再试');
            }
          }
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    status,
    hasExample,
    onFinishCycle,
    word.en_example,
    word.id,
    stage4Mode,
    poolTiles.length,
    selectedTiles,
    attempts,
    soundEnabled,
    addToNotebook,
  ]);

  const handleShowHint = () => {
    if (status !== 'pending') return;
    if (hintTimeoutRef.current) clearTimeout(hintTimeoutRef.current);
    setShowTempHint(true);
    hintTimeoutRef.current = setTimeout(() => {
      setShowTempHint(false);
    }, 3000);
  };

  const handleModeSwitch = (nextMode: Stage4Mode) => {
    if (nextMode === stage4Mode) return;
    onChangeStage4Mode(nextMode);
    if (status === 'pending') {
      setWrongFeedback(null);
      if (nextMode === 'cloze') {
        setTimeout(() => clozeInputRef.current?.focus(), 80);
      }
    }
  };

  // Word Tiles interactions
  const handlePickTile = (tile: TileItem) => {
    if (status !== 'pending') return;
    setWrongFeedback(null);
    setSelectedTiles((prev) => [...prev, tile]);
    setPoolTiles((prev) => prev.filter((t) => t.id !== tile.id));
  };

  const handleUnpickTile = (tile: TileItem) => {
    if (status !== 'pending') return;
    setWrongFeedback(null);
    setSelectedTiles((prev) => prev.filter((t) => t.id !== tile.id));
    setPoolTiles((prev) => [...prev, tile]);
  };

  const handleResetTiles = () => {
    if (status !== 'pending') return;
    setWrongFeedback(null);
    setSelectedTiles([]);
    setPoolTiles(shuffleTiles(orderedTiles));
  };

  const markAttemptFailed = (hintText: string) => {
    const nextAttempts = attempts + 1;
    setAttempts(nextAttempts);
    playWrongSound(soundEnabled);

    if (nextAttempts >= 3) {
      setStatus('failed');
      setWrongFeedback(null);
      addToNotebook(word.id);
      speak(word.en_example, 0.9);
    } else {
      setWrongFeedback(hintText);
      if (stage4Mode === 'cloze') {
        clozeInputRef.current?.focus();
      }
    }
  };

  const handleCheckTiles = () => {
    if (status !== 'pending') {
      onFinishCycle();
      return;
    }
    if (selectedTiles.length === 0) return;

    const assembled = selectedTiles.map((t) => t.text).join(' ');
    if (normalizeStr(assembled) === normalizeStr(word.en_example)) {
      setStatus('correct');
      setWrongFeedback(null);
      playCorrectSound(soundEnabled);
      speak(word.en_example, 0.9);
    } else {
      markAttemptFailed('语序还差一点点，请调整词块顺序后再试');
    }
  };

  const handleCheckCloze = (e: React.FormEvent) => {
    e.preventDefault();
    if (status !== 'pending') {
      onFinishCycle();
      return;
    }
    const trimmed = clozeInput.trim().toLowerCase();
    if (!trimmed) return;

    const acceptedTargets = new Set([
      word.word.trim().toLowerCase(),
      clozeMatch.target.trim().toLowerCase(),
    ]);

    if (acceptedTargets.has(trimmed)) {
      setStatus('correct');
      setWrongFeedback(null);
      playCorrectSound(soundEnabled);
      speak(word.en_example, 0.9);
    } else {
      markAttemptFailed(`拼写不太对哦，首字母是 "${clozeMatch.target[0] || word.word[0]}"`);
    }
  };

  const handleRemove = () => {
    removeFromNotebook(word.id);
    setRemoved(true);
  };

  const touchStartX = useRef(0);
  const touchStartY = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (status === 'pending') return;
    const diffX = touchStartX.current - e.changedTouches[0].clientX;
    const diffY = touchStartY.current - e.changedTouches[0].clientY;
    if ((Math.abs(diffX) > 50 && diffX > 0) || (Math.abs(diffY) > 50 && diffY > 0)) {
      onFinishCycle();
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-6 text-center">
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.18 }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full max-w-xl rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-4 sm:p-7 shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
      >
        {/* Top Row: Stage kicker + Mode Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-natural-light">
          <div className="text-left">
            <p className="text-xs font-bold text-natural-dark">
              阶段 4 · {stage4Mode === 'tiles' ? '词块重组拼句' : '核心词挖空填空'}
            </p>
            <p className="text-[11px] text-natural-muted">
              {stage4Mode === 'tiles'
                ? '听发音看中文，点击英文词块排出正确语序'
                : '根据完整例句语境，补全空缺的核心单词'}
            </p>
          </div>

          {/* Mode Switcher */}
          {hasExample && (
            <div className="flex items-center rounded-xl bg-natural-light p-1 shrink-0">
              <button
                type="button"
                onClick={() => handleModeSwitch('tiles')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  stage4Mode === 'tiles'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                词块重组
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('cloze')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  stage4Mode === 'cloze'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                核心词挖空
              </button>
            </div>
          )}
        </div>

        {!hasExample ? (
          <div className="py-6 space-y-4">
            <p className="text-xl font-bold text-natural-dark font-serif">{word.word}</p>
            <p className="text-sm text-natural-muted">
              该导入词条未设置例句，可直接完成本词学习并纳入 FSRS 记忆调度。
            </p>
            <button
              type="button"
              onClick={onFinishCycle}
              className="inline-flex items-center gap-2 rounded-2xl bg-natural-primary px-8 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark active:scale-95 cursor-pointer"
            >
              完成本轮，进入下一个词
              <ChevronRight className="h-4.5 w-4.5" />
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {/* Shared Prompt Header: Audio + Chinese Sentence */}
            <div className="rounded-2xl bg-natural-light/35 border border-natural-border/30 p-3.5 sm:p-4 text-left space-y-2">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-natural-muted mb-0.5">
                    例句中文含义
                  </p>
                  <p className="text-sm sm:text-base font-bold text-natural-dark font-serif leading-relaxed">
                    {word.zh_example.trim() || `包含核心词 ${word.word} (${word.def_zh}) 的例句`}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => speak(word.en_example, 0.9)}
                    className="inline-flex items-center gap-1 rounded-xl bg-white border border-natural-border/50 px-2.5 py-1.5 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer whitespace-nowrap min-h-[36px]"
                    title="朗读例句"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-natural-primary" />
                    听例句
                  </button>
                  {status === 'pending' && (
                    <button
                      type="button"
                      onClick={handleShowHint}
                      className="inline-flex items-center gap-1 rounded-xl bg-white border border-natural-border/50 px-2.5 py-1.5 text-xs font-semibold text-natural-muted hover:text-natural-dark transition-colors cursor-pointer whitespace-nowrap min-h-[36px]"
                      title="临时看原句 3 秒"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      提示
                    </button>
                  )}
                </div>
              </div>

              {showTempHint && (
                <p className="text-xs sm:text-sm font-mono font-semibold text-natural-primary pt-1 border-t border-natural-border/20">
                  {word.en_example}
                </p>
              )}
            </div>

            {/* MODE B: WORD TILES */}
            {stage4Mode === 'tiles' ? (
              <div className="space-y-3.5">
                {/* Assembly Drop Area */}
                <div
                  className={`min-h-[82px] rounded-2xl border p-3 text-left transition-colors ${
                    status === 'correct'
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : status === 'failed'
                      ? 'border-natural-coral/40 bg-natural-coral/5'
                      : 'border-natural-border/60 bg-natural-bg'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold text-natural-muted">
                      已选词块 ({selectedTiles.length}/{orderedTiles.length})
                    </span>
                    {status === 'pending' && selectedTiles.length > 0 && (
                      <button
                        type="button"
                        onClick={handleResetTiles}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-natural-muted hover:text-natural-dark cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        清空重选
                      </button>
                    )}
                  </div>

                  {selectedTiles.length === 0 ? (
                    <p className="text-xs text-natural-muted/75 py-2 text-center">
                      请依次点击下方英文词块，组成完整句子
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedTiles.map((tile) => (
                        <button
                          key={tile.id}
                          type="button"
                          disabled={status !== 'pending'}
                          onClick={() => handleUnpickTile(tile)}
                          className={`rounded-xl border px-3 py-2 text-xs sm:text-sm font-semibold font-serif transition-all min-h-[38px] ${
                            status === 'correct'
                              ? 'border-emerald-300 bg-white text-emerald-800'
                              : status === 'failed'
                              ? 'border-natural-coral/30 bg-white text-natural-coral'
                              : 'border-natural-primary/50 bg-white text-natural-dark hover:bg-natural-coral/10 hover:border-natural-coral/40 active:scale-95 cursor-pointer shadow-xs'
                          }`}
                        >
                          {tile.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Available Word Tiles Pool */}
                {status === 'pending' && (
                  <div className="flex flex-wrap justify-center gap-2 py-1">
                    {poolTiles.map((tile) => (
                      <button
                        key={tile.id}
                        type="button"
                        onClick={() => handlePickTile(tile)}
                        className="rounded-xl border border-natural-border/60 bg-natural-light/45 px-3.5 py-2 text-xs sm:text-sm font-semibold font-serif text-natural-dark hover:bg-natural-light hover:border-natural-primary/50 active:scale-95 transition-all cursor-pointer min-h-[40px]"
                      >
                        {tile.text}
                      </button>
                    ))}
                  </div>
                )}

                {status === 'pending' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-natural-muted font-semibold px-1">
                      <span className="text-natural-coral">{wrongFeedback || '点击已选词块可撤回'}</span>
                      <span className={attempts > 0 ? 'text-natural-coral' : ''}>
                        剩余机会: {3 - attempts} 次
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={poolTiles.length > 0 || selectedTiles.length === 0}
                      onClick={handleCheckTiles}
                      className="w-full rounded-xl bg-natural-primary py-3 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(138,154,91,0.2)] hover:bg-natural-dark active:scale-95 transition-all disabled:opacity-45 cursor-pointer min-h-[44px]"
                    >
                      {poolTiles.length > 0 ? `还剩 ${poolTiles.length} 个词块待选择` : '检查句子语序'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* MODE A: CLOZE (CORE WORD FILL-IN) */
              <form onSubmit={handleCheckCloze} className="space-y-3.5">
                <div className="rounded-2xl border border-natural-border/50 bg-natural-bg p-4 text-left space-y-2">
                  <p className="text-base sm:text-lg font-serif leading-relaxed text-natural-dark">
                    {clozeMatch.foundInSentence ? (
                      <>
                        <span>{clozeMatch.before}</span>
                        <span
                          className={`inline-block min-w-[78px] mx-1 px-2.5 py-0.5 rounded-lg border-b-2 font-mono font-bold text-center transition-colors ${
                            status === 'correct'
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                              : status === 'failed'
                              ? 'bg-natural-coral/10 border-natural-coral text-natural-coral'
                              : 'bg-white border-natural-primary text-natural-primary'
                          }`}
                        >
                          {status !== 'pending'
                            ? clozeMatch.target
                            : clozeInput.trim() || '_'.repeat(Math.max(5, clozeMatch.target.length))}
                        </span>
                        <span>{clozeMatch.after}</span>
                      </>
                    ) : (
                      <span>{word.en_example}</span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-natural-muted">
                    提示：首字母{' '}
                    <span className="font-bold text-natural-primary">
                      {clozeMatch.target[0] || word.word[0]}
                    </span>
                    ，共{' '}
                    <span className="font-bold text-natural-primary">
                      {clozeMatch.target.length}
                    </span>{' '}
                    个字母（{word.def_zh}）
                  </p>
                </div>

                {status === 'pending' && (
                  <>
                    <input
                      ref={clozeInputRef}
                      type="text"
                      enterKeyHint="done"
                      value={clozeInput}
                      onChange={(e) => {
                        setClozeInput(e.target.value);
                        setWrongFeedback(null);
                      }}
                      placeholder="只输入空缺处的英文单词..."
                      className="block w-full rounded-2xl border border-natural-border/60 bg-natural-light/25 px-4 py-3 text-center font-mono text-base sm:text-lg font-bold tracking-wider text-natural-dark focus:border-natural-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-natural-primary/40"
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck="false"
                    />
                    <div className="flex items-center justify-between text-[11px] text-natural-muted font-semibold px-1">
                      <span className="text-natural-coral">{wrongFeedback || '输入完成按回车检查'}</span>
                      <span className={attempts > 0 ? 'text-natural-coral' : ''}>
                        剩余机会: {3 - attempts} 次
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={!clozeInput.trim()}
                      className="w-full rounded-xl bg-natural-primary py-3 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(138,154,91,0.2)] hover:bg-natural-dark active:scale-95 transition-all disabled:opacity-45 cursor-pointer min-h-[48px]"
                    >
                      检查填空
                    </button>
                  </>
                )}
              </form>
            )}

            {/* Shared Correct / Failed Result Feedback */}
            {status === 'correct' && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-50/80 p-3.5 text-emerald-800 border border-emerald-100">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                  <div className="text-left text-xs sm:text-sm font-semibold">
                    <p>例句掌握正确！本词已自动纳入 FSRS 记忆库</p>
                    <p className="text-xs font-serif opacity-85 mt-0.5">{word.en_example}</p>
                  </div>
                </div>

                {isInNotebook && (
                  <div className="rounded-xl border border-natural-border/20 bg-natural-light/30 p-3">
                    {removed ? (
                      <p className="text-xs font-bold text-emerald-600 flex items-center justify-center gap-1">
                        <CheckCircle2 className="h-4 w-4" /> 已将此词移出拼写生词本
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRemove}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-natural-primary hover:bg-natural-dark px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-colors cursor-pointer"
                      >
                        <BookmarkX className="h-3.5 w-3.5" />
                        已掌握此词，移出拼写生词本
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {status === 'failed' && (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center gap-2 rounded-2xl bg-natural-coral/5 border border-natural-coral/20 p-3.5 text-natural-coral">
                  <AlertCircle className="h-5 w-5 shrink-0 text-natural-coral" />
                  <div className="text-left text-xs sm:text-sm font-semibold">
                    <p>已尝试 3 次，正确例句：</p>
                    <p className="text-xs sm:text-sm font-bold font-serif text-natural-coral mt-1 leading-relaxed">
                      “ {word.en_example} ”
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 justify-center text-[11px] font-semibold text-natural-coral bg-natural-coral/10 px-3 py-2 rounded-xl">
                  <Bookmark className="h-3.5 w-3.5 fill-current" />
                  <span>此单词已加入拼写生词本，后续将优先强化</span>
                </div>
              </div>
            )}
          </div>
        )}
      </motion.div>

      {status !== 'pending' && (
        <>
          <button
            type="button"
            onClick={onFinishCycle}
            className="mt-4 sm:mt-6 flex items-center justify-center gap-2 rounded-2xl bg-natural-primary px-8 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark active:scale-95 cursor-pointer min-h-[48px] w-full max-w-xs sm:w-auto"
          >
            完成本轮，进入下一个词
            <ChevronRight className="h-4.5 w-4.5" />
          </button>
          <p className="mt-2.5 text-[10px] text-natural-muted font-mono sm:hidden">
            提示：向左或向上滑卡片，也可快速进入下一个词
          </p>
        </>
      )}

      {hasExample && (
        <p className="mt-3 hidden sm:flex items-center justify-center gap-2 text-[11px] text-natural-muted font-mono">
          <span>快捷键：<kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Space</kbd> 重听例句</span>
          <span>·</span>
          <span><kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Enter</kbd> {status === 'pending' ? '提交答案' : '完成本轮'}</span>
        </p>
      )}
    </div>
  );
}
