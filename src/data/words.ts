import { Word } from '../types';
import { COMPACT_WORDS } from './wordsCompact1';
import { COMPACT_WORDS_2 } from './wordsCompact2';
import { COMPACT_WORDS_3 } from './wordsCompact3';
import { COMPACT_WORDS_4 } from './wordsCompact4';

const allCompact = [
  ...COMPACT_WORDS,
  ...COMPACT_WORDS_2,
  ...COMPACT_WORDS_3,
  ...COMPACT_WORDS_4
];

export const WORDS: Word[] = allCompact.map(([id, word, def_zh, en_example, zh_example]) => ({
  id,
  word,
  def_zh,
  en_example,
  zh_example
}));
