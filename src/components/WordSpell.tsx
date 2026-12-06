import React, { useState, useEffect, useRef } from 'react';
import { HelpCircle, AlertCircle, CheckCircle2, ChevronRight, Bookmark } from 'lucide-react';
import { Word } from '../types';
import { speak } from '../utils/audio';
import { playCorrectSound, playWrongSound } from '../utils/sound';
import { motion } from 'motion/react';

interface WordSpellProps {
  word: Word;
  onNext: (failed: boolean) => void;
  addToNotebook: (wordId: number) => void;
  soundEnabled?: boolean;
}

export default function WordSpell({ word, onNext, addToNotebook, soundEnabled = true }: WordSpellProps) {
  const [input, setInput] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [status, setStatus] = useState<'pending' | 'correct' | 'failed'>('pending');
  const [showTempHint, setShowTempHint] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const hintTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setInput('');
    setAttempts(0);
    setStatus('pending');
    setShowTempHint(false);
    setTimeout(() => inputRef.current?.focus(), 100);
    return () => {
      if (hintTimeoutRef.current) clearTimeout(hintTimeoutRef.current);
    };
  }, [word]);

  const handleShowHint = () => {
    if (status !== 'pending') return;
    if (hintTimeoutRef.current) {
      clearTimeout(hintTimeoutRef.current);
    }
    setShowTempHint(true);
    hintTimeoutRef.current = setTimeout(() => {
      setShowTempHint(false);
    }, 3000);
  };

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditableInput =
        (target?.tagName === 'INPUT' && !(target as HTMLInputElement).readOnly) ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.code === 'Space' || e.key === ' ') {
        if (!isEditableInput) {
          e.preventDefault();
          speak(word.word);
        }
        return;
      }

      if (e.key === 'Enter') {
        if (status !== 'pending') {
          e.preventDefault();
          handleNext();
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [status, word.word]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (status !== 'pending') {
      handleNext();
      return;
    }
    if (!input.trim()) return;

    const isCorrect = input.trim().toLowerCase() === word.word.toLowerCase();
    
    if (isCorrect) {
      setStatus('correct');
      playCorrectSound(soundEnabled);
      speak(word.word);
    } else {
      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);
      playWrongSound(soundEnabled);

      if (nextAttempts >= 3) {
        setStatus('failed');
        addToNotebook(word.id);
        speak(word.word); // Read word so they hear standard pronunciation
      } else {
        // Simple shake animation trigger or error state
        inputRef.current?.focus();
      }
    }
  };

  const handleNext = () => {
    onNext(status === 'failed');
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
    if (Math.abs(diffX) > 50 && diffX > 0) {
      handleNext();
    } else if (Math.abs(diffY) > 50 && diffY > 0) {
      handleNext();
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-6 text-center">
      {/* Visual Indicator of Phase 2 */}
      <span className="mb-2 sm:mb-4 inline-flex items-center gap-1.5 rounded-full bg-natural-light px-3 py-1 text-xs font-semibold text-natural-dark border border-natural-border/30">
        <HelpCircle className="h-3.5 w-3.5" />
        阶段 2：拼写单词 (Spell Word)
      </span>

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full max-w-lg rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-4 sm:p-8 shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
      >
        <div className="space-y-1 sm:space-y-2 py-2 sm:py-4">
          <p className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-natural-muted">
            {status === 'pending' ? '请拼写出对应的英文单词 (点中文看提示)' : '请拼写出对应的英文单词'}
          </p>
          <div 
            onClick={handleShowHint}
            className={`cursor-pointer select-none transition-all duration-300 transform active:scale-95 py-1 sm:py-2 ${
              status === 'pending' ? 'hover:opacity-80' : ''
            }`}
            title="点击临时显示答案 3 秒"
          >
            {showTempHint ? (
              <motion.p 
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-2xl sm:text-3xl font-extrabold text-natural-primary font-mono tracking-wider"
              >
                {word.word}
              </motion.p>
            ) : (
              <p className="text-2xl sm:text-3xl font-extrabold text-natural-dark font-serif italic">
                {word.def_zh
                  ? `“ ${word.def_zh} ”`
                  : word.phonetic
                  ? word.phonetic
                  : '请根据读音与首字母拼写'}
              </p>
            )}
          </div>
          <p className="text-[10px] sm:text-xs font-mono text-natural-muted mt-1">
            首字母: <span className="font-bold text-natural-primary text-sm">{word.word[0]}</span>, 长度: <span className="font-bold text-natural-primary text-sm">{word.word.length}</span>
            {showTempHint && <span className="ml-2 text-natural-coral animate-pulse">(提示中... 3秒后还原)</span>}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-3 sm:mt-6 space-y-3 sm:space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="done"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              readOnly={status !== 'pending'}
              placeholder="请在这里输入拼写..."
              className={`block w-full rounded-2xl border px-4 py-2.5 sm:py-4 text-center font-mono text-lg sm:text-xl font-bold tracking-widest focus:outline-none focus:ring-2 ${
                status === 'correct'
                  ? 'border-emerald-200 bg-emerald-50/30 text-emerald-700 focus:ring-emerald-500'
                  : status === 'failed'
                  ? 'border-natural-coral/30 bg-natural-coral/5 text-natural-coral focus:ring-natural-coral'
                  : 'border-natural-border/60 bg-natural-light/30 text-natural-text focus:border-natural-primary focus:bg-white focus:ring-natural-primary'
              }`}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck="false"
            />
          </div>

          {/* Feedback states */}
          {status === 'pending' && (
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-natural-muted font-semibold px-1">
              <span>输入完成按回车检查</span>
              <span className={attempts > 0 ? "text-natural-coral" : ""}>
                剩余机会: {3 - attempts} 次
              </span>
            </div>
          )}

          {status === 'correct' && (
            <div className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-50/80 p-3 sm:p-4 text-emerald-800 border border-emerald-100">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 animate-bounce" />
              <div className="text-left text-xs sm:text-sm font-semibold">
                <p>拼写正确！优秀！</p>
                <p className="text-xs font-mono opacity-80 mt-0.5">{word.word}</p>
              </div>
            </div>
          )}

          {status === 'failed' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-2xl bg-natural-coral/5 border border-natural-coral/20 p-3 sm:p-4 text-natural-coral">
                <AlertCircle className="h-5 w-5 shrink-0 text-natural-coral" />
                <div className="text-left text-xs sm:text-sm font-semibold">
                  <p>拼错 3 次，标准答案：</p>
                  <p className="text-base sm:text-lg font-bold font-mono text-natural-coral tracking-wider mt-0.5">{word.word}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 justify-center text-[10px] sm:text-xs font-semibold text-natural-coral bg-natural-coral/10 px-3 py-2 rounded-xl border border-natural-coral/10">
                <Bookmark className="h-3.5 w-3.5 fill-current" />
                <span>此单词已自动加入生词本，后续将优先复习</span>
              </div>
            </div>
          )}

          {status === 'pending' && (
            <button
              type="submit"
              disabled={!input.trim()}
              className="w-full rounded-xl bg-natural-primary py-3 sm:py-3.5 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(138,154,91,0.2)] hover:bg-natural-dark active:scale-95 transition-all disabled:opacity-50 cursor-pointer min-h-[48px]"
            >
              检查拼写
            </button>
          )}
        </form>
      </motion.div>

      {status !== 'pending' && (
        <>
          <button
            type="button"
            onClick={handleNext}
            className="mt-4 sm:mt-8 flex items-center justify-center gap-2 rounded-2xl bg-natural-primary px-8 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark hover:shadow-xl active:scale-95 cursor-pointer min-h-[48px] w-full max-w-xs sm:w-auto"
          >
            {status === 'correct' ? '进入学句阶段' : '继续进入学句'}
            <ChevronRight className="h-4.5 w-4.5" />
          </button>
          <p className="mt-3 text-[10px] text-natural-muted font-mono flex items-center justify-center gap-1 opacity-80 sm:hidden">
            <span>💡 快捷操作：向左或向上滑卡片，可直接进入下一步</span>
          </p>
        </>
      )}

      <p className="mt-3 hidden sm:flex items-center justify-center gap-2 text-[11px] text-natural-muted font-mono">
        <span>快捷键：<kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Enter</kbd> {status === 'pending' ? '检查拼写' : '进入学句'}</span>
        {status !== 'pending' && (
          <>
            <span>·</span>
            <span><kbd className="rounded border border-natural-border/60 bg-natural-light/50 px-1.5 py-0.5 text-[10px]">Space</kbd> 重听发音</span>
          </>
        )}
      </p>
    </div>
  );
}
