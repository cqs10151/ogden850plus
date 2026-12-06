import React, { useEffect, useState, useMemo } from 'react';
import { Volume2, Eye, RotateCcw, BookmarkX } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Word, SerializedFSRSCard } from '../types';
import { speak, fetchWordDetails, DictionaryData } from '../utils/audio';
import {
  getRatingPreviews,
  getCardStateLabel,
  Rating,
  type Grade,
} from '../utils/fsrs';

interface FSRSReviewCardProps {
  word: Word;
  card: SerializedFSRSCard;
  dueIndex: number;
  totalDue: number;
  isInNotebook: boolean;
  onRate: (grade: Grade) => void;
  onRemoveFromNotebook?: (wordId: number) => void;
}

export default function FSRSReviewCard({
  word,
  card,
  dueIndex,
  totalDue,
  isInNotebook,
  onRate,
  onRemoveFromNotebook,
}: FSRSReviewCardProps) {
  const [revealed, setRevealed] = useState(false);
  const [details, setDetails] = useState<DictionaryData | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Reset reveal state when switching to a new word/card
  useEffect(() => {
    setRevealed(false);
  }, [word.id, card.reps, card.last_review]);

  // Fetch phonetic and auto-pronounce word
  useEffect(() => {
    let active = true;
    const loadDetails = async () => {
      setLoadingDetails(true);
      const data = await fetchWordDetails(word.word);
      if (active) {
        setDetails(data);
        setLoadingDetails(false);
        speak(word.word);
      }
    };
    loadDetails();
    return () => {
      active = false;
    };
  }, [word.id, word.word]);

  // Compute live FSRS interval previews for the 4 ratings
  const previews = useMemo(() => {
    return getRatingPreviews(card, new Date());
  }, [card]);

  // Keyboard shortcuts: Space/Enter to reveal, 1-4 to grade when revealed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing inside an input/textarea
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        setRevealed(true);
        return;
      }

      if (revealed) {
        if (e.key === '1') {
          e.preventDefault();
          onRate(Rating.Again);
        } else if (e.key === '2') {
          e.preventDefault();
          onRate(Rating.Hard);
        } else if (e.key === '3') {
          e.preventDefault();
          onRate(Rating.Good);
        } else if (e.key === '4') {
          e.preventDefault();
          onRate(Rating.Easy);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [revealed, onRate]);

  const handleSpeakWord = () => {
    if (details?.audioUrl) {
      const audio = new Audio(details.audioUrl);
      audio.play().catch(() => speak(word.word));
    } else {
      speak(word.word);
    }
  };

  const handleSpeakSentence = () => {
    speak(word.en_example, 0.9);
  };

  const renderHighlightedSentence = () => {
    const text = word.en_example;
    const target = word.word.trim();
    if (!target) {
      return <span className="font-serif">{text}</span>;
    }

    const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedTarget})`, 'gi');
    const parts = text.split(regex);

    return (
      <span className="font-serif">
        {parts.map((part, index) =>
          part.toLowerCase() === target.toLowerCase() ? (
            <span
              key={index}
              className="rounded-md bg-natural-light border border-natural-border/40 px-1.5 py-0.5 font-extrabold text-natural-dark"
            >
              {part}
            </span>
          ) : (
            <span key={index}>{part}</span>
          )
        )}
      </span>
    );
  };

  const buttonStyleForGrade = (grade: Grade) => {
    switch (grade) {
      case Rating.Again:
        return 'border-natural-coral/35 bg-natural-coral/8 text-natural-coral hover:bg-natural-coral hover:text-white';
      case Rating.Hard:
        return 'border-amber-300/70 bg-amber-50/70 text-amber-800 hover:bg-amber-600 hover:text-white';
      case Rating.Good:
        return 'border-natural-primary/40 bg-natural-light/70 text-natural-dark hover:bg-natural-primary hover:text-white';
      case Rating.Easy:
        return 'border-emerald-300/70 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-600 hover:text-white';
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-6 text-center w-full">
      {/* Unboxed quiet metadata bar */}
      <div className="mb-3 sm:mb-4 flex flex-wrap items-center justify-center gap-2 text-xs text-natural-muted font-medium">
        <span className="font-semibold text-natural-dark">FSRS 记忆复习</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">
          待复习 {dueIndex + 1} / {totalDue}
        </span>
        <span aria-hidden="true">·</span>
        <span>状态: {getCardStateLabel(card.state)}</span>
        {card.reps > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">已复习 {card.reps} 次</span>
          </>
        )}
      </div>

      {/* Main Flashcard */}
      <motion.div
        key={word.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-xl rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-5 sm:p-8 shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
      >
        {/* Word Prompt */}
        <div className="py-2 sm:py-4">
          <h3
            onClick={handleSpeakWord}
            className="cursor-pointer font-serif text-3xl sm:text-5xl font-extrabold tracking-tight text-natural-dark transition-colors hover:text-natural-primary active:scale-95"
          >
            {word.word}
          </h3>

          <div className="mt-2.5 sm:mt-3 flex items-center justify-center gap-2">
            {loadingDetails && !word.phonetic ? (
              <div className="h-5 w-20 animate-pulse rounded bg-natural-light" />
            ) : (
              <span className="font-mono text-xs sm:text-sm font-semibold text-natural-primary bg-natural-light/50 px-2.5 py-0.5 rounded-md border border-natural-border/20">
                {word.phonetic || details?.phonetic || `/${word.word.toLowerCase()}/`}
              </span>
            )}
            <button
              type="button"
              onClick={handleSpeakWord}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-natural-light/50 text-natural-muted transition-all hover:bg-natural-light hover:text-natural-dark active:scale-90 cursor-pointer"
              title="朗读单词发音"
            >
              <Volume2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <hr className="my-4 sm:my-5 border-natural-light" />

        {/* Answer Area */}
        <AnimatePresence mode="wait">
          {!revealed ? (
            <motion.div
              key="hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="py-4 sm:py-6 space-y-4"
            >
              <p className="text-xs sm:text-sm text-natural-muted font-serif italic">
                先在脑海中回忆该单词的中文释义与例句用法
              </p>
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="mx-auto inline-flex items-center gap-2 rounded-2xl bg-natural-primary px-7 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark active:scale-95 cursor-pointer"
              >
                <Eye className="h-4 w-4" />
                显示答案与例句
              </button>
              <p className="hidden sm:block text-[11px] text-natural-muted/80 font-mono">
                按空格键或回车键快速显示
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="revealed"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-4 sm:space-y-5"
            >
              {/* Chinese Meaning */}
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-natural-muted">中文释义</p>
                <p className="text-xl sm:text-2xl font-bold text-natural-dark font-serif italic">
                  {word.def_zh ? `“ ${word.def_zh} ”` : '暂无中文释义'}
                </p>
              </div>

              {/* Example Sentence */}
              {word.en_example.trim() ? (
                <div className="rounded-2xl bg-natural-light/40 border border-natural-border/30 p-3.5 sm:p-4 text-left space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm sm:text-base font-semibold text-natural-dark leading-relaxed">
                      {renderHighlightedSentence()}
                    </p>
                    <button
                      type="button"
                      onClick={handleSpeakSentence}
                      className="shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-white text-natural-muted border border-natural-border/40 hover:text-natural-dark transition-colors cursor-pointer"
                      title="朗读例句"
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                  </div>
                  {word.zh_example.trim() && (
                    <p className="text-xs sm:text-sm text-natural-muted font-serif italic">
                      {word.zh_example}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-natural-muted italic">该词条暂未附带例句</p>
              )}

              {/* 4 FSRS Rating Buttons with live interval previews */}
              <div className="pt-1">
                <p className="text-xs font-semibold text-natural-muted mb-2.5">
                  请评估你的记忆清晰度（点击即安排下次复习）
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  {previews.map((p, idx) => (
                    <button
                      key={p.grade}
                      type="button"
                      onClick={() => onRate(p.grade)}
                      className={`group flex flex-col items-center justify-center rounded-2xl border px-3 py-3 min-h-[68px] transition-all duration-150 active:scale-95 cursor-pointer ${buttonStyleForGrade(
                        p.grade
                      )}`}
                    >
                      <span className="text-sm font-bold leading-tight whitespace-nowrap">
                        {p.label}
                        <span className="ml-1 text-[11px] font-medium opacity-75">
                          ({p.enLabel})
                        </span>
                      </span>
                      <span className="mt-1 font-mono text-xs font-semibold tabular-nums opacity-90">
                        {p.intervalText}
                      </span>
                      <span className="hidden sm:inline-block mt-0.5 text-[10px] font-mono opacity-55">
                        按键 {idx + 1}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional secondary actions */}
              <div className="flex items-center justify-between pt-1 text-xs text-natural-muted">
                <button
                  type="button"
                  onClick={() => setRevealed(false)}
                  className="inline-flex items-center gap-1 hover:text-natural-dark transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  收起答案
                </button>
                {isInNotebook && onRemoveFromNotebook && (
                  <button
                    type="button"
                    onClick={() => onRemoveFromNotebook(word.id)}
                    className="inline-flex items-center gap-1 text-natural-muted hover:text-natural-primary transition-colors cursor-pointer"
                  >
                    <BookmarkX className="h-3.5 w-3.5" />
                    移出拼写错题本
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <p className="mt-3 text-[11px] text-natural-muted font-mono">
        FSRS 目标记忆率 88% · 科学调度下次复习时间
      </p>
    </div>
  );
}
