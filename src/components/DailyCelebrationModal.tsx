import React from 'react';
import { Award, CheckCircle2, Flame, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface DailyCelebrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  streak: number;
  newWordsCount: number;
  newWordGoal: number;
  reviewsCount: number;
}

export default function DailyCelebrationModal({
  isOpen,
  onClose,
  streak,
  newWordsCount,
  newWordGoal,
  reviewsCount,
}: DailyCelebrationModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="daily-celebration-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 10 }}
            transition={{ duration: 0.2 }}
            className="relative w-full max-w-md rounded-3xl border border-emerald-200 bg-white p-6 sm:p-8 text-center shadow-[0_24px_60px_rgba(74,90,42,0.22)]"
          >
            <button
              type="button"
              onClick={onClose}
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-natural-muted hover:bg-natural-light hover:text-natural-dark transition-colors cursor-pointer"
              aria-label="关闭庆祝提示"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 mb-4">
              <Award className="h-8 w-8" />
            </div>

            <h3
              id="daily-celebration-title"
              className="text-2xl font-extrabold text-natural-dark font-serif"
            >
              今日学习通关！
            </h3>
            <p className="mt-2 text-xs sm:text-sm text-natural-muted leading-relaxed">
              全部 3 项每日学习目标已圆满达成，今日绿色打卡印记已点亮。
            </p>

            <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-sm font-bold text-emerald-800 tabular-nums">
              <Flame className="h-4 w-4 text-amber-500 fill-amber-500" />
              连续打卡 {streak} 天
            </div>

            <div className="mt-5 space-y-2 rounded-2xl border border-natural-border/40 bg-natural-light/30 p-3.5 text-left text-xs font-semibold text-natural-dark">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>到期 FSRS 生词复习已清空（今日评估 {reviewsCount} 次）</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  新学单词已达标（{newWordsCount} / {newWordGoal} 词）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>已完成今日情景阅读打卡</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="mt-6 w-full rounded-2xl bg-emerald-600 py-3 text-sm font-semibold text-white shadow-md hover:bg-emerald-700 active:scale-[0.98] transition-all cursor-pointer min-h-[44px]"
            >
              太棒了，继续保持
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
