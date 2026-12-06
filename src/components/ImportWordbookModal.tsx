import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ArrowRight,
  Layers,
  Globe,
  Lock,
  Loader2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { CustomStage, ShareScope, Word } from '../types';
import {
  parseWordbookFile,
  guessFieldMapping,
  buildDeduplicatedWords,
  type ParsedTableData,
  type FieldMapping,
  type DeduplicatedImportResult,
} from '../utils/wordbookImport';

interface ImportWordbookModalProps {
  isOpen: boolean;
  onClose: () => void;
  username: string;
  stage1Words: Word[];
  customStages: CustomStage[];
  defaultTarget?: 'stage-2' | 'new';
  nextWordId: number;
  onConfirmImport: (params: {
    targetMode: 'stage-2' | 'new';
    newStageTitle: string;
    importedWords: Word[];
    scope: ShareScope;
  }) => Promise<string> | string; // returns target stageId
  onStartStage?: (stageId: string) => void;
}

export default function ImportWordbookModal({
  isOpen,
  onClose,
  username,
  stage1Words,
  customStages,
  defaultTarget = 'stage-2',
  nextWordId,
  onConfirmImport,
  onStartStage,
}: ImportWordbookModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const stage2 = customStages.find((s) => s.id === 'stage-2');
  const stage2OwnedByOther = Boolean(
    stage2 && stage2.owner && stage2.owner !== username
  );
  const nextStageNumber =
    customStages.length > 0
      ? Math.max(2, ...customStages.map((s) => s.stageNumber)) + 1
      : 3;

  const [targetMode, setTargetMode] = useState<'stage-2' | 'new'>(
    stage2OwnedByOther ? 'new' : defaultTarget
  );
  const [newStageTitle, setNewStageTitle] = useState(`扩展词库 Stage ${nextStageNumber}`);
  const [scope, setScope] = useState<ShareScope>('global');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTargetMode(stage2OwnedByOther ? 'new' : defaultTarget);
      setNewStageTitle(`扩展词库 Stage ${nextStageNumber}`);
      setScope('global');
      setIsSubmitting(false);
    }
  }, [isOpen, defaultTarget, nextStageNumber, stage2OwnedByOther]);
  const [rawFileName, setRawFileName] = useState('');
  const [rawFileContent, setRawFileContent] = useState('');
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [parsedData, setParsedData] = useState<ParsedTableData | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<FieldMapping>({
    word: '',
    phonetic: '',
    meaning: '',
    example: '',
    example_cn: '',
  });
  const [importDoneResult, setImportDoneResult] = useState<{
    result: DeduplicatedImportResult;
    targetStageId: string;
    targetLabel: string;
  } | null>(null);

  // Reset modal internal state when closing
  const handleClose = () => {
    setRawFileName('');
    setRawFileContent('');
    setParsedData(null);
    setParseError(null);
    setImportDoneResult(null);
    onClose();
  };

  const processFileContent = (name: string, content: string, headerFlag: boolean) => {
    try {
      setParseError(null);
      const parsed = parseWordbookFile(name, content, headerFlag);
      setParsedData(parsed);
      setMapping(guessFieldMapping(parsed.headers));
    } catch (err: any) {
      setParsedData(null);
      setParseError(err?.message || '文件解析失败，请确认格式为标准 CSV 或 JSON。');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawFileName(file.name);
      setRawFileContent(text);
      setImportDoneResult(null);
      processFileContent(file.name, text, hasHeaderRow);
    };
    reader.onerror = () => {
      setParseError('读取文件失败，请重试。');
    };
    reader.readAsText(file, 'utf-8');
    // Allow re-uploading the same file
    e.target.value = '';
  };

  const handleToggleHeaderRow = (checked: boolean) => {
    setHasHeaderRow(checked);
    if (rawFileContent && rawFileName) {
      processFileContent(rawFileName, rawFileContent, checked);
    }
  };

  const existingTargetWords = useMemo(() => {
    if (targetMode === 'stage-2') {
      return stage2?.words ?? [];
    }
    return [];
  }, [targetMode, stage2]);

  const dedupPreview = useMemo(() => {
    if (!parsedData || !mapping.word) return null;
    return buildDeduplicatedWords(
      parsedData.rows,
      mapping,
      stage1Words,
      existingTargetWords,
      nextWordId
    );
  }, [parsedData, mapping, stage1Words, existingTargetWords, nextWordId]);

  const previewRows = useMemo(() => {
    if (!parsedData) return [];
    return parsedData.rows.slice(0, 3);
  }, [parsedData]);

  const handleConfirm = async () => {
    if (!dedupPreview || dedupPreview.newWords.length === 0 || isSubmitting) return;
    const finalTitle =
      targetMode === 'stage-2'
        ? stage2?.title || '进阶扩展词库'
        : newStageTitle.trim() || `扩展词库 Stage ${nextStageNumber}`;

    setIsSubmitting(true);
    setParseError(null);
    try {
      const stageId = await onConfirmImport({
        targetMode,
        newStageTitle: finalTitle,
        importedWords: dedupPreview.newWords,
        scope,
      });

      setImportDoneResult({
        result: dedupPreview,
        targetStageId: stageId,
        targetLabel:
          targetMode === 'stage-2' ? `Stage 2 · ${finalTitle}` : `Stage ${nextStageNumber} · ${finalTitle}`,
      });
    } catch (err: any) {
      setParseError(err?.message || '导入词书失败，请稍后重试。');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-natural-dark/30 backdrop-blur-xs p-3 sm:p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ duration: 0.18 }}
          className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-3xl border border-natural-border bg-white shadow-2xl"
        >
          {/* Header */}
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-natural-light bg-white/95 backdrop-blur-sm px-5 py-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-natural-light text-natural-dark">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-natural-dark font-serif">
                  导入新词书 (CSV / JSON)
                </h3>
                <p className="text-[11px] text-natural-muted">
                  支持智能字段映射、前 3 行预览与 Stage 1 自动去重
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-natural-muted hover:bg-natural-light hover:text-natural-dark transition-colors cursor-pointer"
              aria-label="关闭弹窗"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="p-5 sm:p-6 space-y-5">
            {importDoneResult ? (
              /* Import Success Summary Screen */
              <div className="py-6 text-center space-y-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <div className="space-y-1.5">
                  <h4 className="text-xl font-bold text-natural-dark font-serif">
                    词书导入成功！
                  </h4>
                  <p className="text-sm font-semibold text-emerald-700">
                    检测到 {importDoneResult.result.duplicateWithStage1Count} 个已学重复词，已自动跳过，仅导入新词{' '}
                    {importDoneResult.result.newWords.length} 个
                  </p>
                  {importDoneResult.result.duplicateWithinSourceOrTargetCount > 0 && (
                    <p className="text-xs text-natural-muted">
                      （另跳过词书内部/目标库重复词 {importDoneResult.result.duplicateWithinSourceOrTargetCount} 个）
                    </p>
                  )}
                  <p className="text-xs text-natural-muted pt-1">
                    已归入：<span className="font-bold text-natural-dark">{importDoneResult.targetLabel}</span>
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-3">
                  {onStartStage && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetId = importDoneResult.targetStageId;
                        handleClose();
                        onStartStage(targetId);
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-natural-primary px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-natural-dark transition-colors cursor-pointer"
                    >
                      立即开始学习该词书
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClose}
                    className="inline-flex items-center gap-2 rounded-xl border border-natural-border bg-natural-light/40 px-5 py-2.5 text-sm font-semibold text-natural-dark hover:bg-natural-light transition-colors cursor-pointer"
                  >
                    返回闯关地图
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* 1. Target Stage Selector & Visibility Scope */}
                <div className="space-y-3">
                  <label className="text-xs font-bold uppercase tracking-wider text-natural-muted flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5" />
                    1. 选择词书归属阶段与可见范围
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={stage2OwnedByOther}
                      onClick={() => setTargetMode('stage-2')}
                      className={`rounded-2xl border p-3.5 text-left transition-all ${
                        stage2OwnedByOther
                          ? 'border-natural-border/40 bg-natural-light/20 opacity-60 cursor-not-allowed'
                          : targetMode === 'stage-2'
                          ? 'border-natural-primary bg-natural-light/45 ring-2 ring-natural-light cursor-pointer'
                          : 'border-natural-border/60 bg-white hover:bg-natural-light/20 cursor-pointer'
                      }`}
                    >
                      <p className="text-xs font-bold text-natural-dark">
                        归入 Stage 2 · 进阶扩展词库
                      </p>
                      <p className="text-[11px] text-natural-muted mt-0.5">
                        {stage2OwnedByOther
                          ? `已被 ${stage2?.owner} 创建为全局词书，请新建独立 Stage`
                          : stage2 && stage2.words.length > 0
                          ? `当前已有 ${stage2.words.length} 词，将追加不重复新词`
                          : '将导入至 Stage 2 扩展词库'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTargetMode('new')}
                      className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                        targetMode === 'new'
                          ? 'border-natural-primary bg-natural-light/45 ring-2 ring-natural-light'
                          : 'border-natural-border/60 bg-white hover:bg-natural-light/20'
                      }`}
                    >
                      <p className="text-xs font-bold text-natural-dark">
                        新建独立 Stage {nextStageNumber}
                      </p>
                      <p className="text-[11px] text-natural-muted mt-0.5">
                        单独创建一本词书（如 VOA 1500 / 4000 Essential）
                      </p>
                    </button>
                  </div>

                  {targetMode === 'new' && (
                    <div className="pt-1">
                      <input
                        type="text"
                        value={newStageTitle}
                        onChange={(e) => setNewStageTitle(e.target.value)}
                        placeholder="请输入词书名称，例如：VOA 1500 核心词"
                        className="w-full rounded-xl border border-natural-border bg-natural-light/20 px-3.5 py-2 text-sm font-semibold text-natural-dark focus:border-natural-primary focus:bg-white focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Visibility Scope Selector (Default: global) */}
                  <div className="rounded-2xl border border-natural-border/50 bg-natural-light/20 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-natural-dark">可见范围</span>
                      <span className="text-[11px] text-natural-muted">
                        各用户学习进度与 FSRS 卡片彼此完全独立
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setScope('global')}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all cursor-pointer ${
                          scope === 'global'
                            ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark shadow-xs'
                            : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                        }`}
                      >
                        <Globe className="h-3.5 w-3.5 text-natural-primary shrink-0" />
                        <span>全局共享（所有登录用户可见）</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setScope('private')}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all cursor-pointer ${
                          scope === 'private'
                            ? 'border-natural-primary bg-[#f3f6ec] text-natural-dark shadow-xs'
                            : 'border-natural-border/50 bg-white text-natural-muted hover:text-natural-dark'
                        }`}
                      >
                        <Lock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>仅自己可见（私有）</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. File Upload Area */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-natural-muted">
                      2. 上传 .csv 或 .json 词库文件
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-natural-muted cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hasHeaderRow}
                        onChange={(e) => handleToggleHeaderRow(e.target.checked)}
                        className="rounded border-natural-border text-natural-primary focus:ring-natural-primary"
                      />
                      CSV 首行为列名表头
                    </label>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.json,text/csv,application/json"
                    onChange={handleFileChange}
                    className="hidden"
                  />

                  {!parsedData ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full rounded-2xl border-2 border-dashed border-natural-border hover:border-natural-primary bg-natural-light/20 hover:bg-natural-light/40 p-6 text-center transition-all cursor-pointer"
                    >
                      <Upload className="mx-auto h-7 w-7 text-natural-primary mb-2" />
                      <p className="text-sm font-bold text-natural-dark">
                        点击选择本地 .csv 或 .json 文件
                      </p>
                      <p className="text-xs text-natural-muted mt-1">
                        支持 UTF-8 编码的 CSV 表格或 JSON 对象数组（除“单词”外其余字段可留空）
                      </p>
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-natural-border/60 bg-natural-light/30 px-4 py-3">
                      <div className="flex items-center gap-2 text-xs">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span className="font-bold text-natural-dark">{parsedData.fileName}</span>
                        <span className="text-natural-muted font-mono tabular-nums">
                          ({parsedData.format.toUpperCase()} · 共 {parsedData.rows.length} 行 ·{' '}
                          {parsedData.headers.length} 列)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-xs font-semibold text-natural-primary hover:text-natural-dark cursor-pointer"
                      >
                        更换文件
                      </button>
                    </div>
                  )}

                  {parseError && (
                    <div className="flex items-center gap-2 rounded-xl border border-natural-coral/30 bg-natural-coral/10 px-3.5 py-2.5 text-xs font-semibold text-natural-coral">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{parseError}</span>
                    </div>
                  )}
                </div>

                {/* 3. Smart Field Mapping + First 3 Rows Preview */}
                {parsedData && (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold uppercase tracking-wider text-natural-muted flex items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5 text-natural-primary" />
                          3. 智能字段映射（除单词外允许为空）
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {[
                          { key: 'word' as const, label: '单词 (word)', required: true },
                          { key: 'phonetic' as const, label: '音标 (phonetic)', required: false },
                          { key: 'meaning' as const, label: '中文释义 (meaning)', required: false },
                          { key: 'example' as const, label: '英文例句 (example)', required: false },
                          {
                            key: 'example_cn' as const,
                            label: '例句中文翻译 (example_cn)',
                            required: false,
                          },
                        ].map((field) => (
                          <div
                            key={field.key}
                            className="rounded-xl border border-natural-border/60 bg-natural-light/20 p-2.5"
                          >
                            <label className="block text-[11px] font-bold text-natural-dark mb-1">
                              {field.label}
                              {field.required && (
                                <span className="ml-1 text-natural-coral">*必填</span>
                              )}
                            </label>
                            <select
                              value={mapping[field.key]}
                              onChange={(e) =>
                                setMapping((prev) => ({
                                  ...prev,
                                  [field.key]: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-natural-border bg-white px-2.5 py-1.5 text-xs font-medium text-natural-dark focus:border-natural-primary focus:outline-none"
                            >
                              {!field.required && <option value="">-- 不导入 / 留空 --</option>}
                              {parsedData.headers.map((header) => (
                                <option key={header} value={header}>
                                  {header}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* First 3 rows live mapped preview */}
                    <div className="space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-natural-muted">
                        前 3 行映射预览
                      </p>
                      <div className="overflow-x-auto rounded-2xl border border-natural-border/60">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-natural-light/60 text-natural-dark font-semibold">
                            <tr>
                              <th className="px-3 py-2 whitespace-nowrap">单词</th>
                              <th className="px-3 py-2 whitespace-nowrap">音标</th>
                              <th className="px-3 py-2 whitespace-nowrap">中文释义</th>
                              <th className="px-3 py-2 whitespace-nowrap">英文例句</th>
                              <th className="px-3 py-2 whitespace-nowrap">例句翻译</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-natural-light">
                            {previewRows.map((row, idx) => (
                              <tr key={idx} className="bg-white">
                                <td className="px-3 py-2 font-bold text-natural-dark font-serif whitespace-nowrap">
                                  {(mapping.word && row[mapping.word]) || (
                                    <span className="text-natural-coral">空</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 font-mono text-natural-muted whitespace-nowrap">
                                  {(mapping.phonetic && row[mapping.phonetic]) || '-'}
                                </td>
                                <td className="px-3 py-2 text-natural-text max-w-[160px] truncate">
                                  {(mapping.meaning && row[mapping.meaning]) || '-'}
                                </td>
                                <td className="px-3 py-2 text-natural-text max-w-[200px] truncate">
                                  {(mapping.example && row[mapping.example]) || '-'}
                                </td>
                                <td className="px-3 py-2 text-natural-muted max-w-[180px] truncate">
                                  {(mapping.example_cn && row[mapping.example_cn]) || '-'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Deduplication Preview & Action */}
                    {dedupPreview && (
                      <div className="rounded-2xl border border-natural-border/60 bg-natural-light/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-xs space-y-1">
                          <p className="font-bold text-natural-dark">
                            Stage 1 自动去重检测结果：
                          </p>
                          <p className="text-natural-muted">
                            检测到{' '}
                            <span className="font-bold text-natural-coral font-mono tabular-nums">
                              {dedupPreview.duplicateWithStage1Count}
                            </span>{' '}
                            个已学重复词将自动跳过，预计导入新词{' '}
                            <span className="font-bold text-emerald-700 font-mono tabular-nums">
                              {dedupPreview.newWords.length}
                            </span>{' '}
                            个
                            {dedupPreview.duplicateWithinSourceOrTargetCount > 0 &&
                              `（另跳过重复项 ${dedupPreview.duplicateWithinSourceOrTargetCount} 个）`}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={dedupPreview.newWords.length === 0 || isSubmitting}
                          onClick={handleConfirm}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-natural-primary px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-natural-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                        >
                          {isSubmitting ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              正在导入...
                            </>
                          ) : (
                            <>确认导入 ({dedupPreview.newWords.length} 词)</>
                          )}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
