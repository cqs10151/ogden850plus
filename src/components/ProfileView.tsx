import React, { useState, useRef, useEffect } from 'react';
import {
  Sliders,
  Volume2,
  VolumeX,
  Upload,
  Download,
  Trash2,
  BookOpen,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Smartphone,
  Share,
  Database,
  Play,
  X,
  Globe,
  Lock,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  AiEngineStatus,
  CustomStage,
  DailyLog,
  DailySettings,
  LearningMode,
  LevelChunkSizeSetting,
  ShareScope,
  Stage4Mode,
  TtsVoice,
  Word,
} from '../types';
import DailyLoopPanel from './DailyLoopPanel';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  DEFAULT_TTS_VOICE,
  LEVEL_CHUNK_PRESETS,
  TTS_VOICE_OPTIONS,
  resolveLevelChunkSize,
} from '../utils/dailyLoop';
import {
  speak,
  subscribeAudioStatus,
  setPreferredTtsVoice,
  type AudioEngineStatus,
} from '../utils/audio';

export type BackupRestoreStrategy = 'overwrite' | 'merge';

interface ProfileViewProps {
  username: string;
  stage1Words: Word[];
  stage1Progress: number;
  customStages: CustomStage[];
  dailyLogs: Record<string, DailyLog>;
  dailySettings: DailySettings;
  dueCount: number;
  mode: LearningMode;
  onSwitchMode: (mode: LearningMode) => void;
  onUpdateSettings: (patch: Partial<DailySettings>) => void;
  onToggleReading: () => void;
  onOpenImportModal: (defaultTarget: 'stage-2' | 'new') => void;
  onSelectLevel: (stageId: string, startWordIndex: number) => void;
  onDeleteCustomStage: (stageId: string) => void;
  onToggleStageScope: (stageId: string, scope: ShareScope) => void;
  onExportBackup: () => void;
  onRestoreBackup: (backupData: Record<string, any>, strategy: BackupRestoreStrategy) => void;
}

const MODEL_PRESETS = [
  'openai/gpt-oss-20b',
  'deepseek-flash',
  'gemini-flash-latest',
  'gemini-4-hydrogen',
];

export default function ProfileView({
  username,
  stage1Words,
  stage1Progress,
  customStages,
  dailyLogs,
  dailySettings,
  dueCount,
  mode,
  onSwitchMode,
  onUpdateSettings,
  onToggleReading,
  onOpenImportModal,
  onSelectLevel,
  onDeleteCustomStage,
  onToggleStageScope,
  onExportBackup,
  onRestoreBackup,
}: ProfileViewProps) {
  const [goalInput, setGoalInput] = useState(String(dailySettings.dailyNewWordGoal));
  const [goalSavedMsg, setGoalSavedMsg] = useState(false);

  const [modelInput, setModelInput] = useState(
    dailySettings.geminiModel || 'gemini-flash-latest'
  );
  const [modelSavedMsg, setModelSavedMsg] = useState(false);
  const [engineStatus, setEngineStatus] = useState<AiEngineStatus | null>(null);

  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    checks?: Record<
      'groq' | 'deepseek' | 'gemini',
      {
        configured: boolean;
        ok: boolean;
        latencyMs?: number;
        error?: string;
        shortError?: string;
        model?: string;
      }
    >;
  } | null>(null);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [ttsBackendReady, setTtsBackendReady] = useState<boolean | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [audioStatus, setAudioStatus] = useState<AudioEngineStatus>({
    activeEngine: 'idle',
    isPlaying: false,
    lastVoice: dailySettings.ttsVoice || DEFAULT_TTS_VOICE,
  });

  useEffect(() => {
    setGoalInput(String(dailySettings.dailyNewWordGoal));
  }, [dailySettings.dailyNewWordGoal]);

  useEffect(() => {
    setModelInput(dailySettings.geminiModel || 'gemini-flash-latest');
  }, [dailySettings.geminiModel]);

  useEffect(() => {
    let active = true;
    fetch('/api/reading/engine-status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.geminiConfigured === 'boolean') {
          setEngineStatus({
            groqConfigured: Boolean(data.groqConfigured),
            deepseekConfigured: Boolean(data.deepseekConfigured),
            geminiConfigured: Boolean(data.geminiConfigured),
            ecdictReady: Boolean(data.ecdictReady),
            ecdictWordCount:
              typeof data.ecdictWordCount === 'number' ? data.ecdictWordCount : undefined,
          });
        }
      })
      .catch(() => {
        // Ignore network errors during background status check
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAudioStatus((status) => {
      setAudioStatus(status);
    });

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    let active = true;
    fetch('/api/tts/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active) {
          setTtsBackendReady(Boolean(data?.ok));
        }
      })
      .catch(() => {
        if (active) setTtsBackendReady(false);
      });

    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Backup import/restore state
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [pendingBackup, setPendingBackup] = useState<Record<string, any> | null>(null);
  const [restoreStrategy, setRestoreStrategy] = useState<BackupRestoreStrategy>('overwrite');
  const [backupStatusMsg, setBackupStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const soundEnabled = dailySettings.soundEnabled ?? true;
  const stage4Mode: Stage4Mode = dailySettings.stage4Mode === 'cloze' ? 'cloze' : 'tiles';
  const activeTtsVoice: TtsVoice = dailySettings.ttsVoice || DEFAULT_TTS_VOICE;
  const levelChunkSetting: LevelChunkSizeSetting = dailySettings.levelChunkSize ?? 'follow_daily';
  const effectiveChunkSize = resolveLevelChunkSize(dailySettings);
  const stage2 = customStages.find((s) => s.id === 'stage-2');
  const sortedCustomStages = [...customStages].sort(
    (a, b) => a.stageNumber - b.stageNumber
  );

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(goalInput, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 200) {
      onUpdateSettings({ dailyNewWordGoal: parsed });
      setGoalSavedMsg(true);
      setTimeout(() => setGoalSavedMsg(false), 2000);
    }
  };

  const handleSaveModel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = modelInput.trim() || 'gemini-flash-latest';
    setModelInput(trimmed);
    onUpdateSettings({ geminiModel: trimmed });
    setModelSavedMsg(true);
    setTimeout(() => setModelSavedMsg(false), 2000);
  };

  const handleSelectTtsVoice = (voiceId: TtsVoice) => {
    setPreferredTtsVoice(voiceId);
    onUpdateSettings({ ttsVoice: voiceId });
    setGoalSavedMsg(true);
    setTimeout(() => setGoalSavedMsg(false), 2000);
  };

  const handlePreviewCurrentVoice = async () => {
    const preset =
      TTS_VOICE_OPTIONS.find((v) => v.id === activeTtsVoice) || TTS_VOICE_OPTIONS[0];
    setPreviewingVoice(true);
    try {
      await speak(preset.sampleText, 0.95, {
        voice: activeTtsVoice,
        forceTts: true,
      });
    } finally {
      setPreviewingVoice(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    const chosenModel = modelInput.trim() || 'gemini-flash-latest';

    try {
      const res = await fetch('/api/reading/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: chosenModel }),
      });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (data?.engines && typeof data.engines.geminiConfigured === 'boolean') {
        setEngineStatus({
          groqConfigured: Boolean(data.engines.groqConfigured),
          deepseekConfigured: Boolean(data.engines.deepseekConfigured),
          geminiConfigured: Boolean(data.engines.geminiConfigured),
          ecdictReady: Boolean(data.engines.ecdictReady),
          ecdictWordCount:
            typeof data.engines.ecdictWordCount === 'number'
              ? data.engines.ecdictWordCount
              : undefined,
        });
      }

      const engineLabelMap: Record<string, string> = {
        groq: 'Groq 主引擎',
        deepseek: 'DeepSeek 备用',
        gemini: 'Gemini 兜底',
      };

      if (res.ok && data?.ok) {
        const label = engineLabelMap[data.engine] || data.engine || 'AI';
        const msg = data.fallbackUsed
          ? `连接成功（主引擎不可用，已切换 ${label} · ${data.model} · ${data.latencyMs}ms）`
          : `连接成功（${label} · ${data.model} · 耗时 ${data.latencyMs}ms）`;
        setTestResult({
          ok: true,
          message: msg,
          checks: data.engineChecks,
        });
      } else {
        const fallbackErr = rawText
          ? `连接失败 (HTTP ${res.status}): ${rawText.slice(0, 200)}`
          : `连接失败 (HTTP ${res.status})，请检查服务端 GROQ_API_KEY / DEEPSEEK_API_KEY / GEMINI_API_KEY。`;
        setTestResult({
          ok: false,
          message: data?.error || fallbackErr,
          checks: data?.engineChecks,
        });
      }
    } catch (err: any) {
      setTestResult({
        ok: false,
        message: err?.message ? `无法连接后端测试接口：${err.message}` : '无法连接后端测试接口',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setBackupStatusMsg(null);
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('JSON 顶层结构必须是对象');
      }

      const hasValidField =
        typeof parsed.progressIndex === 'number' ||
        (parsed.fsrsCards && typeof parsed.fsrsCards === 'object') ||
        (parsed.dailyLogs && typeof parsed.dailyLogs === 'object') ||
        Array.isArray(parsed.notebook) ||
        Array.isArray(parsed.customStages) ||
        Array.isArray(parsed.customArticles) ||
        Array.isArray(parsed.savedAiStories) ||
        Array.isArray(parsed.readingHistory);

      if (!hasValidField) {
        throw new Error('未在文件中检测到有效词库/进度字段，请确认选择的是本应用导出的 .json 备份文件。');
      }

      setPendingBackup(parsed);
      setRestoreStrategy('overwrite');
    } catch (err: any) {
      setBackupStatusMsg({
        ok: false,
        text: err?.message ? `备份校验失败：${err.message}` : '无法解析所选 JSON 备份文件。',
      });
    }
  };

  const handleConfirmRestoreBackup = () => {
    if (!pendingBackup) return;
    onRestoreBackup(pendingBackup, restoreStrategy);
    setPendingBackup(null);
    setBackupStatusMsg({
      ok: true,
      text:
        restoreStrategy === 'overwrite'
          ? '已通过备份文件覆盖恢复全部学习进度、FSRS 卡片、打卡日历与自定义文章。'
          : '已将备份文件中的学习进度、FSRS 卡片、打卡日历与自定义文章智能合并生效。',
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Profile Header Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl sm:rounded-3xl border border-natural-border/40 bg-white px-5 py-4 shadow-[0_12px_30px_rgba(138,154,91,0.04)]">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-natural-dark font-serif">
            个人中心 · {username}
          </h2>
          <p className="text-xs text-natural-muted mt-0.5">
            管理每日学习闭环、学习偏好、词库导入与数据备份
          </p>
        </div>

        {/* PWA Install Trigger */}
        {!isInstalled && (isInstallable || isIOS) && (
          <button
            type="button"
            onClick={() => {
              if (isInstallable) {
                install();
              } else {
                setShowIOSGuide(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-natural-primary/40 bg-natural-light/50 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
          >
            <Smartphone className="h-3.5 w-3.5 text-natural-primary" />
            {isIOS ? '添加到 iPhone 主屏幕' : '安装桌面 / 手机应用'}
          </button>
        )}
      </div>

      {/* Responsive 2-Column Independent Stack Layout on Desktop, Single Column on Mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="space-y-6">
          {/* MODULE A: Daily Loop & 30-Day Heatmap Calendar */}
          <DailyLoopPanel
            variant="sidebar"
            hideSettingsToggle={true}
            dailyLogs={dailyLogs}
            dailySettings={dailySettings}
            dueCount={dueCount}
            mode={mode}
            onSwitchMode={onSwitchMode}
            onUpdateSettings={onUpdateSettings}
            onToggleReading={onToggleReading}
          />

          {/* MODULE C: Wordbook Management & Data Backup Center */}
          <div className="rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_20px_50px_rgba(138,154,91,0.06)] space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-natural-light pb-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-natural-primary" />
                <h3 className="text-sm font-extrabold text-natural-dark">词库管理与数据中心</h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenImportModal(stage2 && stage2.words.length > 0 ? 'new' : 'stage-2')
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-natural-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                导入新词书
              </button>
            </div>

            {/* Stage List */}
            <div className="space-y-2.5">
              {/* Stage 1 Core */}
              <div className="rounded-2xl border border-natural-border/40 bg-natural-light/25 p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-natural-primary">Stage 1</span>
                    <span className="font-bold text-natural-dark truncate">Ogden 850 核心词</span>
                  </div>
                  <p className="text-[11px] text-natural-muted font-mono tabular-nums mt-0.5">
                    共 {stage1Words.length} 词 · 已学 {Math.min(stage1Progress, stage1Words.length)} 词
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectLevel('stage-1', Math.min(stage1Progress, stage1Words.length))}
                  className="inline-flex items-center gap-1 rounded-xl border border-natural-border/60 bg-white px-3 py-1.5 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer shrink-0"
                >
                  <Play className="h-3 w-3 text-natural-primary" />
                  学习
                </button>
              </div>

              {/* Stage 2 Empty Prompt */}
              {(!stage2 || stage2.words.length === 0) && (
                <div className="rounded-2xl border border-dashed border-natural-border bg-natural-light/15 p-4 text-center space-y-2.5">
                  <p className="text-xs font-bold text-natural-dark">
                    Stage 2 · 进阶扩展词库待导入
                  </p>
                  <p className="text-[11px] text-natural-muted leading-relaxed">
                    完成 Stage 1 或准备好进阶词书后，可导入 VOA 1500 / 4000 Essential 等 CSV / JSON 词库（自动对比去重）。
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenImportModal('stage-2')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-natural-primary/40 bg-white px-4 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-natural-primary" />
                    导入 CSV / JSON 扩展词库
                  </button>
                </div>
              )}

              {/* Imported Custom Stages */}
              {sortedCustomStages.map((cs) => {
                const isOwner = !cs.owner || cs.owner === username;
                const isPrivate = cs.scope === 'private';
                return (
                  <div
                    key={cs.id}
                    className="rounded-2xl border border-natural-border/40 bg-natural-light/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-natural-primary">
                          Stage {cs.stageNumber}
                        </span>
                        <span className="font-bold text-natural-dark truncate">{cs.title}</span>
                        {isPrivate ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Lock className="h-2.5 w-2.5" />
                            仅自己可见
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#eef4e5] border border-natural-primary/25 px-1.5 py-0.5 text-[10px] font-semibold text-natural-dark">
                            <Globe className="h-2.5 w-2.5 text-natural-primary" />
                            全局共享{!isOwner && cs.owner ? ` · ${cs.owner}` : ''}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-natural-muted font-mono tabular-nums mt-0.5">
                        共 {cs.words.length} 词 · 我的进度 {Math.min(cs.progressIndex, cs.words.length)} 词
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleStageScope(cs.id, isPrivate ? 'global' : 'private')
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-natural-border/60 bg-white px-2 py-1.5 text-[11px] font-semibold text-natural-muted hover:text-natural-dark hover:bg-natural-light cursor-pointer"
                          title={isPrivate ? '切换为所有登录用户可见' : '切换为仅自己可见'}
                        >
                          {isPrivate ? (
                            <>
                              <Globe className="h-3 w-3 text-natural-primary" />
                              设为全局
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3 text-amber-600" />
                              设为私有
                            </>
                          )}
                        </button>
                      )}

                      {isOwner && cs.id === 'stage-2' && (
                        <button
                          type="button"
                          onClick={() => onOpenImportModal('stage-2')}
                          className="rounded-lg border border-natural-border/60 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-natural-dark hover:bg-natural-light cursor-pointer"
                        >
                          追加
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSelectLevel(cs.id, cs.progressIndex)}
                        className="inline-flex items-center gap-1 rounded-lg border border-natural-border/60 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-natural-dark hover:bg-natural-light cursor-pointer"
                      >
                        <BookOpen className="h-3 w-3 text-natural-primary" />
                        学习
                      </button>

                      {isOwner &&
                        (confirmDeleteId === cs.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteCustomStage(cs.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded bg-natural-coral px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                            >
                              删
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded bg-natural-light px-2 py-1 text-[10px] font-semibold text-natural-dark cursor-pointer"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(cs.id)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-natural-border/50 bg-white text-natural-muted hover:text-natural-coral cursor-pointer"
                            title="移除该词库"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <hr className="border-natural-light" />

            {/* Export & Import JSON Backup (Unified vertical flex-col layout) */}
            <div className="space-y-2.5">
              <div className="flex flex-col gap-3">
                <div>
                  <p className="text-xs font-bold text-natural-dark">学习进度本地备份与恢复</p>
                  <p className="text-[11px] text-natural-muted mt-0.5 leading-relaxed">
                    导出或恢复词汇进度、FSRS 卡片、打卡日历、扩展词书与自定义文章
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleSelectBackupFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-natural-border/70 bg-natural-light/40 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-natural-primary" />
                    导出进度备份 (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => backupFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-natural-primary/50 bg-white px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-light/50 transition-colors cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-natural-primary" />
                    导入恢复备份 (.json)
                  </button>
                </div>
              </div>

              {backupStatusMsg && (
                <div
                  className={`flex items-start gap-2 rounded-2xl border px-3 py-2.5 text-xs font-semibold ${
                    backupStatusMsg.ok
                      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800'
                      : 'border-natural-coral/30 bg-natural-coral/10 text-natural-coral'
                  }`}
                >
                  {backupStatusMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-natural-coral mt-0.5" />
                  )}
                  <span>{backupStatusMsg.text}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          {/* MODULE B: Learning Preferences */}
          <div className="rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_20px_50px_rgba(138,154,91,0.06)] space-y-5">
          <div className="flex items-center justify-between border-b border-natural-light pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-natural-primary" />
              <h3 className="text-sm font-extrabold text-natural-dark">学习偏好设置</h3>
            </div>
            {goalSavedMsg && (
              <span className="text-xs font-semibold text-emerald-700">已保存设置</span>
            )}
          </div>

          {/* Daily Goal Presets & Custom Input */}
          <form onSubmit={handleSaveGoal} className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="profile-daily-goal"
                className="text-xs font-bold text-natural-dark"
              >
                每日新学单词上限
              </label>
              <span className="text-[11px] font-mono text-natural-muted">
                当前：{dailySettings.dailyNewWordGoal} 词/天
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[5, 10, 15, 20, 30].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setGoalInput(String(preset));
                    onUpdateSettings({ dailyNewWordGoal: preset });
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold font-mono transition-colors cursor-pointer ${
                    dailySettings.dailyNewWordGoal === preset
                      ? 'bg-natural-primary text-white'
                      : 'bg-natural-light/40 border border-natural-border/50 text-natural-dark hover:bg-natural-light'
                  }`}
                >
                  {preset} 词
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                id="profile-daily-goal"
                type="number"
                min={1}
                max={200}
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                className="w-24 rounded-xl border border-natural-border bg-natural-light/20 px-3 py-1.5 text-xs font-mono font-bold text-natural-dark focus:border-natural-primary focus:bg-white focus:outline-none"
              />
              <span className="text-xs text-natural-muted">词/天（1~200）</span>
              <button
                type="submit"
                className="ml-auto rounded-xl bg-natural-primary px-4 py-1.5 text-xs font-semibold text-white hover:bg-natural-dark transition-colors cursor-pointer"
              >
                应用
              </button>
            </div>
          </form>

          <hr className="border-natural-light" />

          {/* Level Chunk Size Setting (Dynamic Stage Map Levels) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-natural-dark">每关单词数（闯关地图）</p>
                <p className="text-[11px] text-natural-muted mt-0.5">
                  推荐跟随每日新学上限，每天刚好通关 1 关
                </p>
              </div>
              <span className="text-[11px] font-mono font-semibold text-natural-primary">
                当前生效：{effectiveChunkSize} 词/关
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onUpdateSettings({ levelChunkSize: 'follow_daily' });
                  setGoalSavedMsg(true);
                  setTimeout(() => setGoalSavedMsg(false), 2000);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  levelChunkSetting === 'follow_daily'
                    ? 'bg-natural-primary text-white'
                    : 'bg-natural-light/40 border border-natural-border/50 text-natural-dark hover:bg-natural-light'
                }`}
              >
                跟随每日新学上限（推荐）
              </button>
              {LEVEL_CHUNK_PRESETS.map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ levelChunkSize: num as LevelChunkSizeSetting });
                    setGoalSavedMsg(true);
                    setTimeout(() => setGoalSavedMsg(false), 2000);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold font-mono transition-colors cursor-pointer ${
                    levelChunkSetting === num
                      ? 'bg-natural-primary text-white'
                      : 'bg-natural-light/40 border border-natural-border/50 text-natural-dark hover:bg-natural-light'
                  }`}
                >
                  {num} 词/关
                </button>
              ))}
            </div>
          </div>

          <hr className="border-natural-light" />

          {/* Stage 4 Mode Preference */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-natural-dark">阶段 4 例句巩固模式</p>
              <p className="text-[11px] text-natural-muted mt-0.5">
                推荐“词块重组”，手机端无需盲打整句
              </p>
            </div>

            <div className="flex items-center rounded-xl bg-natural-light p-1">
              <button
                type="button"
                onClick={() => onUpdateSettings({ stage4Mode: 'tiles' })}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  stage4Mode === 'tiles'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                词块重组
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ stage4Mode: 'cloze' })}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  stage4Mode === 'cloze'
                    ? 'bg-white text-natural-dark shadow-sm'
                    : 'text-natural-muted hover:text-natural-dark'
                }`}
              >
                核心词挖空
              </button>
            </div>
          </div>

          <hr className="border-natural-light" />

          {/* Pronunciation Voice / Accent Selector */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-natural-dark">发音口音 / 音色选择</p>
                <p className="text-[11px] text-natural-muted mt-0.5">
                  单词优先真人词典音频，例句与文章使用 Edge Neural 神经语音
                </p>
              </div>
              <button
                type="button"
                disabled={previewingVoice}
                onClick={handlePreviewCurrentVoice}
                className="inline-flex items-center gap-1.5 rounded-xl border border-natural-primary/40 bg-natural-light/50 px-3 py-1.5 text-xs font-semibold text-natural-dark hover:bg-natural-light transition-colors disabled:opacity-60 cursor-pointer"
              >
                {previewingVoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-natural-primary" />
                    试听中...
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5 text-natural-primary" />
                    试听当前音色
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {TTS_VOICE_OPTIONS.map((opt) => {
                const selected = activeTtsVoice === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectTtsVoice(opt.id)}
                    className={`flex flex-col items-start rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                      selected
                        ? 'border-natural-primary bg-[#f3f6ec] shadow-xs'
                        : 'border-natural-border/50 bg-natural-light/25 hover:border-natural-primary/50 hover:bg-natural-light/50'
                    }`}
                  >
                    <span
                      className={`text-xs font-bold ${
                        selected ? 'text-natural-dark' : 'text-natural-text'
                      }`}
                    >
                      {opt.label}
                    </span>
                    <span className="mt-0.5 text-[10px] font-mono text-natural-muted">
                      {opt.accentLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Live Audio Engine Status Hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-natural-light/35 border border-natural-border/30 px-3 py-2 text-[11px]">
              <span className="font-semibold text-natural-dark">
                语音引擎状态：
                {!isOnline || ttsBackendReady === false
                  ? '离线 / 降级浏览器语音兜底'
                  : audioStatus.activeEngine === 'speech-synthesis'
                  ? '当前已降级为浏览器自然语音兜底'
                  : '在线（真人词典 + Edge Neural TTS）'}
              </span>
              <span className="font-mono text-[10px] text-natural-muted">
                {audioStatus.activeEngine === 'edge-neural'
                  ? '最近播放：Edge Neural'
                  : audioStatus.activeEngine === 'dictionary-audio'
                  ? '最近播放：真人词典 MP3'
                  : audioStatus.activeEngine === 'speech-synthesis'
                  ? '最近播放：浏览器兜底'
                  : ttsBackendReady
                  ? '后端缓存就绪'
                  : '三层容灾就绪'}
              </span>
            </div>
          </div>

          <hr className="border-natural-light" />

          {/* Sound Feedback Switch */}
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-natural-dark">答对 / 通关提示音效</p>
              <p className="text-[11px] text-natural-muted mt-0.5">
                拼写正确或每日闭环达成时播放轻柔提示音
              </p>
            </div>

            <button
              type="button"
              onClick={() => onUpdateSettings({ soundEnabled: !soundEnabled })}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                soundEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-natural-light/60 border border-natural-border/60 text-natural-muted'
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
          </div>

          {/* MODULE D: AI Reading Engine & Model Connectivity */}
          <div className="rounded-3xl border border-natural-border/40 bg-white p-5 sm:p-6 shadow-[0_20px_50px_rgba(138,154,91,0.06)] space-y-4">
          <div className="flex items-center justify-between border-b border-natural-light pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-natural-primary" />
              <h3 className="text-sm font-extrabold text-natural-dark">
                AI 阅读引擎与模型设置
              </h3>
            </div>
            {modelSavedMsg && (
              <span className="text-xs font-semibold text-emerald-700">模型已保存</span>
            )}
          </div>

          <div className="rounded-2xl bg-natural-light/35 border border-natural-border/30 p-3.5 text-xs text-natural-muted leading-relaxed space-y-2.5">
            <p>
              三层 AI 容灾路由：<code className="font-mono text-natural-dark">Groq (4.5s)</code>{' '}
              {'->'} <code className="font-mono text-natural-dark">DeepSeek (6s)</code>{' '}
              {'->'} <code className="font-mono text-natural-dark">Gemini (4s)</code>
              。点词查词优先毫秒返回本地词库 / ECDICT 释义，再异步补充 AI 语境与原句翻译。
            </p>
            {engineStatus && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    engineStatus.groqConfigured
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-white border border-natural-border/50 text-natural-muted'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      engineStatus.groqConfigured ? 'bg-emerald-500' : 'bg-natural-border'
                    }`}
                  />
                  Groq 主引擎：{engineStatus.groqConfigured ? '已配置' : '未配置'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    engineStatus.deepseekConfigured
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-white border border-natural-border/50 text-natural-muted'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      engineStatus.deepseekConfigured ? 'bg-emerald-500' : 'bg-natural-border'
                    }`}
                  />
                  DeepSeek 备用：{engineStatus.deepseekConfigured ? '已配置' : '未配置'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    engineStatus.geminiConfigured
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-white border border-natural-border/50 text-natural-muted'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      engineStatus.geminiConfigured ? 'bg-emerald-500' : 'bg-natural-border'
                    }`}
                  />
                  Gemini 兜底：{engineStatus.geminiConfigured ? '已配置' : '未配置'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    engineStatus.ecdictReady
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-white border border-natural-border/50 text-natural-muted'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      engineStatus.ecdictReady ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                  本地 ECDICT 词库：
                  {engineStatus.ecdictReady
                    ? `已挂载就绪${engineStatus.ecdictWordCount ? ` (${engineStatus.ecdictWordCount.toLocaleString()} 词)` : ''}`
                    : '未挂载（已启用 Ogden 850 + 缓存兜底）'}
                </span>
              </div>
            )}
          </div>

          <form onSubmit={handleSaveModel} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="gemini-model-input"
                className="text-xs font-bold text-natural-dark block"
              >
                兜底 / 指定推理模型（Groq 优先路由）
              </label>

              <div className="flex flex-wrap gap-1.5">
                {MODEL_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setModelInput(m);
                      onUpdateSettings({ geminiModel: m });
                    }}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                      (dailySettings.geminiModel || 'gemini-flash-latest') === m
                        ? 'bg-natural-primary text-white'
                        : 'bg-natural-light/40 border border-natural-border/50 text-natural-dark hover:bg-natural-light'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  id="gemini-model-input"
                  type="text"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder="gemini-flash-latest"
                  className="flex-1 rounded-xl border border-natural-border bg-natural-light/20 px-3 py-2 text-xs font-mono font-semibold text-natural-dark focus:border-natural-primary focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-natural-light border border-natural-border/60 px-3.5 py-2 text-xs font-semibold text-natural-dark hover:bg-natural-border/30 transition-colors cursor-pointer shrink-0"
                >
                  保存模型
                </button>
              </div>
            </div>
          </form>

          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              disabled={testingConn}
              onClick={handleTestConnection}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-natural-primary px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-natural-dark transition-colors disabled:opacity-60 cursor-pointer min-h-[42px]"
            >
              {testingConn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在检测 Groq / DeepSeek / Gemini 连通性...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  测试全引擎 API 连通性
                </>
              )}
            </button>

            {testResult && (
              <div
                className={`rounded-2xl border p-3 text-xs font-semibold space-y-2 ${
                  testResult.ok
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                    : 'border-natural-coral/30 bg-natural-coral/10 text-natural-coral'
                }`}
              >
                <div className="flex items-start gap-2">
                  {testResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-natural-coral mt-0.5" />
                  )}
                  <span className="leading-relaxed break-words">{testResult.message}</span>
                </div>
                {testResult.checks && (
                  <div className="flex flex-wrap gap-1.5 pl-6 text-[11px] font-mono">
                    {(['groq', 'deepseek', 'gemini'] as const).map((key) => {
                      const c = testResult.checks?.[key];
                      if (!c) return null;
                      const title =
                        key === 'groq' ? 'Groq' : key === 'deepseek' ? 'DeepSeek' : 'Gemini';
                      return (
                        <span
                          key={key}
                          title={c.error || c.model}
                          className={`rounded-md px-2 py-0.5 border ${
                            !c.configured
                              ? 'bg-white/70 border-natural-border/50 text-natural-muted'
                              : c.ok
                              ? 'bg-white border-emerald-200 text-emerald-700'
                              : 'bg-white border-natural-coral/40 text-natural-coral'
                          }`}
                        >
                          {title}:{' '}
                          {!c.configured
                            ? '未配置'
                            : c.ok
                            ? `✓ ${c.latencyMs}ms`
                            : `✗ ${c.shortError || c.error?.slice(0, 24) || '连接异常'}`}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
          </div>
        </div>
      </div>

      {/* iOS Safari Add to Home Screen Guide Modal */}
      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-sm rounded-3xl border border-natural-border bg-white p-6 shadow-xl space-y-4">
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-natural-muted hover:bg-natural-light cursor-pointer"
              aria-label="关闭指引"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-natural-primary text-white">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-base font-bold text-natural-dark font-serif">
                  添加到 iPhone 主屏幕
                </h4>
                <p className="text-[11px] text-natural-muted">支持全屏离线背词体验</p>
              </div>
            </div>
            <ol className="space-y-2 text-xs text-natural-dark leading-relaxed bg-natural-light/30 rounded-2xl p-3.5">
              <li className="flex items-start gap-2">
                <span className="font-mono font-bold text-natural-primary">1.</span>
                <span>
                  在 Safari 底部工具栏点击 <Share className="inline h-3.5 w-3.5 text-natural-primary" />{' '}
                  <strong>分享</strong> 按钮
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-mono font-bold text-natural-primary">2.</span>
                <span>
                  向下滚动并点击 <strong>添加到主屏幕</strong>，确认添加即可
                </span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full rounded-xl bg-natural-primary py-2.5 text-xs font-semibold text-white hover:bg-natural-dark cursor-pointer"
            >
              我知道了
            </button>
          </div>
        </div>
      )}
      {/* Backup Restore Confirmation Modal */}
      {pendingBackup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-md rounded-3xl border border-natural-border bg-white p-6 shadow-2xl space-y-4">
            <button
              type="button"
              onClick={() => setPendingBackup(null)}
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-natural-muted hover:bg-natural-light cursor-pointer"
              aria-label="取消恢复"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-natural-primary text-white">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-base font-bold text-natural-dark font-serif">
                  确认恢复学习备份？
                </h4>
                <p className="text-[11px] text-natural-muted">
                  将覆盖/合并当前学习进度、FSRS卡片、打卡日历与自定义文章
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-natural-light/35 border border-natural-border/40 p-3.5 text-xs space-y-1.5 font-mono text-natural-dark">
              {pendingBackup.username && (
                <p>备份账号：{String(pendingBackup.username)}</p>
              )}
              {pendingBackup.exportedAt && (
                <p>导出时间：{new Date(pendingBackup.exportedAt).toLocaleString()}</p>
              )}
              <p>
                Stage 1 进度：{Number(pendingBackup.progressIndex || 0)} 词 · FSRS 卡片：
                {pendingBackup.fsrsCards ? Object.keys(pendingBackup.fsrsCards).length : 0} 张
              </p>
              <p>
                打卡记录：{pendingBackup.dailyLogs ? Object.keys(pendingBackup.dailyLogs).length : 0} 天 · 自定义文章：
                {Array.isArray(pendingBackup.customArticles) ? pendingBackup.customArticles.length : 0} 篇
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-bold text-natural-dark">选择恢复方式：</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRestoreStrategy('overwrite')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                    restoreStrategy === 'overwrite'
                      ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark'
                      : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                  }`}
                >
                  覆盖恢复（以备份为准）
                </button>
                <button
                  type="button"
                  onClick={() => setRestoreStrategy('merge')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                    restoreStrategy === 'merge'
                      ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark'
                      : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                  }`}
                >
                  智能合并（保留双方记录）
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingBackup(null)}
                className="rounded-xl bg-natural-light px-4 py-2.5 text-xs font-semibold text-natural-dark hover:bg-natural-border/40 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmRestoreBackup}
                className="rounded-xl bg-natural-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-natural-dark shadow-sm cursor-pointer"
              >
                确认恢复并立即生效
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
