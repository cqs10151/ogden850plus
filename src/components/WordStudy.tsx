import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Volume2, CheckCircle2, RefreshCw, FastForward } from 'lucide-react';
import { Word } from '../types';
import { speak, fetchWordDetails, DictionaryData } from '../utils/audio';
import { motion, AnimatePresence } from 'motion/react';

interface WordStudyProps {
  word: Word;
  onNext: () => void;
  onSkipKnown?: () => void;
}

export default function WordStudy({ word, onNext, onSkipKnown }: WordStudyProps) {
  const [details, setDetails] = useState<DictionaryData | null>(null);
  const [loading, setLoading] = useState(false);

  const touchStartX = useRef(0);
  const touchStartY = useRef(0);

  const handleSpeak = useCallback(() => {
    if (details?.audioUrl) {
      const audio = new Audio(details.audioUrl);
      audio.play().catch(() => speak(word.word));
    } else {
      speak(word.word);
    }
  }, [details, word.word]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        handleSpeak();
      } else if (e.key === 'Enter') {
        if (target?.dataset?.shortcutAction === 'skip') return;
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onNext, handleSpeak]);

  useEffect(() => {
    let active = true;
    const loadDetails = async () => {
      setLoading(true);
      const data = await fetchWordDetails(word.word);
      if (active) {
        setDetails(data);
        setLoading(false);
        // Autoplay pronunciation for great immersion
        speak(word.word);
      }
    };
    loadDetails();
    return () => {
      active = false;
    };
  }, [word]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const diffX = touchStartX.current - e.changedTouches[0].clientX;
    const diffY = touchStartY.current - e.changedTouches[0].clientY;
    // Gesture triggers on swipe distance > 50px
    if (Math.abs(diffX) > 50 && diffX > 0) {
      onNext();
    } else if (Math.abs(diffY) > 50 && diffY > 0) {
      onNext();
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-6 text-center">
      {/* Visual Indicator of Phase 1 */}
      <span className="mb-2 sm:mb-4 inline-flex items-center gap-1.5 rounded-full bg-natural-light px-3 py-1 text-xs font-semibold text-natural-dark border border-natural-border/30">
        <span className="h-1.5 w-1.5 rounded-full bg-natural-primary animate-pulse"></span>
        阶段 1：观察学词 (Learn Word)
      </span>

      <AnimatePresence mode="wait">
        <motion.div
          key={word.id}
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ duration: 0.3 }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="w-full max-w-lg rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-4 sm:p-8 shadow-[0_20px_50px_rgba(138,154,91,0.08)] select-none"
        >
          {/* Main Word Typography */}
          <div className="group relative py-3 sm:py-6">
            <h3
              onClick={handleSpeak}
              className="cursor-pointer font-serif text-3xl sm:text-5xl font-extrabold tracking-tight text-natural-dark transition-all hover:text-natural-primary active:scale-95"
            >
              {word.word}
            </h3>

            {/* Pronunciation block */}
            <div className="mt-2.5 sm:mt-3 flex items-center justify-center gap-2">
              {loading && !word.phonetic ? (
                <div className="h-5 w-20 animate-pulse rounded bg-natural-light" />
              ) : (
                <span className="font-mono text-xs sm:text-sm font-semibold text-natural-primary bg-natural-light/50 px-2.5 py-0.5 rounded-md border border-natural-border/20">
                  {word.phonetic || details?.phonetic || `/${word.word.toLowerCase()}/`}
                </span>
              )}
              <button
                type="button"
                onClick={handleSpeak}
                className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-natural-light/40 text-natural-muted transition-all hover:bg-natural-light hover:text-natural-dark active:scale-90 cursor-pointer"
                title="朗读发音"
              >
                <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            </div>
          </div>

          <hr className="my-3 sm:my-6 border-natural-light" />

          {/* Translation definition */}
          <div className="space-y-1 sm:space-y-2 py-1 sm:py-2">
            <p className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-natural-muted">中文释义</p>
            <p className="text-xl sm:text-2xl font-bold text-natural-text font-serif italic">
              {word.def_zh ? `“ ${word.def_zh} ”` : '暂无中文释义'}
            </p>
          </div>

          {/* Quick Repeat Button */}
          <div className="mt-3 sm:mt-6 flex justify-center">
            <button
              type="button"
              onClick={handleSpeak}
              className="flex items-center gap-2 rounded-xl bg-natural-light/40 px-3.5 py-1.5 text-xs font-semibold text-natural-muted transition-all hover:bg-natural-light hover:text-natural-text cursor-pointer"
            >
              <RefreshCw className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
              重听发音
            </button>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Primary & Skip Actions */}
      <div className="mt-4 sm:mt-7 flex flex-wrap items-center justify-center gap-3 w-full max-w-lg">
        <button
          type="button"
          onClick={onNext}
          className="flex items-center justify-center gap-2 rounded-2xl bg-natural-primary px-7 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark hover:shadow-[0_10px_25px_rgba(138,154,91,0.35)] active:scale-95 cursor-pointer min-h-[48px]"
        >
          <CheckCircle2 className="h-4.5 w-4.5" />
          已理解，进入拼词
        </button>

        {onSkipKnown && (
          <button
            type="button"
            data-shortcut-action="skip"
            onClick={onSkipKnown}
            className="flex items-center justify-center gap-1.5 rounded-2xl border border-natural-border/70 bg-natural-light/40 px-5 py-3.5 text-xs sm:text-sm font-semibold text-natural-muted transition-all hover:bg-natural-light hover:text-natural-dark active:scale-95 cursor-pointer min-h-[48px]"
            title="直接标记为已掌握（长间隔 FSRS），跳过拼写与例句测试"
          >
            <FastForward className="h-4 w-4 text-natural-primary" />
            我已熟知，直接跳过
          </button>
        )}
      </div>

      {/* Desktop Keyboard Shortcut Hint */}
      <p className="mt-3 hidden sm:flex items-center justify-center gap-2 text-[11px] text-natural-muted font-mono">
        <span>快捷键：<kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Space</kbd> 重听发音</span>
        <span>·</span>
        <span><kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Enter</kbd> 进入拼词</span>
      </p>

      {/* Touch swipe hint for mobile */}
      <p className="mt-3 text-[10px] text-natural-muted font-mono flex items-center justify-center gap-1 opacity-80 sm:hidden">
        <span>💡 快捷操作：向左或向上滑卡片，可直接进入拼词</span>
      </p>
    </div>
  );
}
