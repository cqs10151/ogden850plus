import React, { useEffect, useRef } from 'react';
import { Volume2, CheckCircle2, Quote } from 'lucide-react';
import { Word } from '../types';
import { speak } from '../utils/audio';
import { motion } from 'motion/react';

interface SentenceStudyProps {
  word: Word;
  onNext: () => void;
}

export default function SentenceStudy({ word, onNext }: SentenceStudyProps) {
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  
  const handleSpeak = () => {
    if (word.en_example.trim()) {
      speak(word.en_example, 0.9);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (word.en_example.trim()) {
          speak(word.en_example, 0.9);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onNext, word.en_example]);

  useEffect(() => {
    // Autoplay example sentence if available
    if (word.en_example.trim()) {
      speak(word.en_example, 0.9);
    }
  }, [word]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const diffX = touchStartX.current - e.changedTouches[0].clientX;
    const diffY = touchStartY.current - e.changedTouches[0].clientY;
    if (Math.abs(diffX) > 50 && diffX > 0) {
      onNext();
    } else if (Math.abs(diffY) > 50 && diffY > 0) {
      onNext();
    }
  };

  // Highlight the target word in the English sentence (case-insensitive)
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
            <span key={index} className="rounded-md bg-natural-light border border-natural-border/30 px-1.5 py-0.5 font-extrabold text-natural-dark">
              {part}
            </span>
          ) : (
            <span key={index}>{part}</span>
          )
        )}
      </span>
    );
  };

  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-6 text-center">
      {/* Visual Indicator of Phase 3 */}
      <span className="mb-2 sm:mb-4 inline-flex items-center gap-1.5 rounded-full bg-natural-light px-3 py-1 text-xs font-semibold text-natural-dark border border-natural-border/30">
        <Quote className="h-3.5 w-3.5" />
        阶段 3：观察学句 (Learn Sentence)
      </span>

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full max-w-xl rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-4 sm:p-8 shadow-[0_20px_50px_rgba(138,154,91,0.08)] select-none"
      >
        <div className="flex justify-center text-natural-light mb-2 sm:mb-4">
          <Quote className="h-8 w-8 sm:h-10 sm:w-10 fill-current opacity-30" />
        </div>

        {/* English Sentence Display */}
        <div className="space-y-3 sm:space-y-4 py-1 sm:py-2">
          {word.en_example.trim() ? (
            <>
              <h4 className="text-xl sm:text-2xl font-bold tracking-tight text-natural-dark leading-relaxed font-serif">
                {renderHighlightedSentence()}
              </h4>

              <button
                onClick={handleSpeak}
                className="mx-auto flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-natural-light/40 text-natural-muted transition-all hover:bg-natural-light hover:text-natural-dark active:scale-90"
                title="朗读例句发音"
              >
                <Volume2 className="h-4 w-4 sm:h-5 sm:w-5" />
              </button>
            </>
          ) : (
            <p className="text-base sm:text-lg font-medium text-natural-muted py-2">
              该词条暂未附带英文例句，点击下方按钮可直接进入下一步
            </p>
          )}
        </div>

        <hr className="my-3 sm:my-6 border-natural-light" />

        {/* Chinese translation */}
        <div className="space-y-1 sm:space-y-2 py-1 sm:py-2">
          <p className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-natural-muted">例句翻译</p>
          <p className="text-base sm:text-lg font-medium text-natural-text font-serif italic">
            {word.zh_example.trim() ? `“ ${word.zh_example} ”` : '暂无例句翻译'}
          </p>
        </div>
      </motion.div>

      {/* Primary Action */}
      <button
        onClick={onNext}
        className="mt-4 sm:mt-8 flex items-center gap-2 rounded-2xl bg-natural-primary px-8 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark hover:shadow-xl active:scale-95 cursor-pointer"
      >
        <CheckCircle2 className="h-4.5 w-4.5" />
        已理解，进入拼句
      </button>

      {/* Desktop Keyboard Shortcut Hint */}
      <p className="mt-3 hidden sm:flex items-center justify-center gap-2 text-[11px] text-natural-muted font-mono">
        <span>快捷键：<kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Space</kbd> 重听例句</span>
        <span>·</span>
        <span><kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Enter</kbd> 进入拼句</span>
      </p>

      {/* Swipe cue */}
      <p className="mt-3 text-[10px] text-natural-muted font-mono flex items-center justify-center gap-1 opacity-80 sm:hidden">
        <span>💡 快捷操作：向左或向上滑卡片，可直接进入拼句</span>
      </p>
    </div>
  );
}
