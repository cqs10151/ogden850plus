import {
  fsrs,
  createEmptyCard,
  Rating,
  State,
  TypeConvert,
  generatorParameters,
  type Card,
  type Grade,
} from 'ts-fsrs';
import type { SerializedFSRSCard } from '../types';

// Target retention set to 0.88 as requested
const fsrsParams = generatorParameters({
  request_retention: 0.88,
});

export const fsrsScheduler = fsrs(fsrsParams);

export { Rating, State };
export type { Grade };

export function serializeCard(wordId: number, card: Card): SerializedFSRSCard {
  return {
    wordId,
    due: TypeConvert.time(card.due).toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.last_review ? TypeConvert.time(card.last_review).toISOString() : null,
  };
}

export function deserializeCard(sc: SerializedFSRSCard): Card {
  return TypeConvert.card({
    due: sc.due,
    stability: sc.stability,
    difficulty: sc.difficulty,
    elapsed_days: sc.elapsed_days ?? 0,
    scheduled_days: sc.scheduled_days ?? 0,
    learning_steps: sc.learning_steps ?? 0,
    reps: sc.reps ?? 0,
    lapses: sc.lapses ?? 0,
    state: sc.state ?? State.New,
    last_review: sc.last_review ?? undefined,
  });
}

export function createInitialFSRSCard(wordId: number, now: Date = new Date()): SerializedFSRSCard {
  const emptyCard = createEmptyCard(now);
  return serializeCard(wordId, emptyCard);
}

// Marks an already-known word as mastered with a long-interval Review schedule (~105 days)
export function createMasteredFSRSCard(wordId: number, now: Date = new Date()): SerializedFSRSCard {
  const initial = createEmptyCard(now);
  const step1 = fsrsScheduler.next(initial, now, Rating.Easy);
  const step2 = fsrsScheduler.next(step1.card, TypeConvert.time(step1.card.due), Rating.Easy);
  return serializeCard(wordId, step2.card);
}

export function isCardDue(sc: SerializedFSRSCard, now: Date = new Date()): boolean {
  return new Date(sc.due).getTime() <= now.getTime();
}

export function formatInterval(due: Date, now: Date): string {
  const diffMs = Math.max(0, due.getTime() - now.getTime());
  const diffMinutes = diffMs / 60000;
  const diffHours = diffMs / 3600000;
  const diffDays = diffMs / 86400000;

  if (diffMinutes < 1) {
    return '1分钟';
  }
  if (diffMinutes < 60) {
    return `${Math.round(diffMinutes)}分钟`;
  }
  if (diffHours < 24) {
    return `${Math.round(diffHours)}小时`;
  }
  if (diffDays < 30) {
    return `${Math.round(diffDays)}天`;
  }
  if (diffDays < 365) {
    const months = diffDays / 30;
    return `${Number(months.toFixed(1))}个月`;
  }
  const years = diffDays / 365;
  return `${Number(years.toFixed(1))}年`;
}

export interface RatingPreview {
  grade: Grade;
  label: string;
  enLabel: string;
  intervalText: string;
  nextDue: Date;
}

export function getRatingPreviews(sc: SerializedFSRSCard, now: Date = new Date()): RatingPreview[] {
  const card = deserializeCard(sc);
  const recordLog = fsrsScheduler.repeat(card, now);

  const configs: { grade: Grade; label: string; enLabel: string }[] = [
    { grade: Rating.Again, label: '忘了', enLabel: 'Again' },
    { grade: Rating.Hard, label: '模糊', enLabel: 'Hard' },
    { grade: Rating.Good, label: '记得', enLabel: 'Good' },
    { grade: Rating.Easy, label: '秒懂', enLabel: 'Easy' },
  ];

  return configs.map((cfg) => {
    const item = recordLog[cfg.grade];
    const nextDue = TypeConvert.time(item.card.due);
    return {
      grade: cfg.grade,
      label: cfg.label,
      enLabel: cfg.enLabel,
      intervalText: formatInterval(nextDue, now),
      nextDue,
    };
  });
}

export function applyFSRSRating(
  sc: SerializedFSRSCard,
  grade: Grade,
  now: Date = new Date()
): SerializedFSRSCard {
  const card = deserializeCard(sc);
  const result = fsrsScheduler.next(card, now, grade);
  return serializeCard(sc.wordId, result.card);
}

export function getCardStateLabel(state: State): string {
  switch (state) {
    case State.New:
      return '新词';
    case State.Learning:
      return '初学';
    case State.Review:
      return '巩固';
    case State.Relearning:
      return '重学';
    default:
      return '新词';
  }
}

export function sanitizeFSRSCards(raw: unknown): Record<number, SerializedFSRSCard> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<number, SerializedFSRSCard> = {};
  for (const [key, val] of Object.entries(raw as Record<string, any>)) {
    const wordId = Number(key);
    if (!isNaN(wordId) && wordId > 0 && val && typeof val === 'object' && val.due) {
      result[wordId] = {
        wordId,
        due: String(val.due),
        stability: Number(val.stability ?? 0),
        difficulty: Number(val.difficulty ?? 0),
        elapsed_days: Number(val.elapsed_days ?? 0),
        scheduled_days: Number(val.scheduled_days ?? 0),
        learning_steps: Number(val.learning_steps ?? 0),
        reps: Number(val.reps ?? 0),
        lapses: Number(val.lapses ?? 0),
        state: typeof val.state === 'number' ? val.state : State.New,
        last_review: val.last_review ? String(val.last_review) : null,
      };
    }
  }
  return result;
}
