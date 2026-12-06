import React from 'react';
import {
  LogOut,
  BookOpen,
  Bookmark,
  Award,
  User,
  Map as MapIcon,
  Sparkles,
  Flame,
  Check,
} from 'lucide-react';
import { LearningMode } from '../types';

interface HeaderProps {
  username: string;
  onLogout: () => void;
  mode: LearningMode;
  setMode: (mode: LearningMode) => void;
  dueCount: number;
  dailyCompletedGoals: number;
  streak: number;
  todayCheckedIn: boolean;
}

export default function Header({
  username,
  onLogout,
  mode,
  setMode,
  dueCount,
  dailyCompletedGoals,
  streak,
  todayCheckedIn,
}: HeaderProps) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-natural-border bg-white/92 backdrop-blur-md">
        <div className="mx-auto max-w-6xl px-3 sm:px-4">
          <div className="flex h-12 md:h-16 items-center justify-between gap-2 sm:gap-4">
            {/* Brand Zone */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex h-8 w-8 md:h-9 md:w-9 items-center justify-center rounded-xl bg-natural-primary text-white shadow-md shadow-natural-primary/10">
                <Award className="h-4.5 w-4.5 md:h-5 md:w-5" />
              </div>
              <div>
                <h1 className="text-sm md:text-base font-bold tracking-tight text-natural-dark font-serif whitespace-nowrap">
                  循环单词记忆阁
                </h1>
                <p className="hidden md:block text-[10px] text-natural-muted font-mono">
                  FSRS 科学记忆系统
                </p>
              </div>
            </div>

            {/* Desktop & Tablet 5 Mode Tabs (>= 768px) */}
            <nav
              aria-label="桌面主导航"
              className="hidden md:flex items-center rounded-xl bg-natural-light p-1 shrink-0"
            >
              <button
                type="button"
                onClick={() => setMode('sequential')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 lg:px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === 'sequential'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                顺序学习
              </button>

              <button
                type="button"
                onClick={() => setMode('stages')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 lg:px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === 'stages'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                <MapIcon className="h-3.5 w-3.5" />
                闯关地图
              </button>

              <button
                type="button"
                onClick={() => setMode('reading')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 lg:px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === 'reading'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                情景阅读
              </button>

              <button
                type="button"
                onClick={() => setMode('notebook')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 lg:px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === 'notebook'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                <Bookmark className="h-3.5 w-3.5 fill-current" />
                生词复习
                <span
                  className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full text-[10px] px-1 font-bold font-mono tabular-nums ${
                    dueCount > 0
                      ? mode === 'notebook'
                        ? 'bg-natural-coral text-white'
                        : 'bg-natural-coral/15 text-natural-coral'
                      : 'bg-natural-border/40 text-natural-muted'
                  }`}
                >
                  {dueCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode('profile')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 lg:px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  mode === 'profile'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                <User className="h-3.5 w-3.5" />
                我的
              </button>
            </nav>

            {/* Right Zone: Compact Today Progress Capsule + User + Logout */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {/* Ultra-compact Today Progress Capsule -> Jumps to '我的' */}
              <button
                type="button"
                onClick={() => setMode('profile')}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  todayCheckedIn
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70'
                    : mode === 'profile'
                    ? 'border-natural-primary bg-natural-light text-natural-dark'
                    : 'border-natural-border/60 bg-natural-light/40 text-natural-dark hover:bg-natural-light'
                }`}
                title="点击查看今日闭环与 30 天打卡日历"
              >
                {todayCheckedIn ? (
                  <Check className="h-3 w-3 text-emerald-600 stroke-[3]" />
                ) : null}
                <span className="font-mono tabular-nums">
                  {todayCheckedIn ? '今日已打卡' : `今日 ${dailyCompletedGoals}/3`}
                </span>
                <span className="text-natural-border">·</span>
                <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                  <Flame
                    className={`h-3 w-3 ${
                      streak > 0 ? 'text-amber-500 fill-amber-500' : 'text-natural-muted'
                    }`}
                  />
                  {streak}天
                </span>
              </button>

              <div className="hidden sm:flex items-center gap-1.5 rounded-xl bg-natural-light/40 border border-natural-border/30 px-2.5 py-1.5">
                <User className="h-3.5 w-3.5 text-natural-muted" />
                <span className="text-xs font-medium text-natural-dark max-w-[76px] truncate">
                  {username}
                </span>
              </div>

              <button
                type="button"
                onClick={onLogout}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-natural-muted transition-colors hover:bg-natural-coral/10 hover:text-natural-coral cursor-pointer"
                title="退出登录"
                aria-label="退出登录"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Fixed 5-Icon App Tab Bar (< 768px) with iPhone Safe Area */}
      <nav
        aria-label="手机底部主导航"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-natural-border/60 bg-white/95 backdrop-blur-md md:hidden shadow-[0_-4px_20px_rgba(74,90,42,0.06)]"
      >
        <div className="grid grid-cols-5 h-15 items-center">
          <button
            type="button"
            onClick={() => setMode('sequential')}
            className={`flex flex-col items-center justify-center h-full gap-1 transition-colors cursor-pointer ${
              mode === 'sequential'
                ? 'text-natural-primary font-bold'
                : 'text-natural-muted hover:text-natural-dark'
            }`}
          >
            <BookOpen className="h-5 w-5" />
            <span className="text-[10px] leading-none whitespace-nowrap">学词</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('stages')}
            className={`flex flex-col items-center justify-center h-full gap-1 transition-colors cursor-pointer ${
              mode === 'stages'
                ? 'text-natural-primary font-bold'
                : 'text-natural-muted hover:text-natural-dark'
            }`}
          >
            <MapIcon className="h-5 w-5" />
            <span className="text-[10px] leading-none whitespace-nowrap">闯关</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('reading')}
            className={`flex flex-col items-center justify-center h-full gap-1 transition-colors cursor-pointer ${
              mode === 'reading'
                ? 'text-natural-primary font-bold'
                : 'text-natural-muted hover:text-natural-dark'
            }`}
          >
            <Sparkles className="h-5 w-5" />
            <span className="text-[10px] leading-none whitespace-nowrap">阅读</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('notebook')}
            className={`flex flex-col items-center justify-center h-full gap-1 transition-colors cursor-pointer ${
              mode === 'notebook'
                ? 'text-natural-primary font-bold'
                : 'text-natural-muted hover:text-natural-dark'
            }`}
          >
            <div className="relative">
              <Bookmark className={`h-5 w-5 ${mode === 'notebook' ? 'fill-current' : ''}`} />
              {dueCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-natural-coral px-1 text-[9px] font-bold text-white font-mono tabular-nums">
                  {dueCount > 99 ? '99+' : dueCount}
                </span>
              )}
            </div>
            <span className="text-[10px] leading-none whitespace-nowrap">复习</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('profile')}
            className={`flex flex-col items-center justify-center h-full gap-1 transition-colors cursor-pointer ${
              mode === 'profile'
                ? 'text-natural-primary font-bold'
                : 'text-natural-muted hover:text-natural-dark'
            }`}
          >
            <User className="h-5 w-5" />
            <span className="text-[10px] leading-none whitespace-nowrap">我的</span>
          </button>
        </div>
      </nav>
    </>
  );
}
