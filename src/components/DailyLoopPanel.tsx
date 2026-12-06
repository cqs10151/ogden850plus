import React, { useState, useMemo } from 'react';
import {
  Flame,
  CheckCircle2,
  Circle,
  Settings,
  ChevronDown,
  ChevronUp,
  BookOpen,
  RotateCw,
  FileText,
  Check,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { DailyLog, DailySettings, LearningMode, Stage4Mode } from '../types';
import {
  calculateStreak,
  getLast30DaysHeatmap,
  getLocalDateKey,
  getTodayLog,
  type HeatmapDay,
} from '../utils/dailyLoop';

interface DailyLoopPanelProps {
  variant: 'sidebar' | 'mobile-top';
  hideSettingsToggle?: boolean;
  dailyLogs: Record<string, DailyLog>;
  dailySettings: DailySettings;
  dueCount: number;
  mode: LearningMode;
  onSwitchMode: (mode: LearningMode) => void;
  onUpdateSettings: (patch: Partial<DailySettings>) => void;
  onToggleReading: () => void;
}

export default function DailyLoopPanel({
  variant,
  hideSettingsToggle = false,
  dailyLogs,
  dailySettings,
  dueCount,
  mode,
  onSwitchMode,
  onUpdateSettings,
  onToggleReading,
}: DailyLoopPanelProps) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goalInput, setGoalInput] = useState(String(dailySettings.dailyNewWordGoal));
  const [selectedDay, setSelectedDay] = useState<HeatmapDay | null>(null);

  const now = new Date();
  const todayKey = getLocalDateKey(now);
  const todayLog = useMemo(() => getTodayLog(dailyLogs, new Date()), [dailyLogs, todayKey]);
  const streak = useMemo(() => calculateStreak(dailyLogs, new Date()), [dailyLogs, todayKey]);
  const heatmapDays = useMemo(() => getLast30DaysHeatmap(dailyLogs, new Date()), [dailyLogs, todayKey]);

  const goalTarget = dailySettings.dailyNewWordGoal;
  const soundEnabled = dailySettings.soundEnabled ?? true;
  const stage4Mode: Stage4Mode = dailySettings.stage4Mode === 'cloze' ? 'cloze' : 'tiles';

  const reviewGoalDone = dueCount === 0;
  const newWordGoalDone = todayLog.newWordsCount >= goalTarget;
  const readingGoalDone = todayLog.readingDone;

  const completedGoalsCount =
    (reviewGoalDone ? 1 : 0) + (newWordGoalDone ? 1 : 0) + (readingGoalDone ? 1 : 0);
  const isTodayCheckedIn = todayLog.completed;

  const newWordProgressPct = Math.min(
    100,
    Math.round((todayLog.newWordsCount / Math.max(1, goalTarget)) * 100)
  );

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(goalInput, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 200) {
      onUpdateSettings({ dailyNewWordGoal: parsed });
      setSettingsOpen(false);
    }
  };

  const handlePresetGoal = (val: number) => {
    setGoalInput(String(val));
    onUpdateSettings({ dailyNewWordGoal: val });
  };

  const getHeatmapCellClass = (day: HeatmapDay) => {
    const baseRing = day.isToday ? 'ring-2 ring-natural-dark/60 ring-offset-1' : '';
    switch (day.level) {
      case 3:
        return `bg-[#4f772d] border-[#3d5f22] text-white ${baseRing}`;
      case 2:
        return `bg-[#9db474] border-[#8a9a5b] ${baseRing}`;
      case 1:
        return `bg-[#cfe0b4] border-[#b8cf96] ${baseRing}`;
      default:
        return `bg-natural-light/80 border-natural-border/60 ${baseRing}`;
    }
  };

  const activeInspectDay = selectedDay || heatmapDays[heatmapDays.length - 1];

  const renderPanelContent = () => (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-extrabold text-natural-dark tracking-tight">
              今日学习闭环
            </h3>
            {isTodayCheckedIn ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
                <Check className="h-3 w-3 stroke-[3]" />
                今日已打卡
              </span>
            ) : (
              <span className="text-[11px] font-semibold text-natural-muted font-mono tabular-nums">
                {completedGoalsCount}/3 目标
              </span>
            )}
          </div>
          <p className="text-[11px] text-natural-muted mt-0.5">
            完成全部 3 项小目标点亮今日绿色打卡
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Streak Badge */}
          <div
            className={`flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-bold tabular-nums ${
              streak > 0
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-natural-border/50 bg-natural-light/50 text-natural-muted'
            }`}
            title="连续打卡天数"
          >
            <Flame
              className={`h-3.5 w-3.5 ${
                streak > 0 ? 'text-amber-500 fill-amber-500' : 'text-natural-muted'
              }`}
            />
            <span>{streak} 天</span>
          </div>

          {/* Settings Toggle */}
          {!hideSettingsToggle && (
            <button
              type="button"
              onClick={() => {
                setGoalInput(String(dailySettings.dailyNewWordGoal));
                setSettingsOpen((prev) => !prev);
              }}
              className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                settingsOpen
                  ? 'border-natural-primary bg-natural-light text-natural-dark'
                  : 'border-natural-border/40 bg-white text-natural-muted hover:text-natural-dark'
              }`}
              title="学习设置（新词上限 / 音效 / 例句模式）"
              aria-label="学习设置"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Settings Panel */}
      <AnimatePresence>
        {settingsOpen && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            onSubmit={handleSaveGoal}
            className="overflow-hidden rounded-2xl border border-natural-border/60 bg-natural-light/40 p-3.5 space-y-3"
          >
            {/* Daily New Words Goal */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`daily-goal-${variant}`}
                  className="text-xs font-bold text-natural-dark"
                >
                  每日新学单词上限
                </label>
                <span className="text-[11px] text-natural-muted font-mono">默认 15 词</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[5, 10, 15, 20, 30].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handlePresetGoal(preset)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold font-mono transition-colors cursor-pointer ${
                      dailySettings.dailyNewWordGoal === preset
                        ? 'bg-natural-primary text-white'
                        : 'bg-white border border-natural-border/50 text-natural-text hover:bg-natural-light'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  id={`daily-goal-${variant}`}
                  type="number"
                  min={1}
                  max={200}
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  className="w-20 rounded-lg border border-natural-border bg-white px-2.5 py-1 text-xs font-mono font-bold text-natural-dark focus:border-natural-primary focus:outline-none"
                />
                <span className="text-xs text-natural-muted">词/天</span>
                <button
                  type="submit"
                  className="ml-auto rounded-lg bg-natural-primary px-3 py-1 text-xs font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer"
                >
                  保存
                </button>
              </div>
            </div>

            <hr className="border-natural-border/30" />

            {/* Stage 4 Default Mode */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-natural-dark">阶段 4 例句模式</span>
              <div className="flex items-center rounded-lg bg-white border border-natural-border/50 p-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ stage4Mode: 'tiles' })}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    stage4Mode === 'tiles'
                      ? 'bg-natural-primary text-white'
                      : 'text-natural-muted hover:text-natural-dark'
                  }`}
                >
                  词块重组
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ stage4Mode: 'cloze' })}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    stage4Mode === 'cloze'
                      ? 'bg-natural-primary text-white'
                      : 'text-natural-muted hover:text-natural-dark'
                  }`}
                >
                  核心挖空
                </button>
              </div>
            </div>

            {/* Sound Feedback Toggle */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-natural-dark">答对 / 通关提示音</span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ soundEnabled: !soundEnabled })}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  soundEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white border border-natural-border/60 text-natural-muted'
                }`}
              >
                {soundEnabled ? (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    已开启
                  </>
                ) : (
                  <>
                    <VolumeX className="h-3.5 w-3.5" />
                    已静音
                  </>
                )}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* 3 Daily Tasks */}
      <div className="space-y-2">
        {/* Task 1: Review due FSRS cards */}
        <div
          className={`rounded-2xl border p-2.5 sm:p-3 transition-colors ${
            reviewGoalDone
              ? 'border-emerald-200/80 bg-emerald-50/50'
              : 'border-natural-border/40 bg-natural-light/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {reviewGoalDone ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-natural-muted" />
              )}
              <div className="min-w-0">
                <p
                  className={`text-xs font-bold flex items-center gap-1.5 ${
                    reviewGoalDone ? 'text-emerald-900' : 'text-natural-dark'
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5 opacity-70" />
                  复习到期词
                </p>
                <p className="text-[11px] text-natural-muted font-mono tabular-nums mt-0.5">
                  {dueCount > 0
                    ? `待复习 ${dueCount} 词 (已评 ${todayLog.reviewsCount} 次)`
                    : todayLog.reviewsCount > 0
                    ? `今日已清空 · 复习 ${todayLog.reviewsCount} 次`
                    : '暂无到期卡片'}
                </p>
              </div>
            </div>

            {dueCount > 0 && mode !== 'notebook' && (
              <button
                type="button"
                onClick={() => onSwitchMode('notebook')}
                className="shrink-0 rounded-lg bg-natural-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer whitespace-nowrap"
              >
                去复习
              </button>
            )}
          </div>
        </div>

        {/* Task 2: Learn new words */}
        <div
          className={`rounded-2xl border p-2.5 sm:p-3 transition-colors ${
            newWordGoalDone
              ? 'border-emerald-200/80 bg-emerald-50/50'
              : 'border-natural-border/40 bg-natural-light/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {newWordGoalDone ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-natural-muted" />
              )}
              <p
                className={`text-xs font-bold flex items-center gap-1.5 ${
                  newWordGoalDone ? 'text-emerald-900' : 'text-natural-dark'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5 opacity-70" />
                新学单词
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-xs font-mono font-bold tabular-nums ${
                  newWordGoalDone ? 'text-emerald-700' : 'text-natural-dark'
                }`}
              >
                {todayLog.newWordsCount} / {goalTarget} 词
              </span>
              {!newWordGoalDone && mode !== 'sequential' && (
                <button
                  type="button"
                  onClick={() => onSwitchMode('sequential')}
                  className="rounded-lg bg-natural-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer whitespace-nowrap"
                >
                  去学词
                </button>
              )}
            </div>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-natural-border/40">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                newWordGoalDone ? 'bg-emerald-600' : 'bg-natural-primary'
              }`}
              style={{ width: `${newWordProgressPct}%` }}
            />
          </div>
        </div>

        {/* Task 3: Complete 1 reading */}
        <div
          className={`rounded-2xl border p-2.5 sm:p-3 transition-colors ${
            readingGoalDone
              ? 'border-emerald-200/80 bg-emerald-50/50'
              : 'border-natural-border/40 bg-natural-light/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {readingGoalDone ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-natural-muted" />
              )}
              <div className="min-w-0">
                <p
                  className={`text-xs font-bold flex items-center gap-1.5 ${
                    readingGoalDone ? 'text-emerald-900' : 'text-natural-dark'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5 opacity-70" />
                  完成 1 篇阅读
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!readingGoalDone && mode !== 'reading' && (
                <button
                  type="button"
                  onClick={() => onSwitchMode('reading')}
                  className="rounded-lg bg-natural-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer whitespace-nowrap"
                >
                  去阅读
                </button>
              )}
              <button
                type="button"
                onClick={onToggleReading}
                className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  readingGoalDone
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-white border border-natural-border/60 text-natural-dark hover:bg-natural-light'
                }`}
              >
                {readingGoalDone ? '已完成' : '打卡'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 30-Day Green Check-in Heatmap Calendar */}
      <div className="pt-2 border-t border-natural-light space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-bold text-natural-dark">最近 30 天打卡日历</span>
          <span className="font-mono text-natural-muted tabular-nums">
            {heatmapDays.filter((d) => d.completed).length} / 30 天
          </span>
        </div>

        <div className="grid grid-cols-10 gap-1.5">
          {heatmapDays.map((day) => (
            <button
              key={day.date}
              type="button"
              onClick={() => setSelectedDay(day)}
              onMouseEnter={() => setSelectedDay(day)}
              className={`aspect-square w-full rounded-md border transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-natural-primary cursor-pointer flex items-center justify-center ${getHeatmapCellClass(
                day
              )}`}
              title={`${day.label}: 新学 ${day.newWordsCount} 词, 复习 ${day.reviewsCount} 次`}
              aria-label={`${day.label} ${day.completed ? '已打卡' : '未打卡'}`}
            >
              {day.completed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
            </button>
          ))}
        </div>

        {/* Selected / Today Day Detail & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-natural-muted">
          <div className="font-mono tabular-nums truncate">
            {activeInspectDay.label}
            {activeInspectDay.isToday ? '(今日)' : ''} · 新学 {activeInspectDay.newWordsCount} · 复习{' '}
            {activeInspectDay.reviewsCount} ·{' '}
            <span
              className={
                activeInspectDay.completed
                  ? 'font-bold text-emerald-700'
                  : 'text-natural-muted'
              }
            >
              {activeInspectDay.completed ? '已打卡' : '未完成'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span>少</span>
            <span className="h-2.5 w-2.5 rounded-[3px] bg-natural-light/80 border border-natural-border/60" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#cfe0b4]" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#9db474]" />
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#4f772d]" />
            <span>打卡</span>
          </div>
        </div>
      </div>
    </div>
  );

  if (variant === 'mobile-top') {
    return (
      <div
        className={`lg:hidden mb-2.5 bg-white border border-natural-border/50 shadow-[0_6px_18px_rgba(138,154,91,0.05)] transition-all ${
          mobileExpanded ? 'rounded-2xl p-3.5' : 'rounded-full px-3 py-1.5'
        }`}
      >
        {/* Ultra-Compact Single-Line Progress Capsule on Mobile */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMobileExpanded((prev) => !prev)}
            className="flex flex-1 items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums shrink-0 ${
                streak > 0
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-natural-light/60 text-natural-muted'
              }`}
            >
              <Flame
                className={`h-3 w-3 ${
                  streak > 0 ? 'text-amber-500 fill-amber-500' : 'text-natural-muted'
                }`}
              />
              {streak}天
            </span>

            <span className="text-xs font-extrabold text-natural-dark shrink-0">
              闭环 {completedGoalsCount}/3
            </span>

            {isTodayCheckedIn && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0">
                <Check className="h-2.5 w-2.5 stroke-[3]" />
              </span>
            )}

            <span className="text-[11px] text-natural-muted font-mono tabular-nums truncate">
              复习:{dueCount > 0 ? dueCount : '✓'} · 新词:{todayLog.newWordsCount}/{goalTarget} · 阅读:{readingGoalDone ? '✓' : '待'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileExpanded((prev) => !prev)}
            className="flex items-center gap-0.5 rounded-full bg-natural-light/50 px-2 py-1 text-[11px] font-semibold text-natural-dark shrink-0 cursor-pointer"
            aria-label={mobileExpanded ? '收起今日学习闭环' : '展开日历与设置'}
          >
            <span>{mobileExpanded ? '收起' : '详情'}</span>
            {mobileExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Expandable Full Drawer on Mobile */}
        <AnimatePresence>
          {mobileExpanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden pt-3 mt-2.5 border-t border-natural-light"
            >
              {renderPanelContent()}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // Desktop Sidebar Variant
  return (
    <div className="w-full rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_20px_50px_rgba(138,154,91,0.06)]">
      {renderPanelContent()}
    </div>
  );
}
