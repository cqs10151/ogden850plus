import React from 'react';
import { Bookmark, CheckCircle2, Brain, Map as MapIcon } from 'lucide-react';
import { Word, LearningStage, LearningMode, SerializedFSRSCard } from '../types';
import { getCardStateLabel } from '../utils/fsrs';

interface ProgressPanelProps {
  currentWord: Word | null;
  stage: LearningStage;
  notebook: number[];
  mode: LearningMode;
  totalWordsCount: number;
  currentIndex: number;
  activeStageLabel: string;
  activeFSRSCard?: SerializedFSRSCard | null;
  dueCount: number;
  totalFSRSCount: number;
  onOpenStageMap: () => void;
}

export default function ProgressPanel({
  currentWord,
  stage,
  notebook,
  mode,
  totalWordsCount,
  currentIndex,
  activeStageLabel,
  activeFSRSCard,
  dueCount,
  totalFSRSCount,
  onOpenStageMap,
}: ProgressPanelProps) {
  const stages = [
    { num: 1, title: '观察学词', desc: '看词听音认义' },
    { num: 2, title: '拼写单词', desc: '根据释义拼出单词' },
    { num: 3, title: '学习例句', desc: '语境结合精学' },
    { num: 4, title: '拼写例句', desc: '输入完整例句' },
  ];

  const currentLevelNum = Math.floor(currentIndex / 50) + 1;

  return (
    <div className="w-full space-y-5 rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_20px_50px_rgba(138,154,91,0.06)]">
      {/* Current Mode Information */}
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-natural-light/40 border border-natural-border/20 p-4">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-wider text-natural-muted">当前模式</p>
          <p className="text-sm font-extrabold text-natural-dark truncate">
            {mode === 'sequential'
              ? `${activeStageLabel} · 第 ${currentLevelNum} 关`
              : mode === 'stages'
              ? '分阶段闯关地图'
              : mode === 'reading'
              ? '情景阅读 (Readlang)'
              : 'FSRS 到期复习'}
          </p>
        </div>
        {mode === 'sequential' ? (
          <span className="inline-flex h-8 items-center rounded-lg bg-natural-light/60 border border-natural-border/20 px-2.5 text-xs font-mono font-bold text-natural-primary tabular-nums shrink-0">
            {totalWordsCount > 0 ? Math.round((currentIndex / totalWordsCount) * 100) : 0}%
          </span>
        ) : mode === 'stages' ? (
          <span className="inline-flex h-8 items-center rounded-lg bg-natural-light/60 border border-natural-border/20 px-2.5 text-xs font-mono font-bold text-natural-primary tabular-nums shrink-0">
            词库 {totalWordsCount}
          </span>
        ) : mode === 'reading' ? (
          <span className="inline-flex h-8 items-center rounded-lg bg-natural-light/60 border border-natural-border/20 px-2.5 text-xs font-mono font-bold text-natural-primary tabular-nums shrink-0">
            FSRS {totalFSRSCount}
          </span>
        ) : (
          <span className="inline-flex h-8 items-center rounded-lg bg-natural-coral/10 border border-natural-coral/20 px-2.5 text-xs font-mono font-bold text-natural-coral tabular-nums shrink-0">
            到期 {dueCount} 词
          </span>
        )}
      </div>

      {mode === 'sequential' || mode === 'stages' || mode === 'reading' ? (
        <>
          {/* 4 Stages Progression */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-natural-muted">
                学习闭环阶段
              </h4>
              {mode === 'sequential' && (
                <button
                  type="button"
                  onClick={onOpenStageMap}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-natural-primary hover:text-natural-dark transition-colors cursor-pointer"
                >
                  <MapIcon className="h-3 w-3" />
                  切换词库/关卡
                </button>
              )}
            </div>
            <div className="relative pl-4 border-l-2 border-natural-light space-y-5 py-2">
              {stages.map((s) => {
                const isActive = mode === 'sequential' && stage === s.num;
                const isCompleted = mode === 'sequential' && stage > s.num;

                return (
                  <div key={s.num} className="relative group">
                    <div
                      className={`absolute -left-[25px] top-1 flex h-4 w-4 items-center justify-center rounded-full border bg-white transition-all ${
                        isActive
                          ? 'border-natural-primary ring-4 ring-natural-light/70 text-natural-primary scale-110'
                          : isCompleted
                          ? 'border-emerald-600 bg-emerald-50/50 text-emerald-700'
                          : 'border-natural-border text-natural-muted'
                      }`}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <span className="text-[9px] font-bold">{s.num}</span>
                      )}
                    </div>

                    <div className={`pl-2 transition-all ${isActive ? 'translate-x-1' : ''}`}>
                      <p
                        className={`text-xs font-bold leading-none ${
                          isActive
                            ? 'text-natural-primary'
                            : isCompleted
                            ? 'text-natural-dark'
                            : 'text-natural-muted'
                        }`}
                      >
                        {s.title}
                      </p>
                      <p className="text-[10px] text-natural-muted mt-1">{s.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {currentWord && mode === 'sequential' && (
            <>
              <hr className="border-natural-light" />
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-natural-muted mb-2">
                  当前背记卡片
                </h4>
                <div className="rounded-xl border border-dashed border-natural-border p-4">
                  <p className="font-serif text-base font-extrabold text-natural-dark">
                    {currentWord.word}
                  </p>
                  <p className="text-xs text-natural-muted font-serif italic mt-1 truncate">
                    {currentWord.def_zh || currentWord.phonetic || '扩展词条'}
                  </p>
                  {notebook.map(Number).includes(currentWord.id) && (
                    <span className="mt-2 inline-flex items-center gap-1 rounded bg-natural-coral/10 border border-natural-coral/20 px-1.5 py-0.5 text-[9px] font-bold text-natural-coral">
                      <Bookmark className="h-2.5 w-2.5 fill-current" /> 已在拼写生词本
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        /* FSRS Review Stats View */
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-natural-muted flex items-center gap-1.5">
              <Brain className="h-3.5 w-3.5 text-natural-primary" />
              FSRS 记忆卡片状态
            </h4>
            <span className="text-[11px] font-mono text-natural-muted tabular-nums">
              词库已收录 {totalFSRSCount} 词
            </span>
          </div>

          {activeFSRSCard && currentWord ? (
            <div className="rounded-2xl border border-natural-border/50 bg-natural-light/25 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-serif text-base font-extrabold text-natural-dark">
                  {currentWord.word}
                </span>
                <span className="text-xs font-semibold text-natural-primary">
                  {getCardStateLabel(activeFSRSCard.state)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
                <div className="rounded-xl bg-white border border-natural-border/40 p-2.5">
                  <p className="text-[10px] text-natural-muted">复习次数</p>
                  <p className="font-mono font-bold text-natural-dark tabular-nums mt-0.5">
                    {activeFSRSCard.reps} 次
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-natural-border/40 p-2.5">
                  <p className="text-[10px] text-natural-muted">遗忘次数</p>
                  <p className="font-mono font-bold text-natural-coral tabular-nums mt-0.5">
                    {activeFSRSCard.lapses} 次
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-natural-border/40 p-2.5">
                  <p className="text-[10px] text-natural-muted">记忆稳定性 (S)</p>
                  <p className="font-mono font-bold text-natural-dark tabular-nums mt-0.5">
                    {activeFSRSCard.stability > 0
                      ? `${activeFSRSCard.stability.toFixed(1)} 天`
                      : '待首次评估'}
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-natural-border/40 p-2.5">
                  <p className="text-[10px] text-natural-muted">目标记忆率</p>
                  <p className="font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
                    88%
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-natural-border p-4 text-xs text-natural-muted leading-relaxed">
              当前所有已纳入 FSRS 记忆库的单词均未到期。在“顺序学习”中完成阶段 4 后，新词将自动生成 FSRS 卡片。
            </div>
          )}
        </div>
      )}
    </div>
  );
}
