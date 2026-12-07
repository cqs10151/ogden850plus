import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { createRequire } from "module";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { WORDS } from "./src/data/words";

const require = createRequire(typeof __filename === "string" ? __filename : import.meta.url);

const app = express();
const PORT = 3000;
const DB_FILE = path.join(process.cwd(), "users_db.json");
const SHARED_DB_FILE = path.join(process.cwd(), "shared_resources.json");
const DICT_CACHE_FILE = path.resolve(process.cwd(), "dict_cache.json");
const MAX_DICT_CACHE_ENTRIES = 10000;
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const AUDIO_CACHE_DIR = path.resolve(process.cwd(), "audio_cache");
const MAX_AUDIO_CACHE_FILES = 3000;
const TTS_TIMEOUT_MS = 10000;
const MAX_TTS_TEXT_LENGTH = 1500;
const DEFAULT_TTS_VOICE = "en-US-AriaNeural";
const ALLOWED_TTS_VOICES = new Set([
  "en-US-AriaNeural",
  "en-US-GuyNeural",
  "en-GB-SoniaNeural",
  "en-GB-RyanNeural",
]);

app.use(express.json({ limit: "15mb" }));

// Server-side Gemini client using GEMINI_API_KEY
function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getDeepSeekApiKey(): string | null {
  const apiKey = (process.env.DEEPSEEK_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_DEEPSEEK_API_KEY") {
    return null;
  }
  return apiKey;
}

function getGroqApiKey(): string | null {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_GROQ_API_KEY") {
    return null;
  }
  return apiKey;
}

function getGroqModel(): string {
  return (process.env.GROQ_MODEL || "").trim() || DEFAULT_GROQ_MODEL;
}

// ============================================================================
// Local ECDICT SQLite Dictionary (node:sqlite DatabaseSync, read-only, optional)
// ============================================================================
interface EcdictHit {
  baseForm: string;
  phonetic: string;
  meaning: string;
  pos?: string;
}

let ecdictDb: any = null;
let ecdictExactStmt: any = null;
let ecdictNoCaseStmt: any = null;
let ecdictReady = false;
let ecdictWordCount = 0;

function initEcdictDatabase() {
  try {
    const rawEnvPath = (process.env.ECDICT_PATH || "").trim();
    const dbPath = rawEnvPath
      ? path.resolve(rawEnvPath)
      : path.resolve(process.cwd(), "data", "stardict.db");

    if (!fs.existsSync(dbPath)) {
      console.log(`ECDICT SQLite not mounted (optional file not found at ${dbPath}).`);
      return;
    }

    const sqliteMod = require("node:sqlite");
    const DatabaseSync = sqliteMod?.DatabaseSync;
    if (!DatabaseSync) {
      console.warn("node:sqlite DatabaseSync unavailable in current Node runtime; skipping ECDICT.");
      return;
    }

    const db = new DatabaseSync(dbPath, { readOnly: true });
    const exactStmt = db.prepare(
      "SELECT word, phonetic, definition, translation, pos, collins, oxford, tag, exchange FROM stardict WHERE word = ? LIMIT 1"
    );
    const noCaseStmt = db.prepare(
      "SELECT word, phonetic, definition, translation, pos, collins, oxford, tag, exchange FROM stardict WHERE word = ? COLLATE NOCASE LIMIT 1"
    );

    let approxCount = 0;
    try {
      const countRow = db.prepare("SELECT MAX(rowid) AS cnt FROM stardict").get();
      if (countRow && typeof countRow.cnt === "number") {
        approxCount = countRow.cnt;
      }
    } catch {
      // Ignore count probe failure on custom schemas
    }

    ecdictDb = db;
    ecdictExactStmt = exactStmt;
    ecdictNoCaseStmt = noCaseStmt;
    ecdictReady = true;
    ecdictWordCount = approxCount;
    console.log(`ECDICT SQLite mounted read-only (${approxCount} entries) from ${dbPath}`);
  } catch (err: any) {
    ecdictDb = null;
    ecdictExactStmt = null;
    ecdictNoCaseStmt = null;
    ecdictReady = false;
    ecdictWordCount = 0;
    console.warn("ECDICT SQLite unavailable, skipping gracefully:", err?.message || err);
  }
}

initEcdictDatabase();

function formatEcdictPhonetic(rawPhonetic: unknown): string {
  const clean = String(rawPhonetic || "").trim();
  if (!clean) return "";
  if ((clean.startsWith("/") && clean.endsWith("/")) || (clean.startsWith("[") && clean.endsWith("]"))) {
    return clean;
  }
  return `/${clean}/`;
}

function formatEcdictMeaning(rawTranslation: unknown, rawPos: unknown, rawDefinition: unknown): string {
  const transText = String(rawTranslation || "")
    .replace(/\\r\\n|\\n|\\r/g, "\n")
    .trim();
  if (transText) {
    const lines = transText
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      return lines.slice(0, 4).join("；");
    }
  }

  const defText = String(rawDefinition || "")
    .replace(/\\r\\n|\\n|\\r/g, "\n")
    .trim();
  if (defText) {
    const posPrefix = String(rawPos || "").trim();
    const firstDef = defText.split(/\r?\n+/)[0]?.trim() || "";
    if (firstDef) {
      return posPrefix ? `${posPrefix} ${firstDef}` : firstDef;
    }
  }
  return "";
}

function generateInflectionCandidates(rawWord: string): string[] {
  const lower = rawWord.trim().toLowerCase().replace(/^'+|'+$/g, "");
  if (!lower) return [];
  const candidates: string[] = [lower];

  if (lower.endsWith("'s") || lower.endsWith("’s")) {
    candidates.push(lower.slice(0, -2));
  }
  if (lower.endsWith("ies") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("ied") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("ier") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("iest") && lower.length > 5) candidates.push(lower.slice(0, -4) + "y");
  if (lower.endsWith("ily") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("es") && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith("s") && lower.length > 2) candidates.push(lower.slice(0, -1));
  if (lower.endsWith("ed") && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
    if (lower.length > 4 && lower[lower.length - 3] === lower[lower.length - 4]) {
      candidates.push(lower.slice(0, -3));
    }
  }
  if (lower.endsWith("ing") && lower.length > 4) {
    candidates.push(lower.slice(0, -3));
    candidates.push(lower.slice(0, -3) + "e");
    if (lower.length > 5 && lower[lower.length - 4] === lower[lower.length - 5]) {
      candidates.push(lower.slice(0, -4));
    }
  }
  if (lower.endsWith("est") && lower.length > 4) {
    candidates.push(lower.slice(0, -3));
    candidates.push(lower.slice(0, -2));
    if (lower.length > 5 && lower[lower.length - 4] === lower[lower.length - 5]) {
      candidates.push(lower.slice(0, -4));
    }
  }
  if (lower.endsWith("er") && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
    if (lower.length > 4 && lower[lower.length - 3] === lower[lower.length - 4]) {
      candidates.push(lower.slice(0, -3));
    }
  }
  if (lower.endsWith("ly") && lower.length > 4) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -2) + "e");
  }

  return Array.from(new Set(candidates.filter(Boolean)));
}

function queryEcdictRow(word: string): any | null {
  if (!ecdictReady || !ecdictExactStmt || !ecdictNoCaseStmt) return null;
  try {
    return ecdictExactStmt.get(word) || ecdictNoCaseStmt.get(word) || null;
  } catch {
    return null;
  }
}

function extractExchangeLemma(exchange: unknown): string {
  const str = String(exchange || "");
  if (!str) return "";
  const match = str.match(/(?:^|\/)0:([^/]+)/);
  return match?.[1]?.trim() || "";
}

function lookupEcdictWord(rawWord: string): EcdictHit | null {
  if (!ecdictReady) return null;
  const clean = rawWord.trim();
  if (!clean) return null;

  // 1. Direct lookup on exact word / NOCASE
  const directRow = queryEcdictRow(clean);
  if (directRow) {
    const lemmaFromExchange = extractExchangeLemma(directRow.exchange);
    const lemmaRow =
      lemmaFromExchange && lemmaFromExchange.toLowerCase() !== String(directRow.word || "").toLowerCase()
        ? queryEcdictRow(lemmaFromExchange)
        : null;

    const directMeaning = formatEcdictMeaning(
      directRow.translation,
      directRow.pos,
      directRow.definition
    );
    const lemmaMeaning = lemmaRow
      ? formatEcdictMeaning(lemmaRow.translation, lemmaRow.pos, lemmaRow.definition)
      : "";

    if (directMeaning || lemmaMeaning) {
      return {
        baseForm: String((lemmaRow && lemmaMeaning ? lemmaRow.word : directRow.word) || clean),
        phonetic:
          formatEcdictPhonetic(directRow.phonetic) ||
          formatEcdictPhonetic(lemmaRow?.phonetic) ||
          "",
        meaning: directMeaning || lemmaMeaning,
        pos: String(directRow.pos || lemmaRow?.pos || "").trim() || undefined,
      };
    }
  }

  // 2. Inflection stripping fallback (-s/-es/-ed/-ing/-er/-est/-ly)
  const candidates = generateInflectionCandidates(clean);
  for (const cand of candidates) {
    if (cand === clean.toLowerCase()) continue;
    const row = queryEcdictRow(cand);
    if (!row) continue;
    const meaning = formatEcdictMeaning(row.translation, row.pos, row.definition);
    if (meaning) {
      return {
        baseForm: String(row.word || cand),
        phonetic: formatEcdictPhonetic(row.phonetic),
        meaning,
        pos: String(row.pos || "").trim() || undefined,
      };
    }
  }

  return null;
}

// ============================================================================
// Persistent Dictionary & Context Lookup Cache (./dict_cache.json, max 10000)
// ============================================================================
interface DictCacheEntry {
  word: string;
  baseForm: string;
  phonetic: string;
  meaning: string;
  sentenceCn?: string;
  source?: string;
  modelUsed?: string;
  updatedAt: number;
}

const dictCacheMap = new Map<string, DictCacheEntry>();
let dictCacheFlushTimer: ReturnType<typeof setTimeout> | null = null;

function loadDictCacheFromDisk() {
  try {
    if (!fs.existsSync(DICT_CACHE_FILE)) return;
    const raw = fs.readFileSync(DICT_CACHE_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed).slice(-MAX_DICT_CACHE_ENTRIES);
      for (const [k, v] of entries) {
        if (v && typeof v === "object" && typeof (v as any).meaning === "string") {
          dictCacheMap.set(k, v as DictCacheEntry);
        }
      }
    }
  } catch (err: any) {
    console.warn("Failed to load dict_cache.json, starting fresh:", err?.message || err);
  }
}

loadDictCacheFromDisk();

function scheduleFlushDictCache() {
  if (dictCacheFlushTimer) return;
  dictCacheFlushTimer = setTimeout(async () => {
    dictCacheFlushTimer = null;
    try {
      const obj: Record<string, DictCacheEntry> = {};
      for (const [k, v] of dictCacheMap.entries()) {
        obj[k] = v;
      }
      const tmpPath = `${DICT_CACHE_FILE}.tmp-${process.pid}-${Date.now()}`;
      await fs.promises.writeFile(tmpPath, JSON.stringify(obj));
      await fs.promises.rename(tmpPath, DICT_CACHE_FILE);
    } catch (err) {
      console.warn("Failed to flush dict_cache.json:", err);
    }
  }, 600);
}

function makeDictContextKey(word: string, sentence: string): string {
  const normWord = word.trim().toLowerCase();
  const normSentence = sentence.replace(/\s+/g, " ").trim();
  const sentenceHash = crypto
    .createHash("sha256")
    .update(normSentence || normWord, "utf8")
    .digest("hex")
    .slice(0, 24);
  return `ctx::${normWord}::${sentenceHash}`;
}

function makeDictBaseKey(word: string): string {
  return `base::${word.trim().toLowerCase()}`;
}

function getDictCacheEntry(key: string): DictCacheEntry | null {
  const hit = dictCacheMap.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  dictCacheMap.delete(key);
  dictCacheMap.set(key, hit);
  return hit;
}

function setDictCacheEntry(key: string, entry: DictCacheEntry) {
  if (dictCacheMap.has(key)) {
    dictCacheMap.delete(key);
  }
  dictCacheMap.set(key, entry);
  while (dictCacheMap.size > MAX_DICT_CACHE_ENTRIES) {
    const oldestKey = dictCacheMap.keys().next().value as string | undefined;
    if (!oldestKey) break;
    dictCacheMap.delete(oldestKey);
  }
  scheduleFlushDictCache();
}

function getEngineStatus() {
  return {
    groqConfigured: Boolean(getGroqApiKey()),
    deepseekConfigured: Boolean(getDeepSeekApiKey()),
    geminiConfigured: Boolean(getGeminiClient()),
    ecdictReady,
    ecdictWordCount,
  };
}

function isDeepSeekModel(modelName: string): boolean {
  return /^deepseek/i.test(modelName.trim());
}

function isNonGeminiModel(modelName: string): boolean {
  const trimmed = modelName.trim();
  return (
    isDeepSeekModel(trimmed) ||
    trimmed.includes("/") ||
    /^(openai|qwen|llama|mixtral|gemma|gpt-oss)/i.test(trimmed)
  );
}

function stripThinkTags(rawText: string): string {
  return String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

function extractJsonObject<T = any>(rawText: string): T {
  const trimmed = stripThinkTags(rawText);
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFence) as T;
  } catch {
    const firstBrace = withoutFence.indexOf("{");
    const lastBrace = withoutFence.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = withoutFence.slice(firstBrace, lastBrace + 1);
      return JSON.parse(sliced) as T;
    }
    throw new Error("AI 返回的 JSON 格式无法解析，请重试。");
  }
}

function formatGeminiError(err: any, fallbackMsg: string): { status: number; message: string } {
  const rawStatus = typeof err?.status === "number" ? err.status : 500;
  const rawMsg = String(err?.message || "").trim();
  const causeMsg = String(err?.cause?.message || err?.cause?.code || "").trim();

  if (err?.name === "AbortError" || /timeout|aborted|超时/i.test(rawMsg)) {
    return {
      status: 504,
      message: rawMsg || "AI 模型响应超时",
    };
  }

  // Extract readable nested JSON error even if prefixed by SDK text
  const jsonStart = rawMsg.indexOf("{");
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMsg.slice(jsonStart));
      const nestedMsg = parsed?.error?.message;
      const nestedStatusText = parsed?.error?.status;
      const nestedCode = typeof parsed?.error?.code === "number" ? parsed.error.code : rawStatus;
      if (nestedMsg) {
        const statusPart = nestedStatusText ? `${nestedCode} ${nestedStatusText}` : `${nestedCode}`;
        return {
          status: nestedCode >= 400 && nestedCode < 600 ? nestedCode : 500,
          message: `AI 服务错误 (${statusPart}): ${nestedMsg}`,
        };
      }
    } catch {
      // fall through
    }
  }

  if (causeMsg && !rawMsg.includes(causeMsg)) {
    return {
      status: rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502,
      message: `${rawMsg || fallbackMsg}（底层网络原因: ${causeMsg}）`,
    };
  }

  return {
    status: rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500,
    message: rawMsg || fallbackMsg,
  };
}

function formatShortEngineError(err: any, fallbackLabel = "请求异常"): string {
  const formatted = formatGeminiError(err, fallbackLabel);
  const status = formatted.status;
  const msg = formatted.message;

  if (status === 504 || err?.name === "AbortError" || /超时|timeout|aborted/i.test(msg)) {
    const secMatch = msg.match(/>?\s*(\d+(?:\.\d+)?)\s*秒/);
    return secMatch ? `超时 (>${secMatch[1]}s)` : "请求超时";
  }
  if (status === 404 || /does not exist|not found|404/i.test(msg)) {
    return "404 模型无权限/不存在";
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized|permission/i.test(msg)) {
    return `${status === 403 ? 403 : 401} Key 无效或无权限`;
  }
  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(msg)) {
    return "429 速率/额度受限";
  }
  if (status === 503 || /overloaded|unavailable|503/i.test(msg)) {
    return "503 服务繁忙";
  }
  if (status === 400) {
    const brief = msg.replace(/^.*?\):\s*/, "").slice(0, 28);
    return brief ? `400 ${brief}` : "400 参数错误";
  }
  if (/返回空响应|空内容/i.test(msg)) {
    return "返回空内容";
  }
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) {
    return "网络连接失败";
  }
  const clean = msg.replace(/^AI 服务错误 \([^)]+\):\s*/i, "").slice(0, 32);
  return status >= 400 ? `${status} ${clean}` : clean || fallbackLabel;
}

// Match clicked word (including simple inflections) against Stage 1 + customStages + readingWords
function lookupLocalVocabulary(
  rawWord: string,
  user: any
): { baseForm: string; phonetic: string; meaning: string } | null {
  const map = new Map<string, { word: string; phonetic?: string; def_zh: string }>();
  for (const w of WORDS) {
    if (w.def_zh) map.set(w.word.toLowerCase(), w);
  }
  if (Array.isArray(user?.customStages)) {
    for (const cs of user.customStages) {
      if (Array.isArray(cs?.words)) {
        for (const w of cs.words) {
          if (w?.word && w?.def_zh) {
            map.set(String(w.word).toLowerCase(), w);
          }
        }
      }
    }
  }
  if (Array.isArray(user?.readingWords)) {
    for (const w of user.readingWords) {
      if (w?.word && w?.def_zh) {
        map.set(String(w.word).toLowerCase(), w);
      }
    }
  }

  const lower = rawWord.trim().toLowerCase();
  const candidates: string[] = [lower];
  if (lower.endsWith("ies") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("ied") && lower.length > 4) candidates.push(lower.slice(0, -3) + "y");
  if (lower.endsWith("es") && lower.length > 3) candidates.push(lower.slice(0, -2));
  if (lower.endsWith("s") && lower.length > 2) candidates.push(lower.slice(0, -1));
  if (lower.endsWith("ed") && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
    if (lower.length > 4 && lower[lower.length - 3] === lower[lower.length - 4]) {
      candidates.push(lower.slice(0, -3));
    }
  }
  if (lower.endsWith("ing") && lower.length > 4) {
    candidates.push(lower.slice(0, -3));
    candidates.push(lower.slice(0, -3) + "e");
    if (lower.length > 5 && lower[lower.length - 4] === lower[lower.length - 5]) {
      candidates.push(lower.slice(0, -4));
    }
  }
  if (lower.endsWith("ly") && lower.length > 4) candidates.push(lower.slice(0, -2));
  if (lower.endsWith("er") && lower.length > 3) {
    candidates.push(lower.slice(0, -2));
    candidates.push(lower.slice(0, -1));
  }

  for (const cand of candidates) {
    const hit = map.get(cand);
    if (hit && hit.def_zh.trim()) {
      return {
        baseForm: hit.word,
        phonetic: hit.phonetic || "",
        meaning: hit.def_zh.trim(),
      };
    }
  }
  return null;
}

const POS_ABBR: Record<string, string> = {
  noun: "n.",
  verb: "v.",
  adjective: "adj.",
  adverb: "adv.",
  pronoun: "pron.",
  preposition: "prep.",
  conjunction: "conj.",
  interjection: "interj.",
};

async function translateViaMyMemory(text: string): Promise<string> {
  if (!text.trim()) return "";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|zh-CN`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return "";
    const json: any = await resp.json();
    const translated = json?.responseData?.translatedText;
    if (
      typeof translated === "string" &&
      translated.trim() &&
      !/MYMEMORY WARNING|INVALID|QUERY LENGTH|PLEASE SELECT/i.test(translated)
    ) {
      return translated.trim();
    }
  } catch {
    // ignore timeout / network error
  }
  return "";
}

async function fetchDictionaryMeta(word: string): Promise<{ phonetic: string; pos: string; audioUrl: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!resp.ok) return { phonetic: "", pos: "", audioUrl: "" };
    const data: any = await resp.json();
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry) return { phonetic: "", pos: "", audioUrl: "" };
    const phonetic =
      entry.phonetic || entry.phonetics?.find((p: any) => p?.text)?.text || "";
    const audioObj =
      entry.phonetics?.find((p: any) => p?.audio && String(p.audio).includes("-us.mp3")) ||
      entry.phonetics?.find((p: any) => p?.audio);
    const rawPos = entry.meanings?.[0]?.partOfSpeech || "";
    return {
      phonetic: String(phonetic || ""),
      pos: POS_ABBR[String(rawPos).toLowerCase()] || "",
      audioUrl: audioObj?.audio ? String(audioObj.audio) : "",
    };
  } catch {
    return { phonetic: "", pos: "", audioUrl: "" };
  }
}

interface SharedResourcesDB {
  globalStages: any[];
  globalArticles: any[];
  globalAiStories: any[];
}

// Helper to read database
function readDB(): Record<string, any> {
  try {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify({}));
    }
    const data = fs.readFileSync(DB_FILE, "utf-8");
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.error("Error reading database file, using empty db", err);
    return {};
  }
}

// Helper to write database
function writeDB(data: any) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error("Error writing database file", err);
  }
}

function readSharedDB(): SharedResourcesDB {
  try {
    if (!fs.existsSync(SHARED_DB_FILE)) {
      const initial: SharedResourcesDB = {
        globalStages: [],
        globalArticles: [],
        globalAiStories: [],
      };
      fs.writeFileSync(SHARED_DB_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    const data = fs.readFileSync(SHARED_DB_FILE, "utf-8");
    const parsed = JSON.parse(data);
    return {
      globalStages: Array.isArray(parsed?.globalStages) ? parsed.globalStages : [],
      globalArticles: Array.isArray(parsed?.globalArticles) ? parsed.globalArticles : [],
      globalAiStories: Array.isArray(parsed?.globalAiStories) ? parsed.globalAiStories : [],
    };
  } catch (err) {
    console.error("Error reading shared resources file, using empty shared db", err);
    return { globalStages: [], globalArticles: [], globalAiStories: [] };
  }
}

function writeSharedDB(shared: SharedResourcesDB) {
  try {
    fs.writeFileSync(SHARED_DB_FILE, JSON.stringify(shared, null, 2));
  } catch (err) {
    console.error("Error writing shared resources file", err);
  }
}

function normalizeUserRecord(user: any, username: string) {
  const globalStageProgress: Record<string, number> = {};
  if (user?.globalStageProgress && typeof user.globalStageProgress === "object") {
    for (const [sid, val] of Object.entries(user.globalStageProgress)) {
      const num = Number(val);
      if (!isNaN(num) && num >= 0) {
        globalStageProgress[sid] = Math.floor(num);
      }
    }
  }

  return {
    username,
    progressIndex: typeof user?.progressIndex === "number" ? user.progressIndex : 0,
    notebook: Array.isArray(user?.notebook) ? user.notebook : [],
    fsrsCards: user?.fsrsCards && typeof user.fsrsCards === "object" ? user.fsrsCards : {},
    dailySettings:
      user?.dailySettings && typeof user.dailySettings === "object"
        ? {
            dailyNewWordGoal:
              typeof user.dailySettings.dailyNewWordGoal === "number" &&
              user.dailySettings.dailyNewWordGoal >= 1
                ? user.dailySettings.dailyNewWordGoal
                : 15,
            levelChunkSize: [10, 15, 20, 30, 50].includes(Number(user.dailySettings.levelChunkSize))
              ? Number(user.dailySettings.levelChunkSize)
              : "follow_daily",
            soundEnabled:
              typeof user.dailySettings.soundEnabled === "boolean"
                ? user.dailySettings.soundEnabled
                : true,
            stage4Mode: user.dailySettings.stage4Mode === "cloze" ? "cloze" : "tiles",
            geminiModel:
              typeof user.dailySettings.geminiModel === "string" &&
              user.dailySettings.geminiModel.trim()
                ? user.dailySettings.geminiModel.trim()
                : "gemini-flash-latest",
            ttsVoice:
              typeof user.dailySettings.ttsVoice === "string" &&
              ALLOWED_TTS_VOICES.has(user.dailySettings.ttsVoice)
                ? user.dailySettings.ttsVoice
                : DEFAULT_TTS_VOICE,
          }
        : {
            dailyNewWordGoal: 15,
            levelChunkSize: "follow_daily",
            soundEnabled: true,
            stage4Mode: "tiles",
            geminiModel: "gemini-flash-latest",
            ttsVoice: DEFAULT_TTS_VOICE,
          },
    dailyLogs: user?.dailyLogs && typeof user.dailyLogs === "object" ? user.dailyLogs : {},
    customStages: Array.isArray(user?.customStages) ? user.customStages : [],
    globalStageProgress,
    readingWords: Array.isArray(user?.readingWords) ? user.readingWords : [],
    readingHistory: Array.isArray(user?.readingHistory) ? user.readingHistory : [],
    customArticles: Array.isArray(user?.customArticles) ? user.customArticles : [],
    savedAiStories: Array.isArray(user?.savedAiStories) ? user.savedAiStories : [],
  };
}

function collectUsedWordIds(db: Record<string, any>, shared: SharedResourcesDB): Set<number> {
  const used = new Set<number>();
  for (const w of WORDS) used.add(Number(w.id));
  for (const gs of shared.globalStages) {
    if (Array.isArray(gs?.words)) {
      for (const w of gs.words) {
        if (w?.id) used.add(Number(w.id));
      }
    }
  }
  for (const u of Object.values(db)) {
    if (Array.isArray(u?.customStages)) {
      for (const cs of u.customStages) {
        if (Array.isArray(cs?.words)) {
          for (const w of cs.words) {
            if (w?.id) used.add(Number(w.id));
          }
        }
      }
    }
    if (Array.isArray(u?.readingWords)) {
      for (const w of u.readingWords) {
        if (w?.id) used.add(Number(w.id));
      }
    }
  }
  return used;
}

function computeSuggestedNextWordId(db: Record<string, any>, shared: SharedResourcesDB): number {
  let maxId = 10000;
  for (const id of collectUsedWordIds(db, shared)) {
    if (!isNaN(id) && id > maxId) maxId = id;
  }
  return maxId + 1;
}

// Migrate any historical customStages / customArticles without scope==='private' into shared_resources.json
function migrateLegacySharedResources() {
  const db = readDB();
  const shared = readSharedDB();
  let dbDirty = false;
  let sharedDirty = false;

  for (const [uname, rawUser] of Object.entries(db)) {
    const user = normalizeUserRecord(rawUser, uname);
    const remainingPrivateStages: any[] = [];

    for (const cs of user.customStages) {
      if (!cs || typeof cs.id !== "string" || !Array.isArray(cs.words)) continue;
      if (cs.scope === "private") {
        remainingPrivateStages.push({
          ...cs,
          scope: "private",
          owner: cs.owner || uname,
        });
        continue;
      }

      // Migrate non-private stage to global
      const userProg = Math.max(0, Number(cs.progressIndex) || 0);
      let targetId = cs.id;
      let targetStageNum = Number(cs.stageNumber) || 2;
      const existingGlobal = shared.globalStages.find((gs) => gs?.id === targetId);

      if (existingGlobal) {
        const sameOwner = !existingGlobal.owner || existingGlobal.owner === (cs.owner || uname);
        if (!sameOwner) {
          targetStageNum =
            shared.globalStages.length > 0
              ? Math.max(2, ...shared.globalStages.map((s) => Number(s.stageNumber) || 2)) + 1
              : 3;
          targetId = `stage-${targetStageNum}-${uname}`;
          shared.globalStages.push({
            ...cs,
            id: targetId,
            stageNumber: targetStageNum,
            progressIndex: 0,
            scope: "global",
            owner: cs.owner || uname,
          });
          sharedDirty = true;
        }
      } else {
        shared.globalStages.push({
          ...cs,
          progressIndex: 0,
          scope: "global",
          owner: cs.owner || uname,
        });
        sharedDirty = true;
      }

      user.globalStageProgress[targetId] = Math.max(
        user.globalStageProgress[targetId] || 0,
        userProg
      );
      dbDirty = true;
    }

    if (remainingPrivateStages.length !== user.customStages.length) {
      user.customStages = remainingPrivateStages;
      dbDirty = true;
    }

    const remainingPrivateArticles: any[] = [];
    for (const art of user.customArticles) {
      if (!art || typeof art.id !== "string" || !Array.isArray(art.paragraphs)) continue;
      if (art.scope === "private") {
        remainingPrivateArticles.push({
          ...art,
          scope: "private",
          owner: art.owner || uname,
        });
        continue;
      }

      if (!shared.globalArticles.some((ga) => ga?.id === art.id)) {
        shared.globalArticles.push({
          ...art,
          scope: "global",
          owner: art.owner || uname,
        });
        sharedDirty = true;
      }
      dbDirty = true;
    }

    if (remainingPrivateArticles.length !== user.customArticles.length) {
      user.customArticles = remainingPrivateArticles;
      dbDirty = true;
    }

    const remainingPrivateAiStories: any[] = [];
    for (const story of user.savedAiStories) {
      if (!story || typeof story.id !== "string" || !Array.isArray(story.paragraphs)) continue;
      if (story.scope === "private") {
        remainingPrivateAiStories.push({
          ...story,
          scope: "private",
          owner: story.owner || uname,
        });
        continue;
      }

      if (!shared.globalAiStories.some((gs) => gs?.id === story.id)) {
        shared.globalAiStories.push({
          ...story,
          scope: "global",
          owner: story.owner || uname,
        });
        sharedDirty = true;
      }
      dbDirty = true;
    }

    if (remainingPrivateAiStories.length !== user.savedAiStories.length) {
      user.savedAiStories = remainingPrivateAiStories;
      dbDirty = true;
    }

    db[uname] = user;
  }

  if (sharedDirty) writeSharedDB(shared);
  if (dbDirty) writeDB(db);
}

// Build user payload sent to client: merges globalStages (with this user's own progressIndex) + private stages,
// globalArticles + user's private articles, and globalAiStories + user's private AI stories
function buildClientUserRecord(user: any, shared: SharedResourcesDB, db: Record<string, any>) {
  const normalized = normalizeUserRecord(user, user.username);

  const globalStageIds = new Set<string>();
  const hydratedGlobalStages = shared.globalStages.map((gs) => {
    globalStageIds.add(String(gs.id));
    const wordCount = Array.isArray(gs.words) ? gs.words.length : 0;
    const rawProg = normalized.globalStageProgress[gs.id] ?? 0;
    return {
      ...gs,
      scope: "global" as const,
      owner: gs.owner || normalized.username,
      progressIndex: Math.min(Math.max(0, Number(rawProg) || 0), wordCount),
    };
  });

  const hydratedPrivateStages = normalized.customStages
    .filter((cs) => cs && !globalStageIds.has(String(cs.id)))
    .map((cs) => ({
      ...cs,
      scope: "private" as const,
      owner: cs.owner || normalized.username,
    }));

  const mergedStages = [...hydratedGlobalStages, ...hydratedPrivateStages].sort(
    (a, b) => (Number(a.stageNumber) || 99) - (Number(b.stageNumber) || 99)
  );

  const globalArticleIds = new Set<string>();
  const hydratedGlobalArticles = shared.globalArticles.map((ga) => {
    globalArticleIds.add(String(ga.id));
    return {
      ...ga,
      scope: "global" as const,
      owner: ga.owner || normalized.username,
    };
  });

  const hydratedPrivateArticles = normalized.customArticles
    .filter((ca) => ca && !globalArticleIds.has(String(ca.id)))
    .map((ca) => ({
      ...ca,
      scope: "private" as const,
      owner: ca.owner || normalized.username,
    }));

  const mergedArticles = [...hydratedGlobalArticles, ...hydratedPrivateArticles]
    .sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return tb - ta;
    })
    .slice(0, 150);

  const globalAiStoryIds = new Set<string>();
  const hydratedGlobalAiStories = shared.globalAiStories.map((gs) => {
    globalAiStoryIds.add(String(gs.id));
    return {
      ...gs,
      scope: "global" as const,
      owner: gs.owner || normalized.username,
    };
  });

  const hydratedPrivateAiStories = normalized.savedAiStories
    .filter((ps) => ps && !globalAiStoryIds.has(String(ps.id)))
    .map((ps) => ({
      ...ps,
      scope: "private" as const,
      owner: ps.owner || normalized.username,
    }));

  const mergedAiStories = [...hydratedGlobalAiStories, ...hydratedPrivateAiStories]
    .sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return tb - ta;
    })
    .slice(0, 100);

  return {
    ...normalized,
    customStages: mergedStages,
    customArticles: mergedArticles,
    savedAiStories: mergedAiStories,
    suggestedNextWordId: computeSuggestedNextWordId(db, shared),
  };
}

// Select 15~20 words learned or reviewed in the last 3 days; if < 5 recent words, fall back to first 15 words of active stage
function selectRecentTargetWords(
  user: any,
  activeStageId?: string
): {
  targetWords: string[];
  fallbackUsed: boolean;
  fallbackNotice?: string;
} {
  const wordById = new Map<number, string>();
  for (const w of WORDS) {
    wordById.set(w.id, w.word);
  }
  if (Array.isArray(user?.customStages)) {
    for (const cs of user.customStages) {
      if (Array.isArray(cs?.words)) {
        for (const w of cs.words) {
          if (w?.id && w?.word) wordById.set(Number(w.id), String(w.word));
        }
      }
    }
  }
  if (Array.isArray(user?.readingWords)) {
    for (const w of user.readingWords) {
      if (w?.id && w?.word) wordById.set(Number(w.id), String(w.word));
    }
  }

  const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const recentEntries: { word: string; ts: number }[] = [];
  const otherCardEntries: { word: string; ts: number }[] = [];

  if (user?.fsrsCards && typeof user.fsrsCards === "object") {
    for (const [idStr, card] of Object.entries<any>(user.fsrsCards)) {
      const id = Number(idStr);
      const wordText = wordById.get(id);
      if (!wordText || !card) continue;

      const lastReviewMs = card.last_review ? new Date(card.last_review).getTime() : 0;
      const dueMs = card.due ? new Date(card.due).getTime() : 0;

      if (lastReviewMs >= threeDaysAgo) {
        recentEntries.push({ word: wordText, ts: lastReviewMs });
      } else if (!card.last_review && dueMs >= threeDaysAgo && dueMs <= Date.now() + 60000) {
        recentEntries.push({ word: wordText, ts: dueMs });
      } else {
        otherCardEntries.push({ word: wordText, ts: lastReviewMs || dueMs || 0 });
      }
    }
  }

  recentEntries.sort((a, b) => b.ts - a.ts);
  otherCardEntries.sort((a, b) => b.ts - a.ts);

  const uniqueRecent: string[] = [];
  const seenRecent = new Set<string>();
  for (const item of recentEntries) {
    const norm = item.word.trim().toLowerCase();
    if (!norm || seenRecent.has(norm)) continue;
    seenRecent.add(norm);
    uniqueRecent.push(item.word.trim());
  }

  // If fewer than 5 words learned/reviewed in the last 3 days, pick first 15 words of the current stage
  if (uniqueRecent.length < 5) {
    const stageSelected: string[] = [];
    const seenStage = new Set<string>();
    const addStageWord = (w: string) => {
      const norm = w.trim().toLowerCase();
      if (!norm || seenStage.has(norm)) return;
      seenStage.add(norm);
      stageSelected.push(w.trim());
    };

    const customStage =
      activeStageId && activeStageId !== "stage-1" && Array.isArray(user?.customStages)
        ? user.customStages.find((s: any) => s?.id === activeStageId)
        : null;

    const stageWordsList =
      customStage && Array.isArray(customStage.words) && customStage.words.length > 0
        ? customStage.words
        : WORDS;

    for (const w of stageWordsList) {
      if (stageSelected.length >= 15) break;
      if (w?.word) addStageWord(String(w.word));
    }
    if (stageSelected.length < 15) {
      for (const w of WORDS) {
        if (stageSelected.length >= 15) break;
        addStageWord(w.word);
      }
    }

    const stageName = customStage?.title || "Ogden 850 核心词";
    return {
      targetWords: stageSelected.slice(0, 15),
      fallbackUsed: true,
      fallbackNotice: `近 3 天新学/复习词汇不足 5 个，已自动为您选取「${stageName}」前 15 个核心词生成今日小故事。`,
    };
  }

  const selected: string[] = [];
  const seen = new Set<string>();
  const addWord = (w: string) => {
    const norm = w.trim().toLowerCase();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    selected.push(w.trim());
  };

  for (const wordText of uniqueRecent) {
    if (selected.length >= 20) break;
    addWord(wordText);
  }

  // Pad to 15 if between 5 and 14
  if (selected.length < 15) {
    for (const item of otherCardEntries) {
      if (selected.length >= 16) break;
      addWord(item.word);
    }
  }

  if (selected.length < 15 && typeof user?.progressIndex === "number" && user.progressIndex > 0) {
    const learnedSlice = WORDS.slice(0, Math.min(user.progressIndex, WORDS.length)).reverse();
    for (const w of learnedSlice) {
      if (selected.length >= 16) break;
      addWord(w.word);
    }
  }

  if (selected.length < 15 && Array.isArray(user?.notebook)) {
    for (const id of user.notebook) {
      if (selected.length >= 16) break;
      const w = wordById.get(Number(id));
      if (w) addWord(w);
    }
  }

  if (selected.length < 15) {
    const dayOffset = Math.floor(Date.now() / (24 * 60 * 60 * 1000)) % Math.max(1, WORDS.length - 40);
    for (let i = 0; i < WORDS.length && selected.length < 16; i++) {
      const candidate = WORDS[(dayOffset + i * 7) % WORDS.length];
      if (candidate && candidate.word.length >= 3) {
        addWord(candidate.word);
      }
    }
  }

  return {
    targetWords: selected.slice(0, 20),
    fallbackUsed: false,
  };
}

// Ensure database files exist and migrate historical stages/articles to global on startup
readDB();
readSharedDB();
migrateLegacySharedResources();

// API: Login with username (creates user if not exists)
app.post("/api/login", (req, res) => {
  const { username } = req.body;
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();

  if (!db[trimmedUsername]) {
    db[trimmedUsername] = normalizeUserRecord({}, trimmedUsername);
    writeDB(db);
  } else {
    const normalized = normalizeUserRecord(db[trimmedUsername], trimmedUsername);
    db[trimmedUsername] = normalized;
    writeDB(db);
  }

  res.json(buildClientUserRecord(db[trimmedUsername], shared, db));
});

// API: Save user progress (keeps global stages/articles isolated from non-owner edits)
app.post("/api/save", (req, res) => {
  const {
    username,
    progressIndex,
    notebook,
    fsrsCards,
    dailySettings,
    dailyLogs,
    customStages,
    readingWords,
    readingHistory,
    customArticles,
    savedAiStories,
  } = req.body;
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();

  const existing = normalizeUserRecord(db[trimmedUsername], trimmedUsername);
  const globalStageIds = new Set(shared.globalStages.map((gs) => String(gs.id)));
  const globalArticleIds = new Set(shared.globalArticles.map((ga) => String(ga.id)));
  const globalAiStoryIds = new Set(shared.globalAiStories.map((gs) => String(gs.id)));

  const nextGlobalStageProgress = { ...existing.globalStageProgress };
  let nextPrivateStages = existing.customStages;

  if (Array.isArray(customStages)) {
    const incomingPrivate: any[] = [];
    for (const cs of customStages) {
      if (!cs || typeof cs.id !== "string") continue;
      if (globalStageIds.has(cs.id)) {
        // Strictly update only THIS user's progressIndex on global stages
        const globalDef = shared.globalStages.find((gs) => gs.id === cs.id);
        const maxLen = Array.isArray(globalDef?.words) ? globalDef.words.length : Number.MAX_SAFE_INTEGER;
        nextGlobalStageProgress[cs.id] = Math.min(Math.max(0, Number(cs.progressIndex) || 0), maxLen);
      } else if (cs.scope === "private") {
        incomingPrivate.push({
          ...cs,
          scope: "private",
          owner: cs.owner || trimmedUsername,
        });
      }
    }
    nextPrivateStages = incomingPrivate;
  }

  let nextPrivateArticles = existing.customArticles;
  if (Array.isArray(customArticles)) {
    nextPrivateArticles = customArticles
      .filter((a: any) => a && typeof a.id === "string" && !globalArticleIds.has(a.id) && a.scope === "private")
      .map((a: any) => ({
        ...a,
        scope: "private",
        owner: a.owner || trimmedUsername,
      }));
  }

  let nextPrivateAiStories = existing.savedAiStories;
  if (Array.isArray(savedAiStories)) {
    nextPrivateAiStories = savedAiStories
      .filter((s: any) => s && typeof s.id === "string" && !globalAiStoryIds.has(s.id) && s.scope === "private")
      .map((s: any) => ({
        ...s,
        scope: "private",
        owner: s.owner || trimmedUsername,
      }));
  }

  db[trimmedUsername] = {
    username: trimmedUsername,
    progressIndex: typeof progressIndex === "number" ? progressIndex : existing.progressIndex,
    notebook: Array.isArray(notebook) ? notebook : existing.notebook,
    fsrsCards: fsrsCards && typeof fsrsCards === "object" ? fsrsCards : existing.fsrsCards,
    dailySettings:
      dailySettings && typeof dailySettings === "object" ? dailySettings : existing.dailySettings,
    dailyLogs: dailyLogs && typeof dailyLogs === "object" ? dailyLogs : existing.dailyLogs,
    customStages: nextPrivateStages,
    globalStageProgress: nextGlobalStageProgress,
    readingWords: Array.isArray(readingWords) ? readingWords : existing.readingWords,
    readingHistory: Array.isArray(readingHistory) ? readingHistory : existing.readingHistory,
    customArticles: nextPrivateArticles,
    savedAiStories: nextPrivateAiStories,
  };

  writeDB(db);
  res.json({ success: true, user: buildClientUserRecord(db[trimmedUsername], shared, db) });
});

// API: Get user progress
app.get("/api/user/:username", (req, res) => {
  const { username } = req.params;
  const db = readDB();
  const shared = readSharedDB();
  const user = db[username.trim()];
  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }
  res.json(buildClientUserRecord(normalizeUserRecord(user, username.trim()), shared, db));
});

// API: Import or append a custom wordbook stage (global or private)
app.post("/api/stages/import", (req, res) => {
  const { username, targetMode, newStageTitle, importedWords, scope } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!Array.isArray(importedWords) || importedWords.length === 0) {
    return res.status(400).json({ error: "导入词条不能为空" });
  }

  const trimmedUsername = username.trim();
  const desiredScope: "global" | "private" = scope === "private" ? "private" : "global";
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  // Allocate globally unique Word IDs to prevent cross-user FSRS/wordById collisions
  const usedWordIds = collectUsedWordIds(db, shared);
  let nextId = computeSuggestedNextWordId(db, shared);

  const sanitizedIncoming = importedWords
    .filter((w: any) => w && typeof w.word === "string" && w.word.trim())
    .map((w: any) => {
      let wid = Number(w.id);
      if (isNaN(wid) || wid <= 0 || usedWordIds.has(wid)) {
        wid = nextId++;
      }
      usedWordIds.add(wid);
      return {
        id: wid,
        word: String(w.word).trim(),
        phonetic: typeof w.phonetic === "string" ? w.phonetic.trim() : undefined,
        def_zh: typeof w.def_zh === "string" ? w.def_zh.trim() : "",
        en_example: typeof w.en_example === "string" ? w.en_example.trim() : "",
        zh_example: typeof w.zh_example === "string" ? w.zh_example.trim() : "",
      };
    });

  if (sanitizedIncoming.length === 0) {
    return res.status(400).json({ error: "未检测到有效的导入单词" });
  }

  let targetStageId = "stage-2";

  if (targetMode === "stage-2") {
    const existingGlobalStage2Idx = shared.globalStages.findIndex((s) => s.id === "stage-2");
    const existingPrivateStage2Idx = user.customStages.findIndex((s) => s.id === "stage-2");

    if (existingGlobalStage2Idx !== -1) {
      const existingGlobal = shared.globalStages[existingGlobalStage2Idx];
      if (existingGlobal.owner && existingGlobal.owner !== trimmedUsername) {
        return res.status(403).json({
          error: `Stage 2 已被 ${existingGlobal.owner} 创建为全局词书，您无法修改或追加，请新建独立 Stage。`,
        });
      }
      const existingSet = new Set(
        (existingGlobal.words || []).map((w: any) => String(w.word).toLowerCase())
      );
      const uniqueAdd = sanitizedIncoming.filter((w) => !existingSet.has(w.word.toLowerCase()));
      const updatedStage = {
        ...existingGlobal,
        words: [...(existingGlobal.words || []), ...uniqueAdd],
        scope: desiredScope,
        owner: existingGlobal.owner || trimmedUsername,
      };

      if (desiredScope === "global") {
        shared.globalStages[existingGlobalStage2Idx] = { ...updatedStage, progressIndex: 0 };
      } else {
        const ownerProg = user.globalStageProgress["stage-2"] || 0;
        delete user.globalStageProgress["stage-2"];
        shared.globalStages.splice(existingGlobalStage2Idx, 1);
        user.customStages.unshift({ ...updatedStage, progressIndex: ownerProg });
      }
    } else if (existingPrivateStage2Idx !== -1) {
      const existingPriv = user.customStages[existingPrivateStage2Idx];
      const existingSet = new Set(
        (existingPriv.words || []).map((w: any) => String(w.word).toLowerCase())
      );
      const uniqueAdd = sanitizedIncoming.filter((w) => !existingSet.has(w.word.toLowerCase()));
      const updatedStage = {
        ...existingPriv,
        words: [...(existingPriv.words || []), ...uniqueAdd],
        scope: desiredScope,
        owner: trimmedUsername,
      };
      if (desiredScope === "global") {
        const ownerProg = Number(existingPriv.progressIndex) || 0;
        user.customStages.splice(existingPrivateStage2Idx, 1);
        user.globalStageProgress["stage-2"] = ownerProg;
        shared.globalStages.unshift({ ...updatedStage, progressIndex: 0 });
      } else {
        user.customStages[existingPrivateStage2Idx] = updatedStage;
      }
    } else {
      const createdStage = {
        id: "stage-2",
        stageNumber: 2,
        title: typeof newStageTitle === "string" && newStageTitle.trim() ? newStageTitle.trim() : "进阶扩展词库",
        words: sanitizedIncoming,
        progressIndex: 0,
        createdAt: new Date().toISOString(),
        scope: desiredScope,
        owner: trimmedUsername,
      };
      if (desiredScope === "global") {
        user.globalStageProgress["stage-2"] = 0;
        shared.globalStages.unshift(createdStage);
      } else {
        user.customStages.unshift(createdStage);
      }
    }
  } else {
    const allStageNums = [
      ...shared.globalStages.map((s) => Number(s.stageNumber) || 2),
      ...user.customStages.map((s) => Number(s.stageNumber) || 2),
    ];
    const nextNum = allStageNums.length > 0 ? Math.max(2, ...allStageNums) + 1 : 3;
    targetStageId = `stage-${nextNum}-${Date.now()}`;
    const createdStage = {
      id: targetStageId,
      stageNumber: nextNum,
      title:
        typeof newStageTitle === "string" && newStageTitle.trim()
          ? newStageTitle.trim()
          : `扩展词库 Stage ${nextNum}`,
      words: sanitizedIncoming,
      progressIndex: 0,
      createdAt: new Date().toISOString(),
      scope: desiredScope,
      owner: trimmedUsername,
    };
    if (desiredScope === "global") {
      user.globalStageProgress[targetStageId] = 0;
      shared.globalStages.push(createdStage);
    } else {
      user.customStages.push(createdStage);
    }
  }

  db[trimmedUsername] = user;
  writeSharedDB(shared);
  writeDB(db);

  return res.json({
    success: true,
    targetStageId,
    user: buildClientUserRecord(user, shared, db),
  });
});

// API: Toggle visibility scope (global <-> private) for a custom stage (creator only)
app.post("/api/stages/scope", (req, res) => {
  const { username, stageId, scope } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!stageId || (scope !== "global" && scope !== "private")) {
    return res.status(400).json({ error: "Invalid stageId or scope" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalStages.findIndex((s) => s.id === stageId);
  if (globalIdx !== -1) {
    const stage = shared.globalStages[globalIdx];
    if (stage.owner && stage.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有词书创建者可以修改可见范围" });
    }
    if (scope === "private") {
      const ownerProg = user.globalStageProgress[stageId] ?? 0;
      delete user.globalStageProgress[stageId];
      shared.globalStages.splice(globalIdx, 1);
      user.customStages.push({
        ...stage,
        scope: "private",
        owner: stage.owner || trimmedUsername,
        progressIndex: ownerProg,
      });
      db[trimmedUsername] = user;
      writeSharedDB(shared);
      writeDB(db);
    }
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.customStages.findIndex((s) => s.id === stageId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该词书" });
  }
  const privStage = user.customStages[privIdx];
  if (privStage.owner && privStage.owner !== trimmedUsername) {
    return res.status(403).json({ error: "只有词书创建者可以修改可见范围" });
  }

  if (scope === "global") {
    const ownerProg = Number(privStage.progressIndex) || 0;
    user.customStages.splice(privIdx, 1);

    // Prevent ID collision if another user already owns a global stage with same ID (e.g. stage-2)
    let finalId = privStage.id;
    let finalStageNum = Number(privStage.stageNumber) || 2;
    if (shared.globalStages.some((gs) => gs.id === finalId)) {
      finalStageNum =
        shared.globalStages.length > 0
          ? Math.max(2, ...shared.globalStages.map((s) => Number(s.stageNumber) || 2)) + 1
          : 3;
      finalId = `stage-${finalStageNum}-${Date.now()}`;
    }

    user.globalStageProgress[finalId] = ownerProg;
    shared.globalStages.push({
      ...privStage,
      id: finalId,
      stageNumber: finalStageNum,
      progressIndex: 0,
      scope: "global",
      owner: trimmedUsername,
    });
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
  }

  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Delete custom stage (creator only for global stages)
app.post("/api/stages/delete", (req, res) => {
  const { username, stageId } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!stageId) {
    return res.status(400).json({ error: "stageId is required" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalStages.findIndex((s) => s.id === stageId);
  if (globalIdx !== -1) {
    const stage = shared.globalStages[globalIdx];
    if (stage.owner && stage.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有词书创建者可以删除全局共享词书" });
    }
    shared.globalStages.splice(globalIdx, 1);
    delete user.globalStageProgress[stageId];
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.customStages.findIndex((s) => s.id === stageId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该词书" });
  }
  user.customStages.splice(privIdx, 1);
  db[trimmedUsername] = user;
  writeDB(db);
  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Save custom reading article (global or private)
app.post("/api/articles/save", (req, res) => {
  const { username, article } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!article || typeof article.id !== "string" || !Array.isArray(article.paragraphs)) {
    return res.status(400).json({ error: "Invalid article payload" });
  }

  const trimmedUsername = username.trim();
  const desiredScope: "global" | "private" = article.scope === "private" ? "private" : "global";
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const existingGlobalIdx = shared.globalArticles.findIndex((a) => a.id === article.id);
  if (existingGlobalIdx !== -1) {
    const existing = shared.globalArticles[existingGlobalIdx];
    if (existing.owner && existing.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有文章创建者可以修改全局共享文章" });
    }
  }

  const cleanArticle = {
    id: String(article.id),
    title: String(article.title || "自定义阅读短文").trim() || "自定义阅读短文",
    titleCn: typeof article.titleCn === "string" ? article.titleCn : undefined,
    source: "custom" as const,
    paragraphs: article.paragraphs
      .filter((p: any) => p && typeof p.en === "string")
      .map((p: any) => ({ en: String(p.en), zh: String(p.zh || "") })),
    targetWords: Array.isArray(article.targetWords) ? article.targetWords.map(String) : [],
    createdAt: typeof article.createdAt === "string" ? article.createdAt : new Date().toISOString(),
    scope: desiredScope,
    owner: trimmedUsername,
  };

  if (desiredScope === "global") {
    user.customArticles = user.customArticles.filter((a: any) => a.id !== cleanArticle.id);
    shared.globalArticles = [
      cleanArticle,
      ...shared.globalArticles.filter((a: any) => a.id !== cleanArticle.id),
    ].slice(0, 120);
  } else {
    if (existingGlobalIdx !== -1) {
      shared.globalArticles.splice(existingGlobalIdx, 1);
    }
    user.customArticles = [
      cleanArticle,
      ...user.customArticles.filter((a: any) => a.id !== cleanArticle.id),
    ].slice(0, 100);
  }

  db[trimmedUsername] = user;
  writeSharedDB(shared);
  writeDB(db);
  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Toggle visibility scope (global <-> private) for a custom article (creator only)
app.post("/api/articles/scope", (req, res) => {
  const { username, articleId, scope } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!articleId || (scope !== "global" && scope !== "private")) {
    return res.status(400).json({ error: "Invalid articleId or scope" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalArticles.findIndex((a) => a.id === articleId);
  if (globalIdx !== -1) {
    const art = shared.globalArticles[globalIdx];
    if (art.owner && art.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有文章创建者可以修改可见范围" });
    }
    if (scope === "private") {
      shared.globalArticles.splice(globalIdx, 1);
      user.customArticles.unshift({
        ...art,
        scope: "private",
        owner: art.owner || trimmedUsername,
      });
      db[trimmedUsername] = user;
      writeSharedDB(shared);
      writeDB(db);
    }
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.customArticles.findIndex((a) => a.id === articleId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该文章" });
  }
  const privArt = user.customArticles[privIdx];
  if (privArt.owner && privArt.owner !== trimmedUsername) {
    return res.status(403).json({ error: "只有文章创建者可以修改可见范围" });
  }
  if (scope === "global") {
    user.customArticles.splice(privIdx, 1);
    shared.globalArticles.unshift({
      ...privArt,
      scope: "global",
      owner: trimmedUsername,
    });
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
  }

  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Delete custom reading article (creator only for global articles)
app.post("/api/articles/delete", (req, res) => {
  const { username, articleId } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!articleId) {
    return res.status(400).json({ error: "articleId is required" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalArticles.findIndex((a) => a.id === articleId);
  if (globalIdx !== -1) {
    const art = shared.globalArticles[globalIdx];
    if (art.owner && art.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有文章创建者可以删除全局共享文章" });
    }
    shared.globalArticles.splice(globalIdx, 1);
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.customArticles.findIndex((a) => a.id === articleId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该文章" });
  }
  user.customArticles.splice(privIdx, 1);
  db[trimmedUsername] = user;
  writeDB(db);
  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Save AI story (global or private, default global)
app.post("/api/ai-stories/save", (req, res) => {
  const { username, story } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!story || typeof story.id !== "string" || !Array.isArray(story.paragraphs)) {
    return res.status(400).json({ error: "Invalid AI story payload" });
  }

  const trimmedUsername = username.trim();
  const desiredScope: "global" | "private" = story.scope === "private" ? "private" : "global";
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const existingGlobalIdx = shared.globalAiStories.findIndex((s) => s.id === story.id);
  if (existingGlobalIdx !== -1) {
    const existing = shared.globalAiStories[existingGlobalIdx];
    if (existing.owner && existing.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有故事创建者可以修改全局 AI 故事" });
    }
  }

  const cleanStory = {
    id: String(story.id),
    title: String(story.title || "Daily Story").trim() || "Daily Story",
    titleCn: typeof story.titleCn === "string" ? story.titleCn : "",
    source: "ai-story" as const,
    paragraphs: story.paragraphs
      .filter((p: any) => p && typeof p.en === "string")
      .map((p: any) => ({ en: String(p.en), zh: String(p.zh || "") })),
    targetWords: Array.isArray(story.targetWords) ? story.targetWords.map(String) : [],
    createdAt: typeof story.createdAt === "string" ? story.createdAt : new Date().toISOString(),
    scope: desiredScope,
    owner: trimmedUsername,
  };

  if (desiredScope === "global") {
    user.savedAiStories = user.savedAiStories.filter((s: any) => s.id !== cleanStory.id);
    shared.globalAiStories = [
      cleanStory,
      ...shared.globalAiStories.filter((s: any) => s.id !== cleanStory.id),
    ].slice(0, 100);
  } else {
    if (existingGlobalIdx !== -1) {
      shared.globalAiStories.splice(existingGlobalIdx, 1);
    }
    user.savedAiStories = [
      cleanStory,
      ...user.savedAiStories.filter((s: any) => s.id !== cleanStory.id),
    ].slice(0, 80);
  }

  db[trimmedUsername] = user;
  writeSharedDB(shared);
  writeDB(db);
  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Toggle visibility scope (global <-> private) for an AI story (creator only)
app.post("/api/ai-stories/scope", (req, res) => {
  const { username, storyId, scope } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!storyId || (scope !== "global" && scope !== "private")) {
    return res.status(400).json({ error: "Invalid storyId or scope" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalAiStories.findIndex((s) => s.id === storyId);
  if (globalIdx !== -1) {
    const story = shared.globalAiStories[globalIdx];
    if (story.owner && story.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有故事创建者可以修改可见范围" });
    }
    if (scope === "private") {
      shared.globalAiStories.splice(globalIdx, 1);
      user.savedAiStories.unshift({
        ...story,
        scope: "private",
        owner: story.owner || trimmedUsername,
      });
      db[trimmedUsername] = user;
      writeSharedDB(shared);
      writeDB(db);
    }
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.savedAiStories.findIndex((s) => s.id === storyId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该 AI 故事" });
  }
  const privStory = user.savedAiStories[privIdx];
  if (privStory.owner && privStory.owner !== trimmedUsername) {
    return res.status(403).json({ error: "只有故事创建者可以修改可见范围" });
  }
  if (scope === "global") {
    user.savedAiStories.splice(privIdx, 1);
    shared.globalAiStories.unshift({
      ...privStory,
      scope: "global",
      owner: trimmedUsername,
    });
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
  }

  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// API: Delete AI story (creator only for global stories)
app.post("/api/ai-stories/delete", (req, res) => {
  const { username, storyId } = req.body || {};
  if (!username || typeof username !== "string" || !username.trim()) {
    return res.status(400).json({ error: "Username is required" });
  }
  if (!storyId) {
    return res.status(400).json({ error: "storyId is required" });
  }

  const trimmedUsername = username.trim();
  const db = readDB();
  const shared = readSharedDB();
  const user = normalizeUserRecord(db[trimmedUsername], trimmedUsername);

  const globalIdx = shared.globalAiStories.findIndex((s) => s.id === storyId);
  if (globalIdx !== -1) {
    const story = shared.globalAiStories[globalIdx];
    if (story.owner && story.owner !== trimmedUsername) {
      return res.status(403).json({ error: "只有故事创建者可以删除全局共享 AI 故事" });
    }
    shared.globalAiStories.splice(globalIdx, 1);
    db[trimmedUsername] = user;
    writeSharedDB(shared);
    writeDB(db);
    return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
  }

  const privIdx = user.savedAiStories.findIndex((s) => s.id === storyId);
  if (privIdx === -1) {
    return res.status(404).json({ error: "未找到该 AI 故事" });
  }
  user.savedAiStories.splice(privIdx, 1);
  db[trimmedUsername] = user;
  writeDB(db);
  return res.json({ success: true, user: buildClientUserRecord(user, shared, db) });
});

// Helper to build model config with sufficient maxOutputTokens + ThinkingLevel.LOW for Gemini 3/4 thinking models
function buildThinkingAwareConfig(modelName: string, baseConfig: Record<string, any> = {}) {
  const isGemini3Or4 = /^gemini-(3|4)/i.test(modelName);
  return {
    ...baseConfig,
    maxOutputTokens: baseConfig.maxOutputTokens ?? 8192,
    ...(isGemini3Or4
      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
      : {}),
  };
}

async function callGeminiWithTimeout(
  ai: GoogleGenAI,
  model: string,
  contents: string,
  baseConfig: Record<string, any>,
  timeoutMs: number
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const timeoutErr: any = new Error(
        `Gemini 模型 (${model}) 响应超时 (>${Math.round(timeoutMs / 1000)}秒)`
      );
      timeoutErr.status = 504;
      timeoutErr.name = "AbortError";
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    const requestPromise = ai.models.generateContent({
      model,
      contents,
      config: buildThinkingAwareConfig(model, {
        ...baseConfig,
        abortSignal: controller.signal,
      }),
    });
    return await Promise.race([requestPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callDeepSeekWithTimeout({
  systemPrompt,
  userPrompt,
  jsonMode = false,
  disableThinking = true,
  maxTokens = 4096,
  timeoutMs = 8000,
}: {
  systemPrompt?: string;
  userPrompt: string;
  jsonMode?: boolean;
  disableThinking?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<string> {
  const apiKey = getDeepSeekApiKey();
  if (!apiKey) {
    const err: any = new Error("服务端未配置 DEEPSEEK_API_KEY");
    err.status = 503;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (systemPrompt) {
      messages.push({ role: "system", content: systemPrompt });
    }
    messages.push({ role: "user", content: userPrompt });

    const body: Record<string, any> = {
      model: "deepseek-flash",
      messages,
      max_tokens: maxTokens,
    };

    if (disableThinking) {
      body.thinking = { type: "disabled" };
    }
    if (jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const resp = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawBody = await resp.text();
    let parsedBody: any = null;
    try {
      parsedBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsedBody = null;
    }

    if (!resp.ok) {
      const apiErrMsg = parsedBody?.error?.message || rawBody.slice(0, 200) || resp.statusText;
      const err: any = new Error(`DeepSeek API 错误 (${resp.status}): ${apiErrMsg}`);
      err.status = resp.status;
      throw err;
    }

    const content = stripThinkTags(String(parsedBody?.choices?.[0]?.message?.content || ""));
    if (!content) {
      const err: any = new Error("DeepSeek deepseek-flash 返回空响应");
      err.status = 502;
      throw err;
    }
    return content;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      const timeoutErr: any = new Error(
        `DeepSeek deepseek-flash 响应超时 (>${Math.round(timeoutMs / 1000)}秒)`
      );
      timeoutErr.status = 504;
      timeoutErr.name = "AbortError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callGroqWithTimeout({
  systemPrompt,
  userPrompt,
  jsonMode = false,
  maxCompletionTokens = 1024,
  timeoutMs = 4500,
}: {
  systemPrompt?: string;
  userPrompt: string;
  jsonMode?: boolean;
  maxCompletionTokens?: number;
  timeoutMs?: number;
}): Promise<string> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    const err: any = new Error("服务端未配置 GROQ_API_KEY");
    err.status = 503;
    throw err;
  }

  const groqModel = getGroqModel();
  const lowerModel = groqModel.toLowerCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (systemPrompt) {
      messages.push({ role: "system", content: systemPrompt });
    }
    messages.push({ role: "user", content: userPrompt });

    const body: Record<string, any> = {
      model: groqModel,
      messages,
      max_completion_tokens: Math.max(1024, maxCompletionTokens),
      temperature: 0.25,
    };

    if (lowerModel.includes("gpt-oss")) {
      body.reasoning_effort = "low";
    } else if (lowerModel.includes("qwen")) {
      body.reasoning_effort = "none";
    }

    if (jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawBody = await resp.text();
    let parsedBody: any = null;
    try {
      parsedBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsedBody = null;
    }

    if (!resp.ok) {
      const apiErrMsg = parsedBody?.error?.message || rawBody.slice(0, 200) || resp.statusText;
      const err: any = new Error(`Groq API 错误 (${resp.status}): ${apiErrMsg}`);
      err.status = resp.status;
      throw err;
    }

    const rawContent = String(parsedBody?.choices?.[0]?.message?.content || "");
    const content = stripThinkTags(rawContent);
    if (!content) {
      const err: any = new Error(`Groq (${groqModel}) 返回空响应`);
      err.status = 502;
      throw err;
    }
    return content;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      const timeoutErr: any = new Error(
        `Groq (${groqModel}) 响应超时 (>${(timeoutMs / 1000).toFixed(1)}秒)`
      );
      timeoutErr.status = 504;
      timeoutErr.name = "AbortError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

type AiEngineName = "groq" | "deepseek" | "gemini";

async function runAiWithFailover<T>({
  preferredGeminiModel = "gemini-flash-latest",
  groqTimeoutMs = 4500,
  deepseekTimeoutMs = 6000,
  geminiTimeoutMs = 4000,
  runGroq,
  runDeepSeek,
  runGemini,
}: {
  preferredGeminiModel?: string;
  groqTimeoutMs?: number;
  deepseekTimeoutMs?: number;
  geminiTimeoutMs?: number;
  runGroq: (timeoutMs: number) => Promise<T>;
  runDeepSeek: (timeoutMs: number) => Promise<T>;
  runGemini: (model: string, timeoutMs: number) => Promise<T>;
}): Promise<{
  result: T;
  modelUsed: string;
  engine: AiEngineName;
  fallbackUsed: boolean;
  primaryError?: string;
  latencyMs: number;
}> {
  const cleanGeminiModel =
    preferredGeminiModel && !isNonGeminiModel(preferredGeminiModel)
      ? preferredGeminiModel.trim()
      : "gemini-flash-latest";

  const hasGroq = Boolean(getGroqApiKey());
  const hasDeepSeek = Boolean(getDeepSeekApiKey());
  const hasGemini = Boolean(getGeminiClient());

  if (!hasGroq && !hasDeepSeek && !hasGemini) {
    const err: any = new Error(
      "服务端未配置 GROQ_API_KEY、DEEPSEEK_API_KEY 或 GEMINI_API_KEY，请在 Settings > Secrets 或 .env 中配置后重试。"
    );
    err.status = 503;
    throw err;
  }

  const attempts: Array<{
    engine: AiEngineName;
    modelLabel: string;
    run: () => Promise<T>;
  }> = [];

  // Strict failover priority: Groq (4500ms) -> DeepSeek (6000ms) -> Gemini (4000ms)
  if (hasGroq) {
    attempts.push({
      engine: "groq",
      modelLabel: getGroqModel(),
      run: () => runGroq(groqTimeoutMs),
    });
  }
  if (hasDeepSeek) {
    attempts.push({
      engine: "deepseek",
      modelLabel: "deepseek-flash",
      run: () => runDeepSeek(deepseekTimeoutMs),
    });
  }
  if (hasGemini) {
    attempts.push({
      engine: "gemini",
      modelLabel: cleanGeminiModel,
      run: () => runGemini(cleanGeminiModel, geminiTimeoutMs),
    });
  }

  let primaryError: string | undefined;
  let lastError: any = null;

  for (let i = 0; i < attempts.length; i++) {
    const item = attempts[i];
    const started = Date.now();
    try {
      const result = await item.run();
      return {
        result,
        modelUsed: item.modelLabel,
        engine: item.engine,
        fallbackUsed: i > 0,
        primaryError,
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      lastError = err;
      const formatted = formatGeminiError(err, `${item.engine} 请求失败`);
      if (!primaryError) {
        primaryError = formatted.message;
      }
      if (i < attempts.length - 1) {
        console.warn(
          `AI failover: ${item.engine} (${item.modelLabel}) failed (${formatted.message}), switching to ${attempts[i + 1].engine}`
        );
      }
    }
  }

  throw lastError || new Error("所有 AI 引擎均暂不可用，请稍后重试。");
}

// API: Inspect configured server AI engines & local ECDICT readiness (never exposes keys)
app.get("/api/reading/engine-status", (_req, res) => {
  res.json(getEngineStatus());
});

// API: Test AI engine connectivity across configured engines (Groq 4.5s / DeepSeek 6s / Gemini 4s)
async function handleAiConnectionTest(req: express.Request, res: express.Response) {
  const engines = getEngineStatus();
  const requestedModel =
    typeof req.body?.model === "string" && req.body.model.trim()
      ? req.body.model.trim()
      : "gemini-flash-latest";
  const geminiModelToTest = !isNonGeminiModel(requestedModel)
    ? requestedModel
    : "gemini-flash-latest";

  type EngineProbe = {
    configured: boolean;
    ok: boolean;
    model?: string;
    latencyMs?: number;
    error?: string;
    shortError?: string;
  };

  const probeGroq = async (): Promise<EngineProbe> => {
    if (!engines.groqConfigured) return { configured: false, ok: false };
    const started = Date.now();
    try {
      await callGroqWithTimeout({
        userPrompt: "Reply with OK only.",
        jsonMode: false,
        maxCompletionTokens: 1024,
        timeoutMs: 4500,
      });
      return {
        configured: true,
        ok: true,
        model: getGroqModel(),
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      return {
        configured: true,
        ok: false,
        model: getGroqModel(),
        latencyMs: Date.now() - started,
        error: formatGeminiError(err, "Groq 连接失败").message,
        shortError: formatShortEngineError(err, "Groq 连接失败"),
      };
    }
  };

  const probeDeepSeek = async (): Promise<EngineProbe> => {
    if (!engines.deepseekConfigured) return { configured: false, ok: false };
    const started = Date.now();
    try {
      await callDeepSeekWithTimeout({
        userPrompt: "Reply with OK only.",
        jsonMode: false,
        disableThinking: true,
        maxTokens: 64,
        timeoutMs: 6000,
      });
      return {
        configured: true,
        ok: true,
        model: "deepseek-flash",
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      return {
        configured: true,
        ok: false,
        model: "deepseek-flash",
        latencyMs: Date.now() - started,
        error: formatGeminiError(err, "DeepSeek 连接失败").message,
        shortError: formatShortEngineError(err, "DeepSeek 连接失败"),
      };
    }
  };

  const probeGemini = async (): Promise<EngineProbe> => {
    const ai = getGeminiClient();
    if (!ai) return { configured: false, ok: false };
    const started = Date.now();
    try {
      const response = await callGeminiWithTimeout(
        ai,
        geminiModelToTest,
        "Reply with OK only.",
        { maxOutputTokens: 256 },
        4000
      );
      const replyText = stripThinkTags(response.text ?? "");
      if (!replyText) {
        const finishReason = response.candidates?.[0]?.finishReason;
        throw new Error(
          finishReason
            ? `模型「${geminiModelToTest}」未返回有效文本（结束原因: ${finishReason}）`
            : `模型「${geminiModelToTest}」返回空响应`
        );
      }
      return {
        configured: true,
        ok: true,
        model: geminiModelToTest,
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      return {
        configured: true,
        ok: false,
        model: geminiModelToTest,
        latencyMs: Date.now() - started,
        error: formatGeminiError(err, "Gemini 连接失败").message,
        shortError: formatShortEngineError(err, "Gemini 连接失败"),
      };
    }
  };

  if (!engines.groqConfigured && !engines.deepseekConfigured && !engines.geminiConfigured) {
    return res.status(503).json({
      ok: false,
      error: "服务端未配置 GROQ_API_KEY、DEEPSEEK_API_KEY 或 GEMINI_API_KEY，请在 Secrets 或 .env 中添加后重试。",
      engines,
      engineChecks: {
        groq: { configured: false, ok: false },
        deepseek: { configured: false, ok: false },
        gemini: { configured: false, ok: false },
      },
    });
  }

  const [groqCheck, deepseekCheck, geminiCheck] = await Promise.all([
    probeGroq(),
    probeDeepSeek(),
    probeGemini(),
  ]);

  const winner =
    (groqCheck.ok && { engine: "groq", ...groqCheck }) ||
    (deepseekCheck.ok && { engine: "deepseek", ...deepseekCheck }) ||
    (geminiCheck.ok && { engine: "gemini", ...geminiCheck }) ||
    null;

  if (winner) {
    const primaryWasConfiguredAndFailed =
      (engines.groqConfigured && !groqCheck.ok) ||
      (!engines.groqConfigured && engines.deepseekConfigured && !deepseekCheck.ok);

    return res.json({
      ok: true,
      model: winner.model,
      requestedModel,
      engine: winner.engine,
      fallbackUsed: primaryWasConfiguredAndFailed,
      latencyMs: winner.latencyMs,
      engines,
      engineChecks: {
        groq: groqCheck,
        deepseek: deepseekCheck,
        gemini: geminiCheck,
      },
    });
  }

  const combinedErr =
    groqCheck.error ||
    deepseekCheck.error ||
    geminiCheck.error ||
    "所有已配置 AI 引擎均连接失败，请检查 API Key 或网络连通性。";

  return res.status(502).json({
    ok: false,
    error: combinedErr,
    engines,
    engineChecks: {
      groq: groqCheck,
      deepseek: deepseekCheck,
      gemini: geminiCheck,
    },
  });
}

app.post("/api/reading/test-connection", handleAiConnectionTest);
app.post("/api/ai-test", handleAiConnectionTest);
app.get("/api/ai-test", handleAiConnectionTest);

// API: Generate personalized CEFR A2 short story (Groq -> DeepSeek -> Gemini 4s fast failover)
app.post("/api/reading/generate-story", async (req, res) => {
  try {
    const { username, model, activeStageId } = req.body || {};
    const selectedModel =
      typeof model === "string" && model.trim() ? model.trim() : "gemini-flash-latest";

    const db = readDB();
    const shared = readSharedDB();
    const rawUser = username
      ? normalizeUserRecord(db[String(username).trim()], String(username).trim())
      : normalizeUserRecord({}, "guest");
    const user = buildClientUserRecord(rawUser, shared, db);
    const { targetWords, fallbackUsed, fallbackNotice } = selectRecentTargetWords(
      user,
      typeof activeStageId === "string" ? activeStageId : undefined
    );

    const prompt = `Write a fun, warm, and coherent short story in English (~150 words, split into 3 or 4 short paragraphs) at CEFR A2 level.
You MUST naturally weave in as many of these target vocabulary words as possible (aim to use all of them):
${targetWords.join(", ")}

Requirements:
1. Keep grammar clear and friendly for CEFR A2 English learners.
2. Provide an engaging English title and its natural Chinese translation.
3. For each paragraph, provide the English text and an accurate, natural Chinese translation.
4. In usedWords, list every word from the provided target word list that appears in the story.
Return strict JSON with keys: title, titleCn, paragraphs (array of { en, zh }), usedWords (string[]).`;

    const systemInstruction =
      "You are an expert ESL curriculum designer creating engaging CEFR A2 graded-reader stories with natural bilingual Chinese translations. Always return valid JSON only.";

    const routed = await runAiWithFailover<{
      title: string;
      titleCn: string;
      paragraphs: Array<{ en: string; zh: string }>;
      usedWords: string[];
    }>({
      preferredGeminiModel: selectedModel,
      groqTimeoutMs: 7500,
      deepseekTimeoutMs: 9000,
      geminiTimeoutMs: 4000,
      runGroq: async (timeoutMs) => {
        const rawText = await callGroqWithTimeout({
          systemPrompt: systemInstruction,
          userPrompt: prompt,
          jsonMode: true,
          maxCompletionTokens: 4096,
          timeoutMs,
        });
        return extractJsonObject(rawText);
      },
      runDeepSeek: async (timeoutMs) => {
        const rawText = await callDeepSeekWithTimeout({
          systemPrompt: systemInstruction,
          userPrompt: prompt,
          jsonMode: true,
          disableThinking: true,
          maxTokens: 4096,
          timeoutMs,
        });
        return extractJsonObject(rawText);
      },
      runGemini: async (modelName, timeoutMs) => {
        const ai = getGeminiClient()!;
        const response = await callGeminiWithTimeout(
          ai,
          modelName,
          prompt,
          {
            maxOutputTokens: 8192,
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: "Story title in English" },
                titleCn: { type: Type.STRING, description: "Chinese translation of the story title" },
                paragraphs: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      en: { type: Type.STRING, description: "English paragraph" },
                      zh: { type: Type.STRING, description: "Chinese translation of the paragraph" },
                    },
                    required: ["en", "zh"],
                  },
                },
                usedWords: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Target words included in the story",
                },
              },
              required: ["title", "titleCn", "paragraphs", "usedWords"],
            },
          },
          timeoutMs
        );

        const rawText = (response.text ?? "").trim();
        if (!rawText) {
          const finishReason = response.candidates?.[0]?.finishReason;
          const err: any = new Error(
            finishReason
              ? `Gemini 未返回故事内容（结束原因: ${finishReason}）`
              : "Gemini 未返回故事内容"
          );
          err.status = 502;
          throw err;
        }
        return extractJsonObject(rawText);
      },
    });

    const parsed = routed.result;
    res.json({
      title: String(parsed?.title || "A Short Story"),
      titleCn: String(parsed?.titleCn || ""),
      paragraphs: Array.isArray(parsed?.paragraphs)
        ? parsed.paragraphs
            .filter((p: any) => p && typeof p.en === "string")
            .map((p: any) => ({ en: String(p.en), zh: String(p.zh || "") }))
        : [],
      targetWords,
      usedWords: Array.isArray(parsed?.usedWords) ? parsed.usedWords.map(String) : targetWords,
      fallbackUsed,
      fallbackNotice,
      modelUsed: routed.modelUsed,
      engine: routed.engine,
      aiFallbackUsed: routed.fallbackUsed,
      latencyMs: routed.latencyMs,
    });
  } catch (err: any) {
    console.error("Story generation error:", err);
    const { status, message } = formatGeminiError(err, "生成故事失败，请稍后重试。");
    res.status(status).json({ error: message });
  }
});

// API: Translate & cache Chinese translation for custom articles (Groq -> DeepSeek -> Gemini 4s fast failover)
app.post("/api/reading/translate-article", async (req, res) => {
  try {
    const { username, articleId, title, paragraphs, model } = req.body || {};
    if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
      return res.status(400).json({ error: "缺少需要翻译的段落内容" });
    }

    const trimmedUsername = typeof username === "string" && username.trim() ? username.trim() : "";
    const selectedModel =
      typeof model === "string" && model.trim() ? model.trim() : "gemini-flash-latest";

    const db = readDB();
    const shared = readSharedDB();
    const user = trimmedUsername ? normalizeUserRecord(db[trimmedUsername], trimmedUsername) : null;

    // 1. Check server-side cached translation first (globalArticles or user's private customArticles)
    const cleanId = typeof articleId === "string" ? articleId.trim() : "";
    let storedGlobalIdx = cleanId ? shared.globalArticles.findIndex((a) => a.id === cleanId) : -1;
    let storedPrivIdx =
      cleanId && user ? user.customArticles.findIndex((a: any) => a.id === cleanId) : -1;

    const existingStored =
      storedGlobalIdx !== -1
        ? shared.globalArticles[storedGlobalIdx]
        : storedPrivIdx !== -1 && user
        ? user.customArticles[storedPrivIdx]
        : null;

    const inputParagraphs: Array<{ en: string; zh: string }> = paragraphs
      .filter((p: any) => p && typeof p.en === "string" && p.en.trim() !== "")
      .map((p: any) => ({ en: String(p.en), zh: typeof p.zh === "string" ? p.zh.trim() : "" }));

    if (inputParagraphs.length === 0) {
      return res.status(400).json({ error: "文章正文为空，无法翻译" });
    }

    if (
      existingStored &&
      Array.isArray(existingStored.paragraphs) &&
      existingStored.paragraphs.length === inputParagraphs.length &&
      existingStored.paragraphs.every((p: any) => !p?.en?.trim() || (typeof p?.zh === "string" && p.zh.trim() !== ""))
    ) {
      return res.json({
        titleCn: typeof existingStored.titleCn === "string" ? existingStored.titleCn : "",
        paragraphs: existingStored.paragraphs,
        cached: true,
        modelUsed: "cache",
        aiFallbackUsed: false,
        latencyMs: 0,
      });
    }

    const cleanTitle = typeof title === "string" ? title.trim() : "";
    const prompt = `Translate the following English article title and paragraphs into natural, accurate, fluent Simplified Chinese.
Keep exact paragraph alignment: return exactly ${inputParagraphs.length} items in "translations" in the exact same order.

Title: ${JSON.stringify(cleanTitle || "Untitled")}
Paragraphs:
${inputParagraphs.map((p, idx) => `${idx + 1}. ${p.en}`).join("\n\n")}

Return strict JSON only with format:
{
  "titleCn": "Chinese translation of title",
  "translations": ["Chinese paragraph 1", "Chinese paragraph 2", ...]
}`;

    const systemInstruction =
      "You are an expert English-to-Simplified-Chinese literary and news translator. Preserve exact paragraph alignment and return valid JSON only.";

    const routed = await runAiWithFailover<{ titleCn?: string; translations?: string[] }>({
      preferredGeminiModel: selectedModel,
      groqTimeoutMs: 7500,
      deepseekTimeoutMs: 9000,
      geminiTimeoutMs: 4000,
      runGroq: async (timeoutMs) => {
        const rawText = await callGroqWithTimeout({
          systemPrompt: systemInstruction,
          userPrompt: prompt,
          jsonMode: true,
          maxCompletionTokens: 4096,
          timeoutMs,
        });
        return extractJsonObject(rawText);
      },
      runDeepSeek: async (timeoutMs) => {
        const rawText = await callDeepSeekWithTimeout({
          systemPrompt: systemInstruction,
          userPrompt: prompt,
          jsonMode: true,
          disableThinking: true,
          maxTokens: 4096,
          timeoutMs,
        });
        return extractJsonObject(rawText);
      },
      runGemini: async (modelName, timeoutMs) => {
        const ai = getGeminiClient()!;
        const response = await callGeminiWithTimeout(
          ai,
          modelName,
          prompt,
          {
            maxOutputTokens: 8192,
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                titleCn: { type: Type.STRING, description: "Chinese translation of the title" },
                translations: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Chinese translations aligned 1-to-1 with input paragraphs",
                },
              },
              required: ["titleCn", "translations"],
            },
          },
          timeoutMs
        );
        const rawText = (response.text ?? "").trim();
        if (!rawText) {
          const finishReason = response.candidates?.[0]?.finishReason;
          const err: any = new Error(
            finishReason
              ? `Gemini 未返回译文内容（结束原因: ${finishReason}）`
              : "Gemini 未返回译文内容"
          );
          err.status = 502;
          throw err;
        }
        return extractJsonObject(rawText);
      },
    });

    const rawTranslations = Array.isArray(routed.result?.translations)
      ? routed.result.translations
      : [];
    const titleCn = typeof routed.result?.titleCn === "string" ? routed.result.titleCn.trim() : "";

    const updatedParagraphs = inputParagraphs.map((p, idx) => ({
      en: p.en,
      zh:
        typeof rawTranslations[idx] === "string" && rawTranslations[idx].trim()
          ? rawTranslations[idx].trim()
          : p.zh || "",
    }));

    const hasAnyTranslation = updatedParagraphs.some((p) => p.zh.trim() !== "");
    if (!hasAnyTranslation) {
      return res.status(502).json({ error: "AI 未返回有效段落译文，请重试。" });
    }

    // Persist translation cache to globalArticles / private customArticles / readingHistory
    if (cleanId) {
      if (storedGlobalIdx !== -1) {
        shared.globalArticles[storedGlobalIdx] = {
          ...shared.globalArticles[storedGlobalIdx],
          titleCn: titleCn || shared.globalArticles[storedGlobalIdx].titleCn,
          paragraphs: updatedParagraphs,
        };
        writeSharedDB(shared);
      } else if (storedPrivIdx !== -1 && user) {
        user.customArticles[storedPrivIdx] = {
          ...user.customArticles[storedPrivIdx],
          titleCn: titleCn || user.customArticles[storedPrivIdx].titleCn,
          paragraphs: updatedParagraphs,
        };
      }

      if (user && Array.isArray(user.readingHistory)) {
        let histUpdated = false;
        user.readingHistory = user.readingHistory.map((r: any) => {
          if (r && r.id === cleanId) {
            histUpdated = true;
            return {
              ...r,
              titleCn: titleCn || r.titleCn,
              paragraphs: updatedParagraphs,
            };
          }
          return r;
        });
        if (histUpdated || storedPrivIdx !== -1) {
          db[trimmedUsername] = user;
          writeDB(db);
        }
      } else if (storedPrivIdx !== -1 && user) {
        db[trimmedUsername] = user;
        writeDB(db);
      }
    }

    return res.json({
      titleCn,
      paragraphs: updatedParagraphs,
      cached: false,
      modelUsed: routed.modelUsed,
      engine: routed.engine,
      aiFallbackUsed: routed.fallbackUsed,
      latencyMs: routed.latencyMs,
      engines: getEngineStatus(),
      user: user ? buildClientUserRecord(user, shared, db) : undefined,
    });
  } catch (err: any) {
    console.error("Article translation error:", err);
    const { status, message } = formatGeminiError(err, "文章 AI 翻译失败，请稍后重试。");
    return res.status(status).json({ error: message });
  }
});

// API: Lookup contextual word phonetic & Chinese meaning
// Supports mode: 'instant' (0ms cache / Stage1-3 / ECDICT), 'context' (Groq 4.5s -> DeepSeek 6s -> Gemini 4s), or 'full'
app.post("/api/reading/lookup-word", async (req, res) => {
  const startedAt = Date.now();
  try {
    const { word, sentence, username, model, mode } = req.body || {};
    if (!word || typeof word !== "string") {
      return res.status(400).json({ error: "Word is required" });
    }

    const cleanWord = word.trim();
    const cleanSentence = typeof sentence === "string" ? sentence.trim() : "";
    const selectedModel =
      typeof model === "string" && model.trim() ? model.trim() : "gemini-flash-latest";
    const lookupMode: "instant" | "context" | "full" =
      mode === "instant" || mode === "context" ? mode : "full";

    const ctxCacheKey = makeDictContextKey(cleanWord, cleanSentence);
    const baseCacheKey = makeDictBaseKey(cleanWord);
    const cachedCtx = getDictCacheEntry(ctxCacheKey);

    // 1. Millisecond local lookup: Stage 1~3 wordbooks + ECDICT SQLite + dict_cache base entry
    const db = readDB();
    const shared = readSharedDB();
    const user = username
      ? buildClientUserRecord(
          normalizeUserRecord(db[String(username).trim()], String(username).trim()),
          shared,
          db
        )
      : buildClientUserRecord(normalizeUserRecord({}, "guest"), shared, db);

    const localHit = lookupLocalVocabulary(cleanWord, user);
    const ecdictHit = lookupEcdictWord(cleanWord);
    const baseCacheHit = getDictCacheEntry(baseCacheKey);

    // Authoritative dictionary meaning (local Stage 1~3 > local ECDICT > non-AI base cache)
    const authoritativeMeaning = localHit?.meaning || ecdictHit?.meaning || "";
    const authoritativeBaseForm = localHit?.baseForm || ecdictHit?.baseForm || "";
    const authoritativePhonetic = localHit?.phonetic || ecdictHit?.phonetic || "";
    const authoritativeSource: "local" | "ecdict" | undefined = localHit
      ? "local"
      : ecdictHit
      ? "ecdict"
      : undefined;

    const instantMeaning = authoritativeMeaning || baseCacheHit?.meaning || "";
    const instantBaseForm = authoritativeBaseForm || baseCacheHit?.baseForm || cleanWord;
    const instantPhonetic = authoritativePhonetic || baseCacheHit?.phonetic || "";
    const instantSource: "local" | "ecdict" | "cache" | undefined =
      authoritativeSource || (baseCacheHit ? "cache" : undefined);

    // 0. Exact (word + sentence) AI context cache hit -> 0ms instant return
    // Always preserve authoritative local / ECDICT main meaning and source if present!
    if (cachedCtx && cachedCtx.meaning) {
      return res.json({
        word: cleanWord,
        baseForm: authoritativeBaseForm || cachedCtx.baseForm || cleanWord,
        phonetic:
          authoritativePhonetic || cachedCtx.phonetic || `/${cleanWord.toLowerCase()}/`,
        meaning: authoritativeMeaning || cachedCtx.meaning,
        sentenceCn: cachedCtx.sentenceCn || "",
        source: authoritativeSource || cachedCtx.source || "cache",
        modelUsed: cachedCtx.modelUsed,
        aiContextMeaning: cachedCtx.meaning,
        aiEngine: cachedCtx.source,
        cached: true,
        hasAiContext: true,
        latencyMs: Date.now() - startedAt,
      });
    }

    const engines = getEngineStatus();
    const hasAnyAi =
      engines.groqConfigured || engines.deepseekConfigured || engines.geminiConfigured;

    if (lookupMode === "instant") {
      return res.json({
        word: cleanWord,
        baseForm: instantBaseForm,
        phonetic: instantPhonetic || `/${cleanWord.toLowerCase()}/`,
        meaning: instantMeaning,
        sentenceCn: "",
        source: instantSource,
        cached: Boolean(baseCacheHit && !authoritativeMeaning),
        hasAiContext: false,
        hasAnyAi,
        ecdictReady: engines.ecdictReady,
        latencyMs: Date.now() - startedAt,
      });
    }

    let aiWarning: string | undefined;

    // 2. High-speed AI contextual enrichment (Groq 4.5s -> DeepSeek 6s -> Gemini 4s)
    if (hasAnyAi) {
      const prompt = `Analyze the English word "${cleanWord}" in the context of this sentence:
"${cleanSentence || cleanWord}"

Return strict JSON with keys:
- baseForm: lemma / dictionary base form of "${cleanWord}"
- phonetic: standard US IPA phonetic transcription (e.g. "/ˈæp.əl/")
- meaning: concise part-of-speech + Chinese meaning specifically in this sentence context (e.g. "v. 经营；管理")
- sentenceCn: natural Chinese translation of the sentence`;

      const systemInstruction =
        "You are a concise, accurate English-Chinese contextual dictionary. Always return valid JSON only.";

      try {
        const routed = await runAiWithFailover<{
          baseForm?: string;
          phonetic?: string;
          meaning?: string;
          sentenceCn?: string;
        }>({
          preferredGeminiModel: selectedModel,
          groqTimeoutMs: 4500,
          deepseekTimeoutMs: 6000,
          geminiTimeoutMs: 4000,
          runGroq: async (timeoutMs) => {
            const rawText = await callGroqWithTimeout({
              systemPrompt: systemInstruction,
              userPrompt: prompt,
              jsonMode: true,
              maxCompletionTokens: 1024,
              timeoutMs,
            });
            return extractJsonObject(rawText);
          },
          runDeepSeek: async (timeoutMs) => {
            const rawText = await callDeepSeekWithTimeout({
              systemPrompt: systemInstruction,
              userPrompt: prompt,
              jsonMode: true,
              disableThinking: true,
              maxTokens: 1024,
              timeoutMs,
            });
            return extractJsonObject(rawText);
          },
          runGemini: async (modelName, timeoutMs) => {
            const ai = getGeminiClient()!;
            const response = await callGeminiWithTimeout(
              ai,
              modelName,
              prompt,
              {
                maxOutputTokens: 2048,
                systemInstruction,
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    baseForm: { type: Type.STRING, description: "Dictionary base form of the word" },
                    phonetic: { type: Type.STRING, description: "US IPA phonetic transcription" },
                    meaning: { type: Type.STRING, description: "Contextual Chinese meaning with POS" },
                    sentenceCn: { type: Type.STRING, description: "Chinese translation of the sentence" },
                  },
                  required: ["baseForm", "phonetic", "meaning", "sentenceCn"],
                },
              },
              timeoutMs
            );
            const rawText = stripThinkTags(response.text ?? "");
            if (!rawText) {
              const err: any = new Error("Gemini 返回空词典结果");
              err.status = 502;
              throw err;
            }
            return extractJsonObject(rawText);
          },
        });

        const parsed = routed.result;
        if (parsed?.meaning) {
          const resolvedAiEngine =
            routed.engine === "groq"
              ? "groq"
              : routed.engine === "deepseek"
              ? "deepseek-flash"
              : "gemini";
          const resolvedBase = String(
            authoritativeBaseForm || parsed.baseForm || instantBaseForm || cleanWord
          ).trim();
          const resolvedPhonetic = String(
            authoritativePhonetic || parsed.phonetic || instantPhonetic || `/${cleanWord.toLowerCase()}/`
          ).trim();
          const resolvedAiMeaning = String(parsed.meaning).trim();
          const resolvedSentenceCn = String(parsed.sentenceCn || "").trim();

          const nowTs = Date.now();
          setDictCacheEntry(ctxCacheKey, {
            word: cleanWord,
            baseForm: resolvedBase,
            phonetic: resolvedPhonetic,
            meaning: resolvedAiMeaning,
            sentenceCn: resolvedSentenceCn,
            source: resolvedAiEngine,
            modelUsed: routed.modelUsed,
            updatedAt: nowTs,
          });
          if (!getDictCacheEntry(baseCacheKey) && !ecdictHit && !localHit) {
            setDictCacheEntry(baseCacheKey, {
              word: cleanWord,
              baseForm: resolvedBase,
              phonetic: resolvedPhonetic,
              meaning: resolvedAiMeaning,
              source: resolvedAiEngine,
              modelUsed: routed.modelUsed,
              updatedAt: nowTs,
            });
          }

          return res.json({
            word: cleanWord,
            baseForm: resolvedBase,
            phonetic: resolvedPhonetic,
            // Preserve authoritative local / ECDICT main meaning & source when present!
            meaning: authoritativeMeaning || resolvedAiMeaning,
            sentenceCn: resolvedSentenceCn,
            source: authoritativeSource || resolvedAiEngine,
            aiContextMeaning: resolvedAiMeaning,
            aiEngine: resolvedAiEngine,
            modelUsed: routed.modelUsed,
            aiFallbackUsed: routed.fallbackUsed,
            hasAiContext: true,
            cached: false,
            latencyMs: routed.latencyMs,
          });
        }
      } catch (err: any) {
        const formatted = formatGeminiError(err, "AI 查词请求失败");
        console.warn("AI lookup fallback triggered:", formatted.message);
        aiWarning = formatShortEngineError(err, "AI 语境请求失败");
      }
    }

    // 3. Authoritative local / ECDICT fallback (NEVER overwrite ECDICT or Stage 1~3 with machine translation!)
    const baseQuery = instantBaseForm || cleanWord;
    const [dictMeta, wordCnFallback, sentenceCnFallback] = await Promise.all([
      fetchDictionaryMeta(baseQuery),
      instantMeaning ? Promise.resolve(instantMeaning) : translateViaMyMemory(cleanWord),
      cleanSentence && cleanSentence.toLowerCase() !== cleanWord.toLowerCase()
        ? translateViaMyMemory(cleanSentence)
        : Promise.resolve(""),
    ]);

    let finalMeaning = instantMeaning || wordCnFallback;
    if (!instantMeaning && finalMeaning && dictMeta.pos) {
      finalMeaning = `${dictMeta.pos} ${finalMeaning}`;
    }

    const finalPhonetic =
      instantPhonetic || dictMeta.phonetic || `/${cleanWord.toLowerCase()}/`;

    if (!instantMeaning && wordCnFallback) {
      setDictCacheEntry(baseCacheKey, {
        word: cleanWord,
        baseForm: baseQuery,
        phonetic: finalPhonetic,
        meaning: finalMeaning,
        source: "public-api",
        updatedAt: Date.now(),
      });
    }

    return res.json({
      word: cleanWord,
      baseForm: baseQuery,
      phonetic: finalPhonetic,
      meaning: finalMeaning || `${cleanWord}（暂未查到释义）`,
      sentenceCn: sentenceCnFallback || "",
      audioUrl: dictMeta.audioUrl || undefined,
      source: instantSource || "public-api",
      hasAiContext: false,
      warning: aiWarning,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err: any) {
    console.error("Lookup-word fatal error:", err);
    const { status, message } = formatGeminiError(err, "语境查词失败，请稍后重试。");
    res.status(status).json({ error: message });
  }
});

// ============================================================================
// Edge Neural TTS Engine + Local Disk Cache (GET & POST /api/tts)
// ============================================================================
const inFlightTtsMap = new Map<string, Promise<Buffer>>();
let isEvictingAudioCache = false;

function ensureAudioCacheDir() {
  if (!fs.existsSync(AUDIO_CACHE_DIR)) {
    fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
  }
}

function escapeXmlForTts(input: string): string {
  // Strip control characters not allowed in XML 1.0, then escape SSML reserved characters
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .trim();
}

function getTtsCacheKey(voice: string, text: string): string {
  return crypto.createHash("sha256").update(`${voice}\n${text}`, "utf8").digest("hex");
}

function getSafeAudioCachePath(hash: string): string {
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw new Error("Invalid TTS cache key");
  }
  const resolved = path.resolve(AUDIO_CACHE_DIR, `${hash}.mp3`);
  if (!resolved.startsWith(AUDIO_CACHE_DIR + path.sep)) {
    throw new Error("Path traversal blocked for audio cache");
  }
  return resolved;
}

async function evictOldAudioCacheIfNeeded(): Promise<void> {
  if (isEvictingAudioCache) return;
  isEvictingAudioCache = true;
  try {
    ensureAudioCacheDir();
    const entries = await fs.promises.readdir(AUDIO_CACHE_DIR);
    const mp3Files = entries.filter((name) => name.endsWith(".mp3"));
    if (mp3Files.length <= MAX_AUDIO_CACHE_FILES) return;

    const statsList = await Promise.all(
      mp3Files.map(async (name) => {
        const fullPath = path.resolve(AUDIO_CACHE_DIR, name);
        if (!fullPath.startsWith(AUDIO_CACHE_DIR + path.sep)) return null;
        try {
          const st = await fs.promises.stat(fullPath);
          return { fullPath, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
    );

    const valid = statsList.filter((item): item is { fullPath: string; mtimeMs: number } => Boolean(item));
    if (valid.length <= MAX_AUDIO_CACHE_FILES) return;

    valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const deleteCount = valid.length - MAX_AUDIO_CACHE_FILES + 50;
    const toDelete = valid.slice(0, Math.min(deleteCount, valid.length));
    await Promise.all(
      toDelete.map((item) => fs.promises.unlink(item.fullPath).catch(() => {}))
    );
  } catch (err) {
    console.warn("Audio cache eviction error:", err);
  } finally {
    isEvictingAudioCache = false;
  }
}

async function synthesizeEdgeTtsMp3Once(text: string, voice: string): Promise<Buffer> {
  const escaped = escapeXmlForTts(text);
  if (!escaped) {
    throw new Error("Empty text after sanitization");
  }

  const tts = new MsEdgeTTS({
    connectionTimeoutMs: TTS_TIMEOUT_MS,
    synthesisTimeoutMs: TTS_TIMEOUT_MS,
  });

  let audioStream: NodeJS.ReadableStream | null = null;
  let metadataStream: NodeJS.ReadableStream | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  try {
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      let settled = false;
      const finishError = (err: unknown) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        try {
          (audioStream as any)?.destroy?.();
          (metadataStream as any)?.destroy?.();
        } catch {
          // ignore stream cleanup errors
        }
        reject(err instanceof Error ? err : new Error(String(err || "TTS synthesis failed")));
      };

      timeoutId = setTimeout(() => {
        const timeoutErr = new Error("Edge TTS synthesis timed out after 10s");
        (timeoutErr as any).code = "TTS_TIMEOUT";
        finishError(timeoutErr);
      }, TTS_TIMEOUT_MS);

      (async () => {
        try {
          await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          if (settled) return;

          const streamResult = tts.toStream(escaped);
          audioStream = streamResult.audioStream;
          metadataStream = streamResult.metadataStream;

          if (metadataStream) {
            metadataStream.on("error", () => {
              // Prevent unhandled metadataStream error from crashing Node process
            });
            metadataStream.resume();
          }

          const chunks: Buffer[] = [];
          audioStream.on("data", (chunk: Buffer | Uint8Array) => {
            if (settled) return;
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          });
          audioStream.on("error", (streamErr: unknown) => {
            finishError(streamErr);
          });
          audioStream.on("end", () => {
            if (settled) return;
            settled = true;
            if (timeoutId) clearTimeout(timeoutId);
            const combined = Buffer.concat(chunks);
            if (combined.length === 0) {
              reject(new Error("Edge TTS returned empty audio stream"));
              return;
            }
            resolve(combined);
          });
        } catch (err) {
          finishError(err);
        }
      })();
    });

    return buffer;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

async function synthesizeEdgeTtsMp3(text: string, voice: string): Promise<Buffer> {
  try {
    return await synthesizeEdgeTtsMp3Once(text, voice);
  } catch (firstErr: any) {
    const msg = String(firstErr?.message || "");
    const code = String(firstErr?.code || "");
    const isTransientConnOrTimeout =
      code === "TTS_TIMEOUT" ||
      /timeout|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|websocket/i.test(msg);

    if (!isTransientConnOrTimeout) {
      throw firstErr;
    }

    console.warn(`Edge TTS first attempt failed (${msg}), retrying once quickly...`);
    await new Promise((r) => setTimeout(r, 150));
    return await synthesizeEdgeTtsMp3Once(text, voice);
  }
}

async function getOrCreateTtsAudio(
  text: string,
  voice: string
): Promise<{ buffer?: Buffer; cachePath: string; cacheHit: boolean }> {
  ensureAudioCacheDir();
  const hash = getTtsCacheKey(voice, text);
  const cachePath = getSafeAudioCachePath(hash);

  try {
    const stat = await fs.promises.stat(cachePath);
    if (stat.isFile() && stat.size > 0) {
      return { cachePath, cacheHit: true };
    }
  } catch {
    // Cache miss
  }

  let pending = inFlightTtsMap.get(hash);
  if (!pending) {
    pending = (async () => {
      const audioBuffer = await synthesizeEdgeTtsMp3(text, voice);
      const tmpPath = path.resolve(
        AUDIO_CACHE_DIR,
        `${hash}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );
      if (!tmpPath.startsWith(AUDIO_CACHE_DIR + path.sep)) {
        throw new Error("Invalid temporary cache path");
      }
      try {
        await fs.promises.writeFile(tmpPath, audioBuffer);
        await fs.promises.rename(tmpPath, cachePath);
        void evictOldAudioCacheIfNeeded();
      } catch (writeErr) {
        await fs.promises.unlink(tmpPath).catch(() => {});
        console.warn("Failed to persist TTS disk cache:", writeErr);
      }
      return audioBuffer;
    })().finally(() => {
      inFlightTtsMap.delete(hash);
    });
    inFlightTtsMap.set(hash, pending);
  }

  const buffer = await pending;
  return { buffer, cachePath, cacheHit: false };
}

async function handleTtsRequest(req: express.Request, res: express.Response) {
  try {
    const rawText = req.method === "GET" ? req.query.text : req.body?.text;
    const rawVoice = req.method === "GET" ? req.query.voice : req.body?.voice;

    const normalizedText =
      typeof rawText === "string"
        ? rawText.replace(/\s+/g, " ").trim()
        : "";
    if (!normalizedText) {
      return res.status(400).json({ error: "缺少需要朗读的 text 参数" });
    }
    if (normalizedText.length > MAX_TTS_TEXT_LENGTH) {
      return res.status(400).json({
        error: `单次朗读文本过长（最多 ${MAX_TTS_TEXT_LENGTH} 字符）`,
      });
    }

    const requestedVoice =
      typeof rawVoice === "string" && rawVoice.trim()
        ? rawVoice.trim()
        : DEFAULT_TTS_VOICE;
    if (!ALLOWED_TTS_VOICES.has(requestedVoice)) {
      return res.status(400).json({
        error: "不支持的语音音色参数",
        allowedVoices: Array.from(ALLOWED_TTS_VOICES),
      });
    }

    const result = await getOrCreateTtsAudio(normalizedText, requestedVoice);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
    res.setHeader("X-TTS-Voice", requestedVoice);
    res.setHeader("X-TTS-Cache", result.cacheHit ? "HIT" : "MISS");

    if (result.cacheHit) {
      const stat = await fs.promises.stat(result.cachePath);
      res.setHeader("Content-Length", String(stat.size));
      const readStream = fs.createReadStream(result.cachePath);
      readStream.on("error", (streamErr) => {
        console.error("Error streaming cached TTS audio:", streamErr);
        if (!res.headersSent) {
          res.status(500).json({ error: "读取语音缓存失败" });
        } else {
          res.end();
        }
      });
      readStream.pipe(res);
      return;
    }

    if (!result.buffer || result.buffer.length === 0) {
      return res.status(502).json({ error: "语音合成返回空音频" });
    }
    res.setHeader("Content-Length", String(result.buffer.length));
    return res.send(result.buffer);
  } catch (err: any) {
    console.error("TTS endpoint error:", err?.message || err);
    const isTimeout = err?.code === "TTS_TIMEOUT" || /timed out/i.test(err?.message || "");
    if (!res.headersSent) {
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? "Edge Neural TTS 合成超时（10秒）"
          : err?.message || "Edge Neural TTS 服务暂不可用",
        code: isTimeout ? "TTS_TIMEOUT" : "TTS_SYNTHESIS_FAILED",
      });
    }
  }
}

app.get("/api/tts", handleTtsRequest);
app.post("/api/tts", handleTtsRequest);

app.get("/api/tts/status", async (_req, res) => {
  try {
    ensureAudioCacheDir();
    const files = await fs.promises.readdir(AUDIO_CACHE_DIR);
    const cachedFiles = files.filter((f) => f.endsWith(".mp3")).length;
    res.json({
      ok: true,
      engine: "msedge-tts",
      voices: Array.from(ALLOWED_TTS_VOICES),
      cachedFiles,
    });
  } catch (err: any) {
    res.status(500).json({
      ok: false,
      engine: "msedge-tts",
      error: err?.message || "Failed to inspect audio cache",
    });
  }
});

// Vite Middleware Integration
async function setupVite() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { server: httpServer } },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite dev server middleware mounted.");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("Serving compiled static production files from /dist.");
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server is running at http://0.0.0.0:${PORT}`);
  });
}

setupVite();
