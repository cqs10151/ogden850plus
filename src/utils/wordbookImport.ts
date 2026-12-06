import { CustomStage, Word } from '../types';

export interface ParsedTableData {
  fileName: string;
  format: 'csv' | 'json';
  headers: string[];
  rows: Record<string, string>[];
}

export interface FieldMapping {
  word: string;
  phonetic: string;
  meaning: string;
  example: string;
  example_cn: string;
}

export interface DeduplicatedImportResult {
  newWords: Word[];
  duplicateWithStage1Count: number;
  duplicateWithinSourceOrTargetCount: number;
  emptyWordRowsSkipped: number;
  totalParsedRows: number;
}

// Parse standard RFC-4180 style CSV handling quotes, escaped quotes, and commas inside quotes
export function parseCSVMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, ''); // Strip UTF-8 BOM
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  // Push trailing cell/row
  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function parseWordbookFile(
  fileName: string,
  content: string,
  hasHeaderRow: boolean = true
): ParsedTableData {
  const lowerName = fileName.toLowerCase();
  const isJson = lowerName.endsWith('.json') || content.trim().startsWith('[') || content.trim().startsWith('{');

  if (isJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('JSON 文件格式无效，请检查语法后重试。');
    }

    let items: unknown[] | null = null;
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      for (const key of ['words', 'data', 'items', 'list', 'vocabulary']) {
        if (Array.isArray(obj[key])) {
          items = obj[key] as unknown[];
          break;
        }
      }
      if (!items) {
        for (const val of Object.values(obj)) {
          if (Array.isArray(val)) {
            items = val;
            break;
          }
        }
      }
    }

    if (!items || items.length === 0) {
      throw new Error('JSON 文件中未找到有效的词条数组。');
    }

    // Handle array of strings: ["apple", "banana"]
    if (typeof items[0] === 'string') {
      const rows = (items as unknown[])
        .filter((x) => typeof x === 'string' && x.trim() !== '')
        .map((w) => ({ word: String(w).trim() }));
      return {
        fileName,
        format: 'json',
        headers: ['word'],
        rows,
      };
    }

    // Handle array of arrays: [["word", "meaning"], ["apple", "苹果"]]
    if (Array.isArray(items[0])) {
      const matrix = (items as unknown[][]).map((r) => r.map((c) => String(c ?? '').trim()));
      return matrixToTableData(fileName, 'json', matrix, hasHeaderRow);
    }

    // Handle array of objects
    const headerSet = new Set<string>();
    const rows: Record<string, string>[] = [];
    for (const item of items) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record: Record<string, string> = {};
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          headerSet.add(k);
          record[k] = v === null || v === undefined ? '' : String(v).trim();
        }
        rows.push(record);
      }
    }

    const headers = Array.from(headerSet);
    if (headers.length === 0 || rows.length === 0) {
      throw new Error('JSON 文件中未解析出有效字段。');
    }

    return {
      fileName,
      format: 'json',
      headers,
      rows,
    };
  }

  // CSV path
  const matrix = parseCSVMatrix(content);
  if (matrix.length === 0) {
    throw new Error('CSV 文件内容为空。');
  }

  return matrixToTableData(fileName, 'csv', matrix, hasHeaderRow);
}

function matrixToTableData(
  fileName: string,
  format: 'csv' | 'json',
  matrix: string[][],
  hasHeaderRow: boolean
): ParsedTableData {
  const maxCols = Math.max(...matrix.map((r) => r.length));
  if (maxCols === 0) {
    throw new Error('未检测到有效的数据列。');
  }

  let headers: string[];
  let dataRows: string[][];

  if (hasHeaderRow && matrix.length > 1) {
    headers = Array.from({ length: maxCols }, (_, idx) => {
      const raw = matrix[0][idx]?.trim();
      return raw || `第 ${idx + 1} 列`;
    });
    dataRows = matrix.slice(1);
  } else {
    headers = Array.from({ length: maxCols }, (_, idx) => `第 ${idx + 1} 列`);
    dataRows = matrix;
  }

  // Ensure unique header names
  const seen = new Map<string, number>();
  headers = headers.map((h) => {
    const count = seen.get(h) ?? 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  const rows: Record<string, string>[] = dataRows.map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = (cells[idx] ?? '').trim();
    });
    return obj;
  });

  return {
    fileName,
    format,
    headers,
    rows,
  };
}

export function guessFieldMapping(headers: string[]): FieldMapping {
  const matchHeader = (candidates: string[]): string => {
    for (const candidate of candidates) {
      const exact = headers.find((h) => h.toLowerCase().trim() === candidate);
      if (exact) return exact;
    }
    for (const candidate of candidates) {
      const partial = headers.find((h) => h.toLowerCase().includes(candidate));
      if (partial) return partial;
    }
    return '';
  };

  const wordCol =
    matchHeader(['word', 'headword', 'vocab', 'vocabulary', 'term', '单词', '英文', '词汇']) ||
    headers[0] ||
    '';

  const phoneticCol = matchHeader(['phonetic', 'ipa', 'pronunciation', 'soundmark', '音标']);
  const meaningCol = matchHeader([
    'meaning',
    'def_zh',
    'zh',
    'cn',
    'definition',
    'translation',
    'trans',
    '中文释义',
    '释义',
    '中文',
    '翻译',
  ]);
  const exampleCol = matchHeader([
    'example',
    'en_example',
    'sentence',
    'example_en',
    '英文例句',
    '例句',
  ]);
  const exampleCnCol = matchHeader([
    'example_cn',
    'zh_example',
    'example_zh',
    'sentence_cn',
    'sentence_zh',
    '例句中文翻译',
    '例句翻译',
    '中文例句',
  ]);

  return {
    word: wordCol,
    phonetic: phoneticCol === wordCol ? '' : phoneticCol,
    meaning: meaningCol === wordCol ? '' : meaningCol,
    example: exampleCol === wordCol ? '' : exampleCol,
    example_cn: exampleCnCol === wordCol ? '' : exampleCnCol,
  };
}

export function buildDeduplicatedWords(
  rows: Record<string, string>[],
  mapping: FieldMapping,
  stage1Words: Word[],
  existingTargetStageWords: Word[],
  startingId: number
): DeduplicatedImportResult {
  const stage1Set = new Set(stage1Words.map((w) => w.word.trim().toLowerCase()));
  const seenSet = new Set(existingTargetStageWords.map((w) => w.word.trim().toLowerCase()));

  let duplicateWithStage1Count = 0;
  let duplicateWithinSourceOrTargetCount = 0;
  let emptyWordRowsSkipped = 0;
  const newWords: Word[] = [];
  let nextId = startingId;

  for (const row of rows) {
    const rawWord = mapping.word ? (row[mapping.word] ?? '').trim() : '';
    if (!rawWord) {
      emptyWordRowsSkipped += 1;
      continue;
    }

    const normalized = rawWord.toLowerCase();
    if (stage1Set.has(normalized)) {
      duplicateWithStage1Count += 1;
      continue;
    }
    if (seenSet.has(normalized)) {
      duplicateWithinSourceOrTargetCount += 1;
      continue;
    }

    seenSet.add(normalized);

    const phonetic = mapping.phonetic ? (row[mapping.phonetic] ?? '').trim() : '';
    const meaning = mapping.meaning ? (row[mapping.meaning] ?? '').trim() : '';
    const example = mapping.example ? (row[mapping.example] ?? '').trim() : '';
    const exampleCn = mapping.example_cn ? (row[mapping.example_cn] ?? '').trim() : '';

    newWords.push({
      id: nextId++,
      word: rawWord,
      phonetic: phonetic || undefined,
      def_zh: meaning,
      en_example: example,
      zh_example: exampleCn,
    });
  }

  return {
    newWords,
    duplicateWithStage1Count,
    duplicateWithinSourceOrTargetCount,
    emptyWordRowsSkipped,
    totalParsedRows: rows.length,
  };
}

export function sanitizeCustomStages(raw: unknown): CustomStage[] {
  if (!Array.isArray(raw)) return [];
  const result: CustomStage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const st = item as any;
    if (typeof st.id !== 'string' || typeof st.title !== 'string') continue;

    const cleanWords: Word[] = Array.isArray(st.words)
      ? st.words
          .filter((w: any) => w && typeof w.word === 'string' && w.word.trim() !== '')
          .map((w: any, idx: number) => ({
            id: typeof w.id === 'number' && w.id > 0 ? w.id : 10000 + idx,
            word: String(w.word).trim(),
            phonetic: typeof w.phonetic === 'string' && w.phonetic.trim() ? w.phonetic.trim() : undefined,
            def_zh: typeof w.def_zh === 'string' ? w.def_zh : '',
            en_example: typeof w.en_example === 'string' ? w.en_example : '',
            zh_example: typeof w.zh_example === 'string' ? w.zh_example : '',
          }))
      : [];

    result.push({
      id: st.id,
      stageNumber: typeof st.stageNumber === 'number' ? st.stageNumber : result.length + 2,
      title: st.title,
      subtitle: typeof st.subtitle === 'string' ? st.subtitle : undefined,
      words: cleanWords,
      progressIndex: Math.max(0, Math.min(Number(st.progressIndex ?? 0) || 0, cleanWords.length)),
      createdAt: typeof st.createdAt === 'string' ? st.createdAt : new Date().toISOString(),
      scope: st.scope === 'private' ? 'private' : 'global',
      owner: typeof st.owner === 'string' && st.owner.trim() ? st.owner.trim() : undefined,
    });
  }
  return result;
}
