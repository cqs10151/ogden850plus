import React, { useState, useMemo } from 'react';
import {
  Award,
  CheckCircle2,
  BookOpen,
  Play,
  ChevronRight,
  Globe,
  Lock,
  Filter,
  ChevronDown,
} from 'lucide-react';
import { motion } from 'motion/react';
import { CustomStage, SerializedFSRSCard, Word } from '../types';

interface StageMapProps {
  stage1Words: Word[];
  stage1Progress: number;
  customStages: CustomStage[];
  activeStageId: string;
  chunkSize: number;
  fsrsCards: Record<number, SerializedFSRSCard>;
  onSelectLevel: (stageId: string, startWordIndex: number) => void;
}

type StageFilterMode = 'nearby' | 'uncompleted' | 'all';

interface DynamicLevel {
  levelNum: number;
  start: number;
  end: number;
  levelTotal: number;
  learnedInLevel: number;
  pct: number;
  isCompleted: boolean;
  isCurrent: boolean;
  sampleWords: string;
}

export default function StageMap({
  stage1Words,
  stage1Progress,
  customStages,
  activeStageId,
  chunkSize,
  fsrsCards,
  onSelectLevel,
}: StageMapProps) {
  const safeChunkSize = Math.max(1, chunkSize || 15);
  const [filterModeByStage, setFilterModeByStage] = useState<Record<string, StageFilterMode>>({});

  const populatedCustomStages = useMemo(
    () =>
      customStages
        .filter((s) => s.words.length > 0)
        .sort((a, b) => a.stageNumber - b.stageNumber),
    [customStages]
  );

  const buildDynamicLevels = (
    words: Word[],
    stageProgress: number,
    chunk: number,
    cards: Record<number, SerializedFSRSCard>
  ): DynamicLevel[] => {
    const totalLevels = Math.ceil(words.length / chunk);
    const rawLevels: DynamicLevel[] = [];

    for (let idx = 0; idx < totalLevels; idx++) {
      const levelNum = idx + 1;
      const start = idx * chunk;
      const end = Math.min((idx + 1) * chunk, words.length);
      const levelTotal = end - start;

      let learnedInLevel = 0;
      for (let i = start; i < end; i++) {
        if (i < stageProgress || Boolean(cards[words[i].id])) {
          learnedInLevel += 1;
        }
      }

      const pct = Math.round((learnedInLevel / Math.max(1, levelTotal)) * 100);
      const isCompleted = learnedInLevel >= levelTotal;
      const sampleWords = words
        .slice(start, start + 3)
        .map((w) => w.word)
        .join(' · ');

      rawLevels.push({
        levelNum,
        start,
        end,
        levelTotal,
        learnedInLevel,
        pct,
        isCompleted,
        isCurrent: false,
        sampleWords,
      });
    }

    // Identify the active/current level: cursor-containing uncompleted level, else first uncompleted level
    const cursorIdx = rawLevels.findIndex((l) => stageProgress >= l.start && stageProgress < l.end);
    const firstUncompletedIdx = rawLevels.findIndex((l) => !l.isCompleted);
    const activeIdx =
      cursorIdx !== -1 && !rawLevels[cursorIdx].isCompleted ? cursorIdx : firstUncompletedIdx;

    if (activeIdx !== -1) {
      rawLevels[activeIdx].isCurrent = true;
    }

    return rawLevels;
  };

  const stage1Levels = useMemo(
    () =>
      buildDynamicLevels(
        stage1Words,
        Math.min(stage1Progress, stage1Words.length),
        safeChunkSize,
        fsrsCards
      ),
    [stage1Words, stage1Progress, safeChunkSize, fsrsCards]
  );

  const customStageLevelsMap = useMemo(() => {
    const map = new Map<string, DynamicLevel[]>();
    for (const st of populatedCustomStages) {
      map.set(st.id, buildDynamicLevels(st.words, st.progressIndex, safeChunkSize, fsrsCards));
    }
    return map;
  }, [populatedCustomStages, safeChunkSize, fsrsCards]);

  const renderLevelGrid = (
    stageId: string,
    levels: DynamicLevel[],
    stageProgress: number
  ) => {
    const totalLevels = levels.length;
    const isLongList = totalLevels > 18;
    const activeFilter: StageFilterMode =
      filterModeByStage[stageId] ?? (isLongList ? 'nearby' : 'all');

    let visibleLevels = levels;
    if (activeFilter === 'uncompleted') {
      visibleLevels = levels.filter((l) => !l.isCompleted);
    } else if (activeFilter === 'nearby' && isLongList) {
      const currentIdx = levels.findIndex((l) => l.isCurrent);
      const anchor = currentIdx !== -1 ? currentIdx : 0;
      const windowSize = 12;
      const windowStart = Math.max(0, Math.min(anchor - 2, totalLevels - windowSize));
      const windowEnd = Math.min(totalLevels, windowStart + windowSize);
      visibleLevels = levels.slice(windowStart, windowEnd);
    }

    const hiddenCount = totalLevels - visibleLevels.length;

    return (
      <div className="space-y-3">
        {isLongList && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-natural-light/25 border border-natural-border/30 px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-natural-muted">
              <Filter className="h-3.5 w-3.5 text-natural-primary" />
              共 {totalLevels} 个关卡，支持快速定位：
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'nearby' as const, label: '进行中附近' },
                  { id: 'uncompleted' as const, label: '隐藏已通关' },
                  { id: 'all' as const, label: `展开全部 (${totalLevels} 关)` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() =>
                    setFilterModeByStage((prev) => ({ ...prev, [stageId]: tab.id }))
                  }
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer ${
                    activeFilter === tab.id
                      ? 'bg-natural-primary text-white shadow-xs'
                      : 'bg-white border border-natural-border/50 text-natural-dark hover:bg-natural-light'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {visibleLevels.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-5 text-center space-y-2">
            <p className="text-xs font-bold text-emerald-800">
              🎉 本阶段所有 {totalLevels} 个关卡已全部通关！
            </p>
            <button
              type="button"
              onClick={() =>
                setFilterModeByStage((prev) => ({ ...prev, [stageId]: 'all' }))
              }
              className="inline-flex items-center gap-1 rounded-lg bg-white border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
            >
              查看全部关卡
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {visibleLevels.map((lv) => {
              const targetStartIndex = lv.isCurrent
                ? Math.min(Math.max(lv.start, stageProgress), Math.max(lv.start, lv.end - 1))
                : lv.start;

              return (
                <button
                  key={`${stageId}-lv-${lv.levelNum}`}
                  type="button"
                  onClick={() => onSelectLevel(stageId, targetStartIndex)}
                  className={`group rounded-2xl border p-4 text-left transition-all cursor-pointer hover:shadow-md active:scale-[0.99] ${
                    lv.isCurrent && activeStageId === stageId
                      ? 'border-natural-primary bg-natural-light/45 ring-2 ring-natural-light'
                      : lv.isCurrent
                      ? 'border-natural-primary/70 bg-natural-light/30'
                      : lv.isCompleted
                      ? 'border-emerald-200/80 bg-emerald-50/35 hover:border-emerald-300'
                      : 'border-natural-border/50 bg-white hover:border-natural-primary/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-natural-dark">
                          第 {String(lv.levelNum).padStart(2, '0')} 关
                        </span>
                        <span className="text-[11px] font-mono text-natural-muted tabular-nums">
                          {lv.start + 1}-{lv.end}
                        </span>
                      </div>
                      <p className="text-[11px] text-natural-muted font-serif italic mt-1 truncate max-w-[180px]">
                        {lv.sampleWords}
                      </p>
                    </div>

                    {lv.isCompleted ? (
                      <span
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white shrink-0"
                        title="本关已通关"
                      >
                        <Award className="h-3 w-3" />
                        已通关
                      </span>
                    ) : lv.isCurrent ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-natural-primary px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                        <Play className="h-2.5 w-2.5 fill-current" />
                        进行中
                      </span>
                    ) : (
                      <ChevronRight className="h-4 w-4 text-natural-muted/60 group-hover:text-natural-primary transition-colors shrink-0" />
                    )}
                  </div>

                  {/* Level Progress Bar */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-natural-muted">
                        {lv.learnedInLevel} / {lv.levelTotal} 词
                      </span>
                      <span
                        className={`font-bold ${
                          lv.isCompleted ? 'text-emerald-700' : 'text-natural-dark'
                        }`}
                      >
                        {lv.pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-natural-light">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          lv.isCompleted ? 'bg-emerald-600' : 'bg-natural-primary'
                        }`}
                        style={{ width: `${lv.pct}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {isLongList && activeFilter !== 'all' && hiddenCount > 0 && visibleLevels.length > 0 && (
          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() =>
                setFilterModeByStage((prev) => ({ ...prev, [stageId]: 'all' }))
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-natural-border/60 bg-natural-light/25 px-4 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5 text-natural-primary" />
              已折叠其余 {hiddenCount} 个关卡 · 点击展开全部 {totalLevels} 关
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderPopulatedStageCard = (
    stageId: string,
    stageLabel: string,
    title: string,
    subtitle: string,
    words: Word[],
    progress: number,
    levels: DynamicLevel[],
    scopeBadge?: { scope: 'global' | 'private'; owner?: string }
  ) => {
    const totalLevels = levels.length;
    const completedLevels = levels.filter((l) => l.isCompleted).length;
    const totalLearned = levels.reduce((acc, l) => acc + l.learnedInLevel, 0);
    const pct = words.length > 0 ? Math.round((totalLearned / words.length) * 100) : 0;
    const isAllCleared = words.length > 0 && completedLevels >= totalLevels;

    const currentLevel = levels.find((l) => l.isCurrent);
    const continueIndex = currentLevel
      ? Math.min(Math.max(currentLevel.start, progress), Math.max(currentLevel.start, currentLevel.end - 1))
      : Math.min(progress, Math.max(0, words.length - 1));

    return (
      <section
        key={stageId}
        className="rounded-2xl sm:rounded-[32px] border border-natural-border/40 bg-white p-5 sm:p-7 shadow-[0_20px_50px_rgba(138,154,91,0.05)] space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-natural-primary font-mono">
                {stageLabel}
              </span>
              <span className="text-natural-border">·</span>
              <span className="text-xs font-mono text-natural-muted tabular-nums">
                共 {words.length} 词 · {totalLevels} 关
              </span>
              {scopeBadge && (
                scopeBadge.scope === 'private' ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/70 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    <Lock className="h-2.5 w-2.5" />
                    仅自己可见
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#eef4e5] border border-natural-primary/25 px-2 py-0.5 text-[10px] font-semibold text-natural-dark">
                    <Globe className="h-2.5 w-2.5 text-natural-primary" />
                    全局共享{scopeBadge.owner ? ` · ${scopeBadge.owner}` : ''}
                  </span>
                )
              )}
              {isAllCleared && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                  <CheckCircle2 className="h-3 w-3" />
                  全部通关
                </span>
              )}
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-natural-dark font-serif mt-1">
              {title}
            </h3>
            <p className="text-xs text-natural-muted mt-0.5">{subtitle}</p>
          </div>

          <button
            type="button"
            onClick={() =>
              onSelectLevel(stageId, isAllCleared ? 0 : continueIndex)
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-natural-primary px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-natural-dark transition-colors cursor-pointer shrink-0"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {isAllCleared ? '重新温习' : totalLearned > 0 ? '继续闯关' : '开始闯关'}
          </button>
        </div>

        {/* Overall Stage Progress */}
        <div className="rounded-2xl bg-natural-light/35 border border-natural-border/30 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-natural-dark">
              阶段总进度：{totalLearned} / {words.length} 词
            </span>
            <span className="font-mono font-bold text-natural-primary tabular-nums">
              已通关 {completedLevels} / {totalLevels} 关 ({pct}%)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white border border-natural-border/30">
            <div
              className="h-full rounded-full bg-natural-primary transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Dynamic Level Grid */}
        {renderLevelGrid(stageId, levels, progress)}
      </section>
    );
  };

  const stage1TotalLevels = Math.ceil(stage1Words.length / safeChunkSize);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Pure Stage Map Header */}
      <div className="rounded-2xl sm:rounded-3xl border border-natural-border/40 bg-white px-5 py-4 shadow-[0_12px_30px_rgba(138,154,91,0.04)]">
        <h2 className="text-lg sm:text-xl font-bold text-natural-dark font-serif">
          分阶段闯关地图
        </h2>
        <p className="text-xs text-natural-muted mt-0.5">
          当前按每 {safeChunkSize} 个单词自动划分为 1 个小关卡（可在「我的 -&gt; 学习偏好设置」调整），点击任意关卡即可进入 4 阶段循环学习
        </p>
      </div>

      {/* Stage 1: Ogden 850 Core Words */}
      {renderPopulatedStageCard(
        'stage-1',
        'Stage 1',
        'Ogden 850 核心词',
        `基础高频 ${stage1Words.length} 词 · 自动划分为 ${stage1TotalLevels} 个关卡，保留您的历史学习进度`,
        stage1Words,
        Math.min(stage1Progress, stage1Words.length),
        stage1Levels
      )}

      {/* Imported Custom Stages (Stage 2, Stage 3, ...) */}
      {populatedCustomStages.map((stage) =>
        renderPopulatedStageCard(
          stage.id,
          `Stage ${stage.stageNumber}`,
          stage.title,
          stage.subtitle || '已导入扩展词书 · 已自动完成 Stage 1 去重',
          stage.words,
          stage.progressIndex,
          customStageLevelsMap.get(stage.id) || [],
          {
            scope: stage.scope === 'private' ? 'private' : 'global',
            owner: stage.owner,
          }
        )
      )}
    </motion.div>
  );
}
