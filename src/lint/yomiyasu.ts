// Checks for writing patterns common in AI-written Japanese. The rules are ported from
// scripts/yomiyasu_lint.py in yomiyasu (https://github.com/nanaism/yomiyasu) v3.4.1. The word and regex lists,
// the bold-rendering check, the bold/list frequency, the sentence-end repetition check, and the score follow the original script.
// Changes for explain:
// - The checked scope matches explain's STE checks, including table cells and quotes (video narration).
//   Code, inline code, ~~strikethrough~~, table rows with status no, and HTML blocks are skipped.
// - ✓ ✔ ✗ ✘ ⚠ are excluded from emoji, since explain uses them as table status words (badges). Emoji detection lives in
//   yomiyasu-emoji.ts, which also carries the Unicode license.
// - Severities are kept as in yomiyasu. info findings do not block generation even with style: strict.
// - explain has no document type, so the rules and exclusions that depend on one are not ported.
//
// The yomiyasu license applies to these lists and checks:
//
// MIT License
//
// Copyright (c) 2026 nanaism
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import { boldProblems } from './yomiyasu-bold.ts';
import { emojiMatches, END_JOINER_CHARS, END_VISIBLE_CHARS } from './yomiyasu-emoji.ts';

export { boldPairs, boldProblems } from './yomiyasu-bold.ts';

export type Severity = 'warn' | 'error' | 'info';

export type LintRule =
  | 'sentence-length'
  | 'paragraph-length'
  | 'verbose'
  | 'hedge'
  | 'emphasis'
  | 'no-chain'
  | 'trailing-colon'
  | 'slop-word'
  | 'metaphor-verb'
  | 'translated-term'
  | 'filler'
  | 'summary-restatement'
  | 'meta-intro'
  | 'count-declaration'
  | 'instruction-residue'
  | 'short-mochiron'
  | 'fragment-run'
  | 'negative-parallel'
  | 'negative-parallel-density'
  | 'dash-decoration'
  | 'dash-insertion'
  | 'dash-list-ending'
  | 'emoji'
  | 'heading-colon'
  | 'summary-heading'
  | 'redundant-bracket'
  | 'sentence-end-repeat'
  | 'excess-bold'
  | 'excess-list'
  | 'bold-label-list'
  | 'bold-not-rendered'
  | 'pause-comma'
  | 'cleft-list-ending'
  | 'calque'
  | 'metaphor-label'
  | 'katakana-term'
  | 'thin-evaluation'
  | 'say-hedge'
  | 'copy-comma-noun'
  | 'bare-verb-chain'
  | 'renyo-noun'
  | 'ai-phrase';

/** A lint finding. STE rules leave `severity` unset; yomiyasu rules always set it. */
export interface LintWarning {
  line: number;
  rule: LintRule;
  message: string;
  suggestion: string;
  severity?: Severity;
  /** The words a rule matched, for rules that report them (not printed on their own). */
  words?: readonly string[];
}

/** A plain-text sentence used for the sentence-end repetition check. `group` is the paragraph it belongs to. */
export interface Sentence {
  line: number;
  text: string;
  group: number;
}

/** Character / line counts used for the bold and list frequency checks. `prose` is the body text length used by the score. */
export interface TextMetrics {
  chars: number;
  lines: number;
  listLines: number;
  bold: number;
  prose: number;
}

/** A line of a paragraph or list, with inline code and decoration removed. */
export interface UnitLine {
  line: number;
  text: string;
  /** The same with each inline code span as Ｘ, when the line has code and 「のは、」. */
  cleft?: string;
}

/** What a line's check needs from the lines around it. */
export interface LineContext {
  /** The source of the line with its markup, for the trailing colon and dashes after a link. */
  raw?: string;
  /** The text of the previous line (for 「もちろん、」 right after a question). */
  before?: string;
  /** The line is in a table, where a dash often means "not applicable". */
  table?: boolean;
  /** 「AでもBでもない。Cだ。」 found across soft line breaks starts on this line. */
  extraNegation?: boolean;
  /** An instruction left over for the AI was found in a sentence of this line. */
  residue?: boolean;
  /** Characters dropped after the end of a sentence besides the decoration (closing brackets, arrows, unpaired closing quotes). */
  closers?: string;
  /** The sentences of the line with quotes masked across the unit, each with the sentence after it in the unit. */
  contexts?: readonly SentenceWithNext[];
  /** The sentence before the given text of this line (for 「〜のは、A、B、C。」), looking back into the previous block. */
  previous?: (before: string) => string;
  /** The line with inline code as Ｘ, and its sentences as in `contexts`, when it has code (for 「〜のは、A、B、C。」). */
  cleft?: { text: string; contexts: readonly SentenceWithNext[] };
  /** Up to three lines of text before this line in the document (for the literal 「効く」). */
  linesBefore?: () => readonly string[];
}

type SentenceWithNext = readonly [sentence: string, following: string];

/** A `**` pair that does not render as bold, with a suggested fix (`suggest` is '' when none). */
export interface BoldProblem {
  line: number;
  found: string;
  suggest: string;
  how: string;
}

interface Pattern {
  re: RegExp;
  label: string;
}

const END_DECORATION_CHARS = END_VISIBLE_CHARS + END_JOINER_CHARS;
const END_DECORATION_CHAR = new RegExp(`[${END_DECORATION_CHARS}]`, 'u');
const END_KEYCAP = '[0-9#*]\\uFE0F?\\u20E3';
const END_DECORATION_RUN = `(?:${END_KEYCAP}|[\\s${END_DECORATION_CHARS}])*`;
const END_BRACKETS: Readonly<Record<string, string>> = { '）': '（', ')': '(', '】': '【', '〕': '〔', '〉': '〈', '》': '《', '］': '［' };
/** Closing brackets, arrows and wave dashes, dropped after the end of a sentence by the rules that look at its form. */
export const END_CLOSERS = `${Object.keys(END_BRACKETS).join('')}←↑→↓〜～`;
const END_QUOTES: Readonly<Record<string, string>> = { '」': '「', '』': '『', '”': '“', '’': '‘', '"': '"', "'": "'" };
const END_MARKS = '。．！？!?';
const END_BRACKET_AFTER_PREDICATE = /(?:です|ます|でした|ました|ません|ない|だ|た|る)$/;
const END_BREAK_RUN = new RegExp(`(?:${END_KEYCAP}|[${END_VISIBLE_CHARS}])(?:${END_KEYCAP}|[\\s${END_DECORATION_CHARS}])*`, 'gu');
const END_BREAK_CONTINUES = /(?:と|って|の|を|が|は|に|へ|や|か|から|まで|より|など|だけ|で(?![はも])|も(?!ちろん|し|っと|う)|ー)/y;
const END_BREAK_HEAD_CHARS = 'はがをのにでとへやも、，,：:';
const END_BREAK_PAIRS: readonly (readonly [string, string])[] = [['「', '」'], ['『', '』'], ['（', '）'], ['(', ')'], ['【', '】'], ['“', '”'], ['［', '］'], ['[', ']']];
const SPACE = /\s/;
const ALNUM = /[\p{L}\p{N}]/u;

function charBefore(text: string, position: number): string {
  const low = text.charCodeAt(position - 1);
  if (low >= 0xDC00 && low <= 0xDFFF && position >= 2) {
    const high = text.charCodeAt(position - 2);
    if (high >= 0xD800 && high <= 0xDBFF) return text.slice(position - 2, position);
  }
  return text[position - 1];
}

const isDecoration = (ch: string): boolean => SPACE.test(ch) || END_DECORATION_CHAR.test(ch);

const OPENING_BRACKET_LOOKBACK = 256;

function bracketOpensSentence(text: string, position: number, closer: string): boolean {
  const opener = END_BRACKETS[closer];
  const floor = Math.max(0, position - OPENING_BRACKET_LOOKBACK);
  let depth = 0;
  let index = position;
  while (index > floor) {
    index--;
    const ch = text[index];
    if (ch === closer) {
      depth++;
    } else if (ch === opener) {
      if (depth) {
        depth--;
        continue;
      }
      let before = index;
      while (before > floor && isDecoration(charBefore(text, before))) before -= charBefore(text, before).length;
      if (!before) return true;
      return before > floor && (END_MARKS.includes(text[before - 1]) || END_BRACKET_AFTER_PREDICATE.test(text.slice(Math.max(0, before - 3), before)));
    }
  }
  return false;
}

/** The sentence without the decoration after its end (the same string when there is none). 。！？ stay in their order. */
export function stripEndDecoration(text: string, closers = ''): string {
  let position = text.length;
  const marks: string[] = [];
  let removed = false;
  while (position) {
    const ch = charBefore(text, position);
    if (END_MARKS.includes(ch)) {
      marks.push(ch);
      position--;
    } else if (ch === '⃣') {
      removed = true;
      position--;
      if (position && text[position - 1] === '️') position--;
      if (position && '0123456789#*'.includes(text[position - 1])) position--;
    } else if (isDecoration(ch)) {
      removed = true;
      position -= ch.length;
    } else if (closers.includes(ch) && (!(ch in END_BRACKETS) || bracketOpensSentence(text, position - 1, ch))) {
      removed = true;
      position--;
    } else {
      break;
    }
  }
  return removed ? text.slice(0, position) + marks.reverse().join('') : text;
}

/**
 * Splits a sentence where a run of emoji stands in for 。 before the next sentence. Each piece keeps its emoji run.
 * Returns null when there is nothing to split. Inside brackets, and before a particle or a symbol, nothing is split.
 */
export function decorationBreaks(sentence: string): string[] | null {
  if (!END_DECORATION_CHAR.test(sentence)) return null;
  const pieces: string[] = [];
  let start = 0;
  let scanned = 0;
  let balance = END_BREAK_PAIRS.map(() => 0);
  let hasText = false;
  for (const run of sentence.matchAll(END_BREAK_RUN)) {
    const segment = sentence.slice(scanned, run.index);
    scanned = run.index;
    if (segment) {
      hasText ||= /\S/.test(segment);
      balance = balance.map((n, i) => n + segment.split(END_BREAK_PAIRS[i][0]).length - segment.split(END_BREAK_PAIRS[i][1]).length);
    }
    const end = run.index + run[0].length;
    let word = end;
    while (word < sentence.length && '*_'.includes(sentence[word])) word++;
    if (word >= sentence.length || !ALNUM.test(String.fromCodePoint(sentence.codePointAt(word) as number))) continue;
    END_BREAK_CONTINUES.lastIndex = word;
    if (END_BREAK_CONTINUES.test(sentence)) continue;
    let last = run.index;
    while (last > start && SPACE.test(sentence[last - 1])) last--;
    if (!hasText || last === start || END_BREAK_HEAD_CHARS.includes(sentence[last - 1]) || balance.some((n) => n > 0)) continue;
    pieces.push(sentence.slice(start, end));
    start = scanned = end;
    balance = END_BREAK_PAIRS.map(() => 0);
    hasText = false;
  }
  if (!pieces.length) return null;
  pieces.push(sentence.slice(start));
  return pieces;
}

/** The sentences, plus each one without its end decoration and the pieces split at emoji used as 。. */
export function withUndecorated(sentences: readonly string[], closers = END_CLOSERS): string[] {
  const out = [...sentences];
  for (const s of sentences) {
    const core = stripEndDecoration(s, closers);
    if (core !== s) out.push(core);
    for (const piece of decorationBreaks(s) ?? []) out.push(stripEndDecoration(piece, closers));
  }
  return out;
}

/**
 * For each line of a paragraph (or one list item), END_CLOSERS plus the closing quotes that may be dropped after the end
 * of its sentences: those with no opener up to that line. A lone " or ' is dropped only when it is the first in the unit.
 */
export function endClosers(texts: readonly string[]): string[] {
  const counts: Record<string, number> = Object.fromEntries(Object.values(END_QUOTES).map((o) => [o, 0]));
  return texts.map((visible) => {
    for (const opener of Object.keys(counts)) counts[opener] += visible.split(opener).length - 1;
    const chars = Object.entries(END_QUOTES).filter(([closer, opener]) => visible.includes(closer) && counts[opener] === (closer === opener ? 1 : 0)).map(([closer]) => closer);
    return END_CLOSERS + chars.join('');
  });
}

export const SLOP_WORDS: readonly string[] = Object.freeze([
  // Pseudo-concrete words that fake texture
  '手触り', '肌感', '肌感覚', '体温', '温度感', '熱量', '血の通った', '泥臭い', '泥臭さ',
  // Words that fake insight or evaluation
  '解像度', '腹落ち', 'メンタルモデル', '本質的', '地に足のついた', '等身大',
  // Abstract metaphorical nouns
  '営み', '土台', '羅針盤', '起爆剤', '触媒',
  '虚飾', '境地', '美学', '深淵', '冷徹', '禁欲的', '優美', '極致', '宿命',
  '正本',
]);

const DEVICE_LITERAL_PREFIXES = [
  '安全', '制御', '記憶', '表示', '入力', '出力', '測定', '計測', '冷却', '加熱', '照明', '通信', '医療', '実験',
  '警報', '処理', '演算', '記録', '検出', '検知', '検査', '分析', '試験', '製造', '発電', '変電', '駆動', '制動',
  '操舵', '推進', '噴射', '点火', '排気', '換気', '空調', '暖房', '冷房', '冷凍', '浄化', '濾過', '給水', '排水',
  '消火', '防火', '防犯', '監視', '撮影', '投影', '映写', '音響', '録音', '受信', '送信', '中継', '露光', '洗浄',
  '乾燥', '粉砕', '搬送', '昇降', '分離', '蒸留', '電源', '補助', '予備', '非常', '救命', '維持', '透析', '照射',
  '診断', '治療', '計算', '周辺', '端末', '遮断', '保護', '防護', '防止', '固定', '連結', '緩衝', '減速', '変速',
  '蓄電', '充電', '給電', '印刷', '複写', '読取', '走査', '識別', '認証', '暗号', '圧縮', '自動', '遠隔', '計量',
  '包装', '溶接', '切断', '加工', '研磨', '塗装', '成形', '射出', '送風', '集塵', '加湿', '除湿', '殺菌', '滅菌',
  '培養', '撹拌', '混合', '選別', '航法', '着陸', '発射', '照準', '起爆', '時限', '発光', '警告', '信号', '制震',
  '免震', '防振', '保安', '調整', '調節', '変換', '変圧', '整流', '発振', '映像', '画像', '光学', '電子', '油圧',
  '空圧', '真空', '排煙', '消音', '防音', '供給', '回収', '循環', '浄水', '揚水', '貯蔵', '運搬', '牽引', '計装',
  '電波', '音波', '取り', '読取り',
];
const DEVICE = new RegExp('(?:(?<![ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ線])|(?<=イデオロギー))'
  + [2, 3].map((n) => `(?<!${DEVICE_LITERAL_PREFIXES.filter((w) => w.length === n).sort().join('|')})`).join('')
  + '装置(?!の中で動|内で動|に組み込|を制御|の制御)'
  + '(?![^。！？!?]{0,20}?(?:電源|起動|停止|配線|ケーブル|スイッチ|ボタン|ランプ|点検|修理|故障|稼働|作動|設置|取扱|取り扱|保守|校正|電池|電圧|電流))');

export const SLOP_WORD_PATTERNS: readonly Pattern[] = Object.freeze([
  { re: /(?:(?<![ァ-ヴー])|(?<=レビュー)|(?<=リリース)|(?<=チェック)|(?<=デプロイ)|(?<=マージ)|(?<=テスト))(?<!搭乗)(?<!改札)ゲート(?!ウ[ェエ]イ|ボール|キーパー)/, label: 'ゲート' },
  { re: /(?<!推移)(?<!反射)(?<!対称)(?<!凸)(?<!代数)(?<!代数的)閉包(?!演算)/, label: '閉包' },
  { re: /(?<!資産)(?<!住民基本)(?<!会計)(?<!会計の)(?<!行政の)(?<!課税)(?<!土地)(?<!家屋)(?<!備品)(?<!登記)台帳/, label: '台帳' },
  { re: /(思考|意思決定|仕事|人生|組織|チーム|学習|経営)の?OS(?![A-Za-z])/, label: '〜のOS' },
  { re: /本質を突/, label: '本質を突く' },
  { re: /真理(?!値|表|関数|条件|集合|子|恵|奈|亜|絵|江|さん|ちゃん|様)/, label: '真理' },
  { re: DEVICE, label: '装置' },
]);

const PUBLICATION_WORDS = '(?:(?<![ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])'
  + '(?:辞書|辞典|事典|図鑑|書籍|文庫|全集|単行本|雑誌|教科書|絵本|新聞|増刷|重版|改訂|改版|初版'
  + '|刊行|出版|版元|訳書|冊子|写真集|画集|詩集|歌集|句集|作品集|論文集|選集|叢書|出版物|刊行物'
  + '|第[0-9０-９一二三四五六七八九十百]+版)'
  + '|(?<![一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])(?:本書|原書|新書))(?!(?![版化時後前])[一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])'
  + '|(?<![一-龥々0-9０-９])本(?![一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])';
const VERSION_DEMONSTRATIVE = new RegExp(`(?:^|(?<=[。．！？!?]))(?:(?!${PUBLICATION_WORDS})[^。．！？!?])*?`
  + '(この|その|あの|新しい|古い|最新の|前の|次の|今の|現在の|以前の)版(では|で|に|から|を|が|へ|の)');

export const TRANSLATED_TERMS: readonly Pattern[] = Object.freeze([
  { re: VERSION_DEMONSTRATIVE, label: '「版」（version）' },
  { re: /(?<![一-龥ァ-ヴーA-Za-z0-9])版を(上げ|下げ|更新|戻)/, label: '「版」（version）' },
  { re: /(?<!原点)(?<!への)(?<!先祖)(?<!平均)回帰(が|を)(出|発生|起こ|起き|生じ|防)/, label: '「回帰」（regression）' },
]);

const MOMENT_ABSTRACT = '(?:品質|価値|信頼|指標|意味|目的|本質|理解|学び|成長|可能性|魅力|違い|良さ|大切さ|重要性'
  + '|情熱|やる気|モチベーション|創造性|(?<!お)それ)(?:は|が|も)';
const MOMENT_OF_SENSING = '(?:手|目|口|耳)にした瞬間';
const MOMENT_OF_AIMING = '(?:目的|目標|ゴール|指標|手段)にした瞬間|(?:優先|目指|追求|追い求め)した瞬間';
const MOMENT_AS_PREDICATE = `(?:^|(?<=[。．！？!?]))(?:(?!のは)[^。．！？!?])*?した瞬間(?:だった|でした)(?=${END_DECORATION_RUN}(?:[。．！？!?」』）)]|$))`;
const MOMENT_THEN = 'した瞬間(?:に|から)?(?:は|も)?[、，,]?';
const MOMENT_THEN_REALIZED = `${MOMENT_THEN}(?:(?:わか|分か)(?:る|り|った|ら)|悟|実感|確信|理解(?:する|した|でき)|崩れ|崩壊)`;
const MOMENT_THEN_TRANSFORMED = `${MOMENT_THEN}[^、，,。！？!?]{0,40}?`
  + `(?:${MOMENT_ABSTRACT}|全滅|台無し|無意味|色あせ|色褪せ|虜|魅了|心を奪`
  + '|(?:世界|景色|人生|価値観|見え方)が(?:一変|変わ)'
  + '|(?:すべて|全て|何もかも)が?(?:変わ|動き出|始ま|一変|つなが|繋が|報われ|輝))';
const MOMENT = new RegExp(
  [MOMENT_OF_SENSING, MOMENT_OF_AIMING, MOMENT_AS_PREDICATE, MOMENT_THEN_REALIZED, MOMENT_THEN_TRANSFORMED].join('|'),
  'u',
);

const KIKU = /効[かきくけいた]/;
const KIKU_END = '。．！？!?';
const KIKU_LITERAL_ANYWHERE = '薬|剤|(?<=[0-9０-９数一二三四五六])錠|抗生物質|ワクチン|注射|点滴|麻酔|湿布|漢方|治療|鍼|ツボ|マッサージ|サプリメント|サプリ'
  + '|服用|服薬|内服|接種|症状|頭痛|腰痛|肩こり|肩凝り|花粉症|風邪|二日酔い|鼻炎|乾燥肌|肌荒れ|便秘|むくみ|筋肉痛|痛み'
  + '|日焼け止め|保湿|肥料|カフェイン|コーヒー|アルコール|酒|(?<!気の)毒'
  + '|冷房|暖房|エアコン|クーラー|ヒーター|空調|除湿|床暖房|床暖|ストーブ|冷蔵|冷凍|扇風機|冷え|入浴|湯船|風呂|温泉'
  + '|ブレーキ|制動|サスペンション|グリップ'
  + '|わさび|ワサビ|山葵|塩加減|塩気|塩味|塩分|塩|胡椒|こしょう|コショウ|スパイス|辛子|カラシ|出汁|香辛料|調味料|酢'
  + '|生姜|ショウガ|山椒|唐辛子|七味|柚子|ハーブ|ミント|にんにく|ニンニク|レモン|炭酸'
  + '|隠し味|酸味|辛味|辛み|辛さ|甘さ|甘み|甘味|酸っぱさ|苦味|苦み|旨味|うま味|風味|香り(?!づけ|付け)|味付け|味つけ'
  + '|(?<![一-龥々])味';
const KIKU_LITERAL_ONLY_AS_SUBJECT = '(?<![A-Za-z])(?:ABS|JIT)|キャッシュ|インデックス|圧縮|最適化|プリフェッチ|チューニング|設定の変更|設定変更';
const KIKU_LITERAL_SUBJECT = `${KIKU_LITERAL_ANYWHERE}|${KIKU_LITERAL_ONLY_AS_SUBJECT}`;
const KIKU_CONTEXT = '飲んで|飲んだ|飲む|飲め|飲み(?:始め|はじめ|続け)|飲ませ|飲み物|飲み方|食後|食前|就寝前|用法|用量|効き目は個人差|個人差';
const KIKU_ABSTRACT = '(?:見直し|工夫|改善|施策|対策|習慣|仕組み|しくみ|積み重ね|経験|努力|ルール|変更'
  + '|取り組み|取組み|修正|調整|改修|方針|戦略|準備|練習|勉強|投資|配慮)';
const KIKU_STOP = `、，,${KIKU_END}`;
const KIKU_RE = {
  literalSubject: new RegExp(`(?:${KIKU_LITERAL_SUBJECT})(?:(?:が|は|も|こそ|の|に|って|として)[、，,]?|[、，,])[^${KIKU_STOP}を]{0,10}$`),
  idiom: /(?:融通|小回り|応用|機転|睨み|にらみ|潰し|つぶし|保存|無理|ごまかし|誤魔化し|押し|抑え|見通し|見晴らし|保険|割引|学割|(?<![一-龥々])(?:気|目|鼻|口|顔|腕|足))[がのはもを](?:よく|地味に|じわじわ)?$/,
  metaphorAdverbJustBefore: /(?:地味に|よく|じわじわ)$/,
  negation: /^(?:か|きませ|けな|けませ|いて(?:い)?な|いていませ|いてませ|いてこ|いてきませ|いてくれ(?:な|ませ)|き(?:始め|はじめ)(?:な|ませ)|き出さ)/,
  abstractSubject: new RegExp(`${KIKU_ABSTRACT}(?:し?(?:た|ておいた|ていた)(?:の|こと))?(?:が|は|も|こそ|から)[、，,]?[^${KIKU_STOP}]{0,12}$`),
  verb: /^(?:く|き(?!目)|け|い[てた])/,
  effectOwner: new RegExp(`${KIKU_ABSTRACT}の$`),
  effect: /^き目(?:が|は|も)(?:出|表れ|現れ|あらわれ)/,
  gradual: /^(?:いて(?:く[るれ]|き[たてまそ])|き(?:始め|はじめ|出[しすせ]))/,
  adverb: /(?:後から|あとから|後々|あとあと|徐々に|次第に|じわりと|じんわりと?|じわじわと|ジワジワと?|じわっと|後で|あとで|後になって|あとになって)$/,
  contextNear: new RegExp(`(?:${KIKU_LITERAL_ANYWHERE}|${KIKU_CONTEXT})(?![一-龥々ァ-ヴーA-Za-z])`),
  timing: /(?:[0-9０-９]+|数|半)\s*(?:分|時間)(?:間)?(?=ほど|くらい|ぐらい|程度|後|以内|経|たつ|たっ|で|もすると|もしないうち)/,
  sentence: new RegExp(`[^${KIKU_END}]+[${KIKU_END}]*|[${KIKU_END}]+`, 'g'),
};
const KIKU_WINDOW_LINES = 3;

function kikuMetaphor(text: string, before: () => readonly string[]): boolean {
  const earlier: string[] = [];
  let windowHit: boolean | null = null;
  for (const [sentence] of text.matchAll(KIKU_RE.sentence)) {
    let loose: boolean | null = null;
    for (const m of sentence.matchAll(/効[かきくけいた]/g)) {
      const start = m.index;
      const prefix = sentence.slice(Math.max(0, start - 48), start);
      const suffix = sentence.slice(start + 1, start + 13);
      if (KIKU_RE.idiom.test(prefix) || KIKU_RE.literalSubject.test(prefix)) continue;
      if (KIKU_RE.metaphorAdverbJustBefore.test(prefix)) return true;
      if (KIKU_RE.negation.test(suffix)) continue;
      if (KIKU_RE.verb.test(suffix) && KIKU_RE.abstractSubject.test(prefix)) return true;
      if (KIKU_RE.effect.test(suffix) && KIKU_RE.effectOwner.test(prefix)) return true;
      if (!(KIKU_RE.gradual.test(suffix) || (KIKU_RE.verb.test(suffix) && KIKU_RE.adverb.test(prefix)))) continue;
      loose ??= KIKU_RE.contextNear.test(sentence) || KIKU_RE.timing.test(sentence);
      if (loose) continue;
      windowHit ??= KIKU_RE.contextNear.test([...before().slice(-KIKU_WINDOW_LINES), ...earlier].join('\n'));
      if (windowHit) continue;
      return true;
    }
    earlier.push(sentence);
  }
  return false;
}

// Metaphorical verbs and verbs AI favors (yomiyasu's METAPHOR_VERB_PATTERNS). `fix` replaces the usual suggestion.
const KOWARERU = '比喩動詞「壊れる」';
const SILENTLY = '英語直訳「静かに壊れる (silently fail)」';
const KIKU_LABEL = '比喩動詞「効く」の過剰使用';
export const METAPHOR_VERBS: readonly (Pattern & { fix?: string })[] = Object.freeze([
  { re: KIKU, label: KIKU_LABEL },
  { re: /(データ|仕様|設計|環境|ビルド|システム|秩序)が(静かに)?壊れ/, label: KOWARERU },
  { re: /静かに(壊れ|落ち|失敗|沈黙)/g, label: SILENTLY },
  { re: /黙って(無視|捨て|スキップ|破棄)/, label: '英語直訳「黙って無視される」' },
  { re: /側に倒[すしせ]/, label: '判断を方向で表現する「〜側に倒す」' },
  { re: /時間[をに]溶か[さしすせそ]/, label: '比喩動詞「時間を溶かす」' },
  { re: /(1つずつ|一つずつ)潰[していく]/, label: '比喩動詞「潰す」' },
  { re: /(実装|詳細|コード|設計|内部|仕組み|領域|本質)(に|まで|へ)踏み込[んむみま]/, label: '比喩動詞「踏み込む」' },
  { re: /動かしながら引き返[すし]/, label: '比喩動詞「引き返す」' },
  { re: /代わりに添え[るた]/, label: '比喩動詞「添える」' },
  { re: /(議論|意見|結論|方向性|価格|話題|検討)が[^。！？!?]*?収斂/, label: '比喩動詞「収斂する」' },
  { re: MOMENT, label: '英語直訳「〜した瞬間 (the moment ...)」' },
  {
    re: /(前提|基盤)(?:が|も)崩れ[るた]?/,
    label: '抽象比喩「前提が崩れる」',
    fix: '前提の中身が前後の文にあれば、その中身で書く。なければ本文を残し、何が成り立たなくなったかを書き手に尋ねる。文字どおりの地盤や土台なら残してよい',
  },
  { re: /文化が醸成/, label: '非生物主語「文化が醸成される」' },
  { re: /プロセスが定着/, label: '非生物主語「プロセスが定着する」' },
  { re: /事例が残した/, label: '非生物主語「事例が残した」' },
]);

const OVERSTATEMENT = /とも?(?:言|い)(?:い切|いき)?っても(?:過言|言い過ぎ|言いすぎ|いいすぎ)(?:では(?:ありません|ない)|じゃ(?:ありません|ない))(?:です)?(?:でしょう|だろう|かもしれ(?:ません|ない)|と(?:思|おも)(?:います|う)|ね|よ)?(?:[（(][^）)]*[）)])?[。！？!?]?$/;

export const FILLERS: readonly (Pattern & { endAnchored?: true; keep?: string })[] = Object.freeze([
  { re: /^(まず|ここで)?(重要|大切|大事)なのは、?/, label: '前置フィラー「重要なのは」' },
  { re: /^結論から(言|い)(う|い|え)|^結論から申し上げ/, label: '前置フィラー「結論から言うと」' },
  { re: /^正直に言うと、?/, label: '前置フィラー「正直に言うと」' },
  { re: /^本音を言うと、?/, label: '前置フィラー「本音を言うと」' },
  { re: /^避けたいのは、?/, label: '前置フィラー「避けたいのは」' },
  { re: /^ポイントは、/, label: '前置フィラー「ポイントは、」' },
  { re: /見落とされがち|面白いのはここ|まさにそこがポイント/, label: '自己ラベル「見落とされがち」など' },
  { re: /いかがでした(でしょうか|か)?[？?。]?$/, endAnchored: true, label: '定型クロージング「いかがでしたでしょうか」', keep: 'メールや手紙の結びの挨拶なら残してよい' },
  { re: /ぜひ(?:参考にして|試して|活用して)(?:みて)?ください[！!。]?/, label: '定型クロージング「ぜひ〜してみてください」', keep: '書き手が実際に勧めている内容なら残してよい' },
  {
    re: /参考に(なれ|な)ば幸い|お役に立て(れ)?ば幸い|ぜひご(活用|参考に)ください|まずは小さく(始め|はじめ)(?:ましょう|てみましょう|てください|てみてください|てみませんか|て(?:みて)?はいかが(?:ですか|でしょうか)|る(?:ことが(?:大切|大事|重要)|のがおすすめ)です)[。！？!?]?$/,
    endAnchored: true,
    label: '定型クロージング「参考になれば幸いです」など',
    keep: 'メールや手紙の結びの挨拶や、書き手が実際に勧めている内容なら残してよい',
  },
  { re: /に(?:他|ほか)なりません/, label: '過剰な自己ラベリング「〜に他なりません」' },
  { re: /^ご質問ありがとうございます/, label: 'チャット応答の名残「ご質問ありがとうございます」', keep: 'チャットやメールの返信そのものなら残してよい' },
  { re: /見ていきましょう[。！!]?$|深掘りしていきます/, endAnchored: true, label: '定型導入「それでは見ていきましょう」など' },
  {
    re: /^(必要なら|ご希望があれば|よろしければ)、?(次に|続けて|この後(?!の))[^。！？!?]*(?:ます|ましょう)(?:か|よ|ね|よね)?(?:（[^。！？!?（）]*）)?[。！？!?]?$/,
    endAnchored: true,
    label: 'チャット応答の名残「必要なら次に〜します」',
    keep: '書き手が読み手に実際に申し出ている案内なら残してよい',
  },
  {
    re: OVERSTATEMENT,
    endAnchored: true,
    label: '文末の付け足し「〜と言っても過言ではありません」',
    keep: '事実を淡々と書く。裏付けのある事実の強調や、引用・会話・表現そのものへの言及なら残してよい',
  },
]);

const INFO_SENTENCES: readonly { re: RegExp; rule: LintRule; message: string; suggestion: string }[] = Object.freeze([
  {
    re: /^(まとめると|総じて)、/,
    rule: 'summary-restatement',
    message: '言い直しの締め（「まとめると」「総じて」）です',
    suggestion: '本文の繰り返しなら削る。新しい情報や結論の絞り込み、長い文書の要約なら残す。削るときも、そこにしかない数値や条件は落とさない',
  },
  {
    re: /^本記事では/,
    rule: 'meta-intro',
    message: '「本記事では」で始まる案内です',
    suggestion: '続く本文と同じ内容の予告なら削る。長い文書の目次の役割なら残す',
  },
  {
    re: /(ポイント|理由|観点|コツ|方法)は(3|三|３)つ(です|あります)|以下の(3|三|３)つの(観点|ポイント)/,
    rule: 'count-declaration',
    message: '数の宣言（「ポイントは3つです」など）です',
    suggestion: '宣言した数と続く項目の数が合えば、宣言の文を中身とまとめるか削る。項目を数に合わせて足したり削ったりしない',
  },
]);

const DASH_CHARS = '—―─━';
const DASH_RUN = /[—―─━]+/;
const DASH_RUN_ALL = /[—―─━]+/g;
const DIAGRAM_CHARS = /[│┃├┣└┗┌┏┐┓┘┛┬┳┴┻┼╋╭╮╰╯]/;
const LIST_ITEM = '[^、。！？!?\\s—―─━]{1,12}';
const DASH_LIST_ENDING = new RegExp(`(?:^|(?<=[。！？!?]))\\s*${LIST_ITEM}(?:、[ \\t　]*${LIST_ITEM}){2,}[ \\t　]*[—―─━]+${END_DECORATION_RUN}(?:[。．.]|$)`, 'u');
const DASH_INSERTION = /[—―─━]{1,2}[^—―─━。\n]{1,40}[—―─━]{1,2}/;
const ATTRIBUTION_LABEL = /^(?:出典|引用元|著者|Source|Author)\s*[:：]/i;
const ATTRIBUTION_BOOK = /^[一-龥々ァ-ヴーA-Za-z .・'’-]+『[^』]+』(?:[ \t　]*(?:（[^）]*）|\([^)]*\)))*[。.]?$/;
const ATTRIBUTION_ENGLISH = /^[A-Z][A-Za-z.'’−-]*(?:[ \t]+[A-Z][A-Za-z.'’−-]*)+,[ \t]+\S/;
const NON_ROUTE_ENDINGS = ['人間', '時間', '期間', '空間', '世間', '仲間', '手間', '目線', '視線', '動線', '光線', '伏線', '生命線', '方便', '利便', '不便'];
const LINK_ATTRIBUTION = /\][ \t]*[—―─━]+/g;
/** yomiyasu shows at most this many dash findings per document; the score counts all of them. */
export const DASH_FINDING_LIMIT = 3;

const FRAGMENT_RUN = /(?:^|(?<=[。！？]))(?:[^。！？、\s「」『』]{1,4}[。！]){3,}/;
const QUOTED_SEGMENT = /「[^「」]*」|『[^『』]*』|\[[^[\]]*\]/g;

const NOT_IDIOM = '(?<!何)(?<!なん)(?<!まんざら)(?<!とん)';
const NEGATION_CONCLUSION_END = '(?:[うくぐすつぬぶむるいだた]|だけ)(?:よね|よ|ね)?';
const NEGATION_NEGATIVE_END = '(?:[な無]い|[な無]かった|ません(?:でした)?)(?:(?:の|ん)(?:だ|です|だった|でした|である|であった)|です|でした|でしょう|だろう|であろう)?(?:よね|よ|ね)?';
const NEGATION_EXTRA = new RegExp(
  `(?:[^。、]{1,15}(?:では|じゃ)ない。[^。]{0,15}|[^。、]{1,15}(?<!それ)(?<!今)(?<!いつ)(?<!誰)(?<!何)でも、[^。、]{1,15})${NOT_IDIOM}でもない。`
  + `(?![^。！？!?]{0,40}${NEGATION_NEGATIVE_END}${END_DECORATION_RUN}[。！!])[^。！？!?]{1,40}${NEGATION_CONCLUSION_END}${END_DECORATION_RUN}[。！!]`,
  'u',
);
const NEGATION_EXTRA_ALL = new RegExp(NEGATION_EXTRA.source, 'gu');
const NEGATION_JANAI = /^(?:(?:でも|しかし|つまり|ただ|ただし|けれども?|けど|だが|それでも|だから)、)?(?![い良]いじゃない、|すごいじゃない、|凄いじゃない、)[^。、]{1,15}じゃない、[^。]{1,30}(?:です|だ)(?:よ|ね|よね)?[。！!]?$/;
const NEGATION_ALSO = /ではなく、?[^。]{1,40}?(?<!どこに)(?<!誰に)(?<!だれに)(?<!何)(?<!なん)(?<!いつ)でも(ある|あります|あった|ありました)/g;
// Only tested for a match, so one character on each side is enough. Capturing whole runs made long lines quadratic.
const NEGATIVE_PARALLEL = /[^。、]ではなく、?[^。、]/;

const SHORT_MOCHIRON = /^(もちろん|勿論)、[^。！？!?、「」『』]{1,10}[。！!]$/;
const MOCHIRON_ANSWER = /^(もちろん|勿論)、(大丈夫|構いません|かまいません|いいですよ|いいよ|できます|可能です|です|だ)/;
const QUESTION_CLOSERS = '」』）)"\'*_';
const QUESTION_SUFFIXES = ['ですか', 'ますか', 'ませんか', 'でしょうか', 'だろうか', 'のか', 'ないか', 'うか', 'くか', 'ぐか', 'すか', 'つか', 'ぬか', 'ぶか', 'むか', 'るか', 'たか', 'いいか', 'よいか'];
const WH_QUESTION = /なぜ|どうして(?!も)|どのよう(?:に|な)|いつ(?!でも|も|か(?!ら))|どこ(?!でも|も|か(?!ら))|誰(?!でも|も|か(?!ら))|何(?!でも|も|か(?!ら))|どれ(?!でも|も|か(?!ら))|どの(?![^。！？!?、]{1,12}でも)/;

const CLEFT_HEAD = '^(?<head>[^。！？!?]{0,60}?(?:[るたいうくすつぬむぶぐ]|な|[んい]だ))のは、';
const CLEFT_NOUN_END = '(?:[一-龥々〆ヵヶァ-ヴーｦ-ﾟA-Za-z0-9０-９Ａ-Ｚａ-ｚ%％さ]|(?<!の)み)';
const CLEFT_COMMA_LIST_ITEM = `(?:(?!から|より)[^、，,・。！？!?「」『』（）()\\[\\]\\sをがはにでへ]){0,14}(?:${CLEFT_NOUN_END}|もの|こと|[しきれえげぎちせ]|(?<!ばか)り)`;
const CLEFT_JOINED_ITEM = `(?:(?!から|より|および)[^、，,・。！？!?「」『』（）()\\[\\]\\sをがはにでへとや]){0,14}(?:${CLEFT_NOUN_END}|もの)`;
const CLEFT_TAIL = '(?:など|の[0-9０-９一二三四五六七八九十]+[つ点])?[。！!]?$';
const CLEFT_THREE_COMMA_ITEMS = new RegExp(`${CLEFT_HEAD}${CLEFT_COMMA_LIST_ITEM}(?:[、，・]${CLEFT_COMMA_LIST_ITEM}){2,}${CLEFT_TAIL}`);
const CLEFT_JOINED_ITEMS = new RegExp(`${CLEFT_HEAD}(?<items>${CLEFT_JOINED_ITEM}(?:(?:[、，・]|と|や|および)${CLEFT_JOINED_ITEM})+)${CLEFT_TAIL}`);
const CLEFT_JOINER = /[とや]|および/g;
const CLEFT_STEM = /[一-龥々〆ヵヶ]+(?=[ぁ-ん]*$)/;
const CLEFT_STOPS = '。！？!?';

function isSingleNounPhrase(items: string, joiners: readonly RegExpExecArray[]): boolean {
  if (joiners.length !== 1 || /[、，・]/.test(items)) return false;
  const [joiner] = joiners;
  return items.slice(joiner.index + joiner[0].length).includes('の');
}

function cleftHead(sentence: string): string | null {
  if (!sentence.includes('のは、')) return null;
  const s = sentence.replace(/\s{2,}/g, 'Ｘ').replace(/\s/g, '');
  const commaItems = s.match(CLEFT_THREE_COMMA_ITEMS);
  if (commaItems) return commaItems.groups?.head ?? '';
  const joinedItems = s.match(CLEFT_JOINED_ITEMS);
  if (!joinedItems?.groups) return null;
  const items = joinedItems.groups.items;
  const joiners = [...items.matchAll(CLEFT_JOINER)];
  if (!joiners.length || isSingleNounPhrase(items, joiners)) return null;
  return joinedItems.groups.head;
}

function cleftPremise(head: string, previous: string): boolean {
  const end = questionEnd(previous);
  if (end && ('？?'.includes(previous[end - 1]) || previous.slice(0, end).endsWith('か。') || previous.slice(0, end).endsWith('か'))) return true;
  const stem = head.match(CLEFT_STEM);
  return !!stem && [...stem[0]].some((ch) => previous.includes(ch));
}

function prependUntilTwoSentenceEnds(texts: readonly string[], text: string): string {
  const stops = (s: string) => [...s].filter((ch) => CLEFT_STOPS.includes(ch)).length;
  let marks = stops(text);
  for (let i = texts.length - 1; i >= 0 && marks < 2; i--) {
    const piece = texts[i].replaceAll('__', '').replaceAll('*', '').trim();
    marks += stops(piece);
    text = piece + text;
  }
  return text;
}

function hasCleftListEnding(contexts: readonly SentenceWithNext[], lineSentences: readonly string[], ctx: LineContext): boolean {
  for (const [index, [sentence, following]] of contexts.entries()) {
    if (following && !/[。！!]$/.test(sentence)) continue;
    let head = cleftHead(sentence);
    const core = stripEndDecoration(sentence, ctx.closers ?? END_CLOSERS);
    if (head === null && core !== sentence) head = cleftHead(core);
    if (head === null || FILLERS.some(({ re }) => re.test(sentence) || re.test(core))) continue;
    const before = lineSentences.length === contexts.length ? lineSentences : contexts.map(([s]) => s);
    if (!cleftPremise(head, ctx.previous?.(before.slice(0, index).join('')) ?? '')) return true;
  }
  return false;
}

const WRITING_ACTION = /(?:書(?:きます|く|いてみます|いていきます)|(?:説明|紹介|解説)し(?:ます|ていきます)|まとめ(?:ます|る|ていきます)|お伝えし(?:ます|ていきます)|述べ(?:ます|る)|振り返(?:ります|る|っていきます)|お話し?し(?:ます|ていきます)|お届けします|話していきます)[。！？!?]?$/;
const RESIDUE_OPENER = '^(?:この記事|本記事|本稿|このブログ|ここ|以下|今回)(?:では|は)';
const RESIDUE_OPENER_RE = new RegExp(RESIDUE_OPENER);
const WRITING_STYLE = /(?:トーン|文体|口調)で|(?:専門用語|箇条書き)を\s*(?:できるだけ|なるべく)?(?:使わず|用いず|避け)|(?:AI|ＡＩ)(?:っぽさ|らしさ)(?:が出ないよう|を(?:抑え|なく|避け))|飾らない言葉で|語り口で|トーンを意識|(?<![0-9０-９])[0-9０-９]+文?字(?:程度|以内|前後)?で/;
const WRITING_LIMIT = /に(?:絞って|限定して|焦点を(?:当てて|絞って))|触れず|扱わず|立ち入らず|[はを]抜きにして/;
const SCOPE_EXCLUSION = new RegExp(`${RESIDUE_OPENER}[^。！？!?]*(?:扱いません|扱わない|触れません|触れない|省きます|省く|割愛します|省略します)[。！？!?]?$`);
const READER_SCOPE = /^(?:この|本)?(?:マニュアル|手順書|ガイド|論文|研究)(?:では|は)/;
const SCOPE_REFERENCE = /参照|ご覧|別途|付録|後述|後ほど|別の?[^。！？!?]{0,8}(?:記事|ページ|章|節|報告書?|資料|文書|ガイド)|(?:後|次|前)の(?:章|節)|第[0-9０-９一二三四五六七八九十]+章/;

const REDUNDANT_BRACKET = /（(素の出力|いわゆる|概要|詳細|感謝と設計への反映)）/;
const SUMMARY_HEADING = /^(まとめ|おわりに)$/;
const BOLD_LABEL_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\*\*[^*]+?(?:\*\*\s*[:：]|[:：]\s*\*\*)/;
const SENTENCE_ENDS = ['です', 'ます', 'でした', 'ました', 'である', 'だ', 'だろう', 'でしょう', 'ですね'];
const SENTENCE_BREAK = /(?<=[。！？!?])/;

const DO = {
  slop: '文脈上いらない比喩や大げさな飾りなら、ふだんの言葉に置き換える。文字どおりの意味なら残してよい',
  metaphor: '不自然な比喩なら、ふだんの動詞や客観的な書き方にする。文字どおりの動作や状態の変化なら残してよい',
  translated: 'ソフトウェアの話なら「バージョン」「リグレッション」など現場で定着した言い方にする。出版物の「版」や回帰テストなどの用語は残してよい',
  filler: 'ただの前置きや飾りなら削り、本題から書く。評価そのものを担うなら述語に移して残す',
  negative: '否定を外しても主張が変わらないなら肯定文にする。誤解の訂正や見方の切り替えなら残してよい',
  negation: '否定した内容を誰も主張していないなら、言い切る文だけにする。思い込みを正す否定なら一つの文にまとめて残す',
  dash: '読点や助詞、かっこでつなぐか、文を分ける。小説や随筆で書き手が文体として使っているものや引用は残してよい',
};

const warn = (line: number, rule: LintRule, message: string, suggestion: string, severity: Severity = 'warn'): LintWarning => ({ line, rule, message, suggestion, severity });

const sentencesOf = (text: string): string[] => text.split(SENTENCE_BREAK).map((s) => s.trim()).filter(Boolean);

function maskQuoted(text: string): string {
  const closing: Record<string, string> = { '「': '」', '『': '』', '[': ']' };
  const stacks: Record<string, number[]> = { '」': [], '』': [], ']': [] };
  const changes: number[] = Array.from({ length: text.length + 1 }, () => 0);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (closing[ch]) stacks[closing[ch]].push(i);
    else if (stacks[ch]?.length) {
      changes[stacks[ch].pop() as number]++;
      changes[i + 1]--;
    }
  }
  let depth = 0;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    depth += changes[i];
    out += depth ? ' ' : text[i];
  }
  return out;
}

function maskRouteDashes(text: string): string {
  const noun = (ch: string): boolean => (ch >= '一' && ch <= '龥') || (ch >= 'ァ' && ch <= 'ヴ') || 'ー々'.includes(ch);
  const out = [...text];
  for (const m of text.matchAll(DASH_RUN_ALL)) {
    const left = m.index;
    const right = left + m[0].length;
    if (right - left !== 1 || left === 0 || right === text.length || !noun(text[left - 1]) || !noun(text[right])) continue;
    let end = right;
    while (end < text.length && noun(text[end])) end++;
    const dest = text.slice(right, end);
    for (let i = 0; i < dest.length; i++) {
      if (!'間線便'.includes(dest[i])) continue;
      const head = dest.slice(0, i + 1);
      const suffix = head.endsWith('区間') ? 2 : 1;
      if (i + 1 > suffix && !NON_ROUTE_ENDINGS.some((e) => head.endsWith(e))) {
        out[left] = ' ';
        break;
      }
    }
  }
  return out.join('');
}

function isDashAttribution(text: string): boolean {
  const t = text.trim();
  if (!t || !DASH_CHARS.includes(t[0])) return false;
  const credit = t.replace(/^[—―─━ \t　]+/, '');
  return ATTRIBUTION_LABEL.test(credit) || ATTRIBUTION_BOOK.test(credit) || ATTRIBUTION_ENGLISH.test(credit);
}

function checkDash(raw: string, line: number): LintWarning[] {
  if (!DASH_RUN.test(raw)) return [];
  let text = isDashAttribution(raw) ? raw.trimStart().replace(/^[—―─━]+/, '') : raw;
  text = maskRouteDashes(maskQuoted(text.replace(LINK_ATTRIBUTION, ']'))).trim();
  const rest = text.replace(/^[—―─━ 　]+|[—―─━ 　]+$/g, '');
  if (!DASH_RUN.test(text) || DIAGRAM_CHARS.test(text) || !rest) return [];
  if ([...rest].every((ch) => /[\p{P}\p{S}\p{Z}]/u.test(ch) || DASH_CHARS.includes(ch))) return [];
  if (DASH_LIST_ENDING.test(text)) {
    return [warn(line, 'dash-list-ending', '名詞を読点で並べ、末尾をダッシュ（──）で閉じています', '何についての列挙かを述語で言い切る。述語が文脈から分からなければ、推測で補わず書き手に確かめる')];
  }
  if (DASH_INSERTION.test(text)) return [warn(line, 'dash-insertion', '補足や言い換えをダッシュで挟んでいます', DO.dash)];
  return [warn(line, 'dash-decoration', 'ダッシュ（—、―、── など）があります', DO.dash)];
}

const linkText = (raw: string): string => raw.replace(/`[^`]*`/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\]\([^)]*\)/g, ']').replace(/[*_]{1,3}/g, '');

function checkVocabulary(text: string, line: number, linesBefore: () => readonly string[] = () => []): LintWarning[] {
  const out: LintWarning[] = [];
  const words = [...SLOP_WORDS.filter((w) => text.includes(w)), ...SLOP_WORD_PATTERNS.filter(({ re }) => re.test(text)).map(({ label }) => label)];
  for (const word of words) out.push(warn(line, 'slop-word', `AI の文章に多い語「${word}」`, DO.slop));
  // Keep 「〜が壊れる」 and 「静かに壊れる」 from both hitting the same verb (same as yomiyasu).
  let kowareru: [number, number] | null = null;
  for (const { re, label, fix } of METAPHOR_VERBS) {
    if (label === SILENTLY && kowareru) {
      const [ka, kb] = kowareru;
      const m = [...text.matchAll(re)].find((x) => !(ka <= x.index && x.index + x[0].length <= kb));
      if (m) out.push(warn(line, 'metaphor-verb', `${label}：「${m[0]}」`, fix ?? DO.metaphor));
      continue;
    }
    const m = text.match(re);
    if (!m || (label === KIKU_LABEL && !kikuMetaphor(text, linesBefore))) continue;
    if (label === KOWARERU && m.index !== undefined) kowareru = [m.index, m.index + m[0].length];
    out.push(warn(line, 'metaphor-verb', `${label}：「${m[0]}」`, fix ?? DO.metaphor));
  }
  return out;
}

const questionEnd = (s: string): number => {
  let end = s.length;
  while (end && (SPACE.test(s[end - 1]) || QUESTION_CLOSERS.includes(s[end - 1]) || END_DECORATION_CHAR.test(charBefore(s, end)))) end -= charBefore(s, end).length;
  return end;
};

function lastSentence(text: string): string {
  const end = questionEnd(text);
  if (!end) return '';
  const start = Math.max(...[...'。！？!?'].map((mark) => text.lastIndexOf(mark, end - 2))) + 1;
  return text.slice(start, end);
}

function endsWithQuestion(sentence: string): boolean {
  let end = questionEnd(sentence);
  if (!end) return false;
  const explicit = '？?'.includes(sentence[end - 1]);
  if (!explicit && sentence[end - 1] === '。') end--;
  const head = sentence.slice(0, end);
  if (!explicit && (head.endsWith('いくつか') || !QUESTION_SUFFIXES.some((s) => head.endsWith(s)))) return false;
  return !WH_QUESTION.test(head);
}

export function checkLine(text: string, line: number, ctx: LineContext = {}): LintWarning[] {
  const out: LintWarning[] = [];
  const closers = ctx.closers ?? END_CLOSERS;
  if (!ctx.table) out.push(...checkDash(ctx.raw === undefined ? text : linkText(ctx.raw), line));
  const raw = (ctx.raw ?? text).trim();
  if (/[：:]$/.test(raw) && !/^:{3,}$/.test(raw) && !text.startsWith('http')) {
    out.push(warn(line, 'trailing-colon', '文末がコロン（：）です', 'ラベルと値の対応に要るか確かめ、ただの前置きなら句点（。）で終える'));
  }
  out.push(...checkVocabulary(text, line, ctx.linesBefore));
  const translated = new Map<string, string[]>();
  for (const { re, label } of TRANSLATED_TERMS) {
    const m = re.exec(text);
    if (m) translated.set(label, [...(translated.get(label) ?? []), m[0]]);
  }
  for (const [label, matched] of translated) {
    out.push({ ...warn(line, 'translated-term', `英語の直訳${label}`, DO.translated), words: matched });
  }
  const sentences = sentencesOf(text);
  const contexts = ctx.contexts ?? sentencesOf(maskQuoted(text)).map((s, i, all) => [s, all[i + 1] ?? ''] as const);
  let cores: string[] | null = null;
  let contextCores: string[] | null = null;
  for (const { re, endAnchored, label, keep } of FILLERS) {
    let candidates: readonly string[] = sentences;
    if (re === OVERSTATEMENT) candidates = contextCores ??= withUndecorated(contexts.map(([s]) => s), closers);
    else if (endAnchored) candidates = cores ??= withUndecorated(sentences, closers);
    if (candidates.some((s) => re.test(s))) out.push(warn(line, 'filler', label, keep ? `${DO.filler}。${keep}` : DO.filler));
  }
  for (const { re, rule, message, suggestion } of INFO_SENTENCES) {
    if (sentences.some((s) => re.test(s))) out.push(warn(line, rule, message, suggestion, 'info'));
  }
  if (ctx.residue) {
    out.push(warn(line, 'instruction-residue', 'AI への指示が本文に残る形（書き方や除外の予告）です', '書き方や除外の指示を述べる文を削る。読者のための範囲、前提、参照先、用語の定義なら残す', 'info'));
  }
  if (text.includes('もちろん、') || text.includes('勿論、')) {
    const i = sentences.findIndex((s, k) => (SHORT_MOCHIRON.test(s) || SHORT_MOCHIRON.test(stripEndDecoration(s, closers)))
      && !MOCHIRON_ANSWER.test(s) && !endsWithQuestion(k ? sentences[k - 1] : lastSentence(ctx.before ?? '')));
    if (i !== -1) {
      out.push(warn(line, 'short-mochiron', '文頭の「もちろん、」のあとに数語だけの短い文が続いています', '先回りして認めるだけなら「もちろん、」を外す。別の語で補ったり理由を足したりしない。問いへの答えや前提の確認なら残す', 'info'));
    }
  }
  if ((text.match(/[。！]/g)?.length ?? 0) >= 3 && FRAGMENT_RUN.test(text.replace(QUOTED_SEGMENT, '「」'))) {
    out.push(warn(line, 'fragment-run', '評価の語だけの短い文が 3 つ以上続いています（「効く。重い。安い。」など）', '何がどうなのかが分かるなら、対象と評価を述語までつなぐ。分からなければ原文を残して書き手に確かめる。書き手が意図した表現なら残してよい', 'info'));
  }
  const cleftText = ctx.cleft?.text ?? text;
  if (cleftText.includes('のは、') && !ctx.table && hasCleftListEnding(ctx.cleft?.contexts ?? contexts, sentencesOf(cleftText), ctx)) {
    out.push(warn(line, 'cleft-list-ending', '「〜のは、」のあとに名詞を並べ、述語を書かずに終えています（「〜で変わったのは、A、B、C。」）', '何が変わったかなどの前提が直前の文や見出しになければ、「のは」の前の動詞を述語に戻し、「〜では、A、B、Cが変わった。」のように述語まで書く。前提が直前にある場合や、見出しや結びで書き手が強調として選んだ形なら残してよい', 'info'));
  }
  const negations = text.split('ではなく').length - 1;
  if (negations && negations === [...text.matchAll(NEGATION_ALSO)].length) return out;
  if (NEGATIVE_PARALLEL.test(text)) {
    out.push(warn(line, 'negative-parallel', '「AではなくB」の構文です', DO.negative, 'info'));
  } else if (ctx.extraNegation || (text.includes('でもない。') && NEGATION_EXTRA.test(text))
    || (text.includes('じゃない、') && withUndecorated(sentences, closers).some((s) => NEGATION_JANAI.test(s)))) {
    out.push(warn(line, 'negative-parallel', '否定を重ねてから言い切る構文です（「AでもBでもない。Cだ。」「Aじゃない、Bです。」）', DO.negation, 'info'));
  }
  return out;
}

type UnitInfo = Pick<LineContext, 'extraNegation' | 'residue' | 'closers' | 'contexts' | 'previous' | 'cleft'>;

/**
 * What the lines of a unit (a paragraph, or one list item) need from each other. `previousBlock` holds the lines of the
 * paragraph, list item or heading right before the unit, or is empty when something else (a table, code) comes between.
 */
export function unitContext(lines: readonly UnitLine[], previousBlock: readonly string[] = []): Map<number, UnitInfo> {
  const out = new Map<number, UnitInfo>();
  const update = (line: number, info: UnitInfo) => out.set(line, { ...out.get(line), ...info });
  const joined = lines.map((l) => l.text).join('');
  if (joined.includes('でもない。')) {
    const offsets: number[] = [];
    let pos = 0;
    for (const l of lines) {
      offsets.push(pos);
      pos += l.text.length;
    }
    for (const m of joined.matchAll(NEGATION_EXTRA_ALL)) update(lines[offsets.findLastIndex((o) => o <= m.index)].line, { extraNegation: true });
  }
  const closers = endClosers(lines.map((l) => l.text));
  const contexts = sentenceContexts(lines.map((l) => l.text));
  const cleft = lines.some((l) => l.cleft !== undefined) ? sentenceContexts(lines.map((l) => l.cleft ?? l.text)) : null;
  lines.forEach((l, i) => {
    const previous = (before: string): string => {
      const text = prependUntilTwoSentenceEnds(lines.slice(0, i).map((x) => x.text), before);
      const end = Math.max(...[...CLEFT_STOPS].map((mark) => text.lastIndexOf(mark)));
      if (end >= 0) return lastSentence(text.slice(0, end + 1));
      return previousBlock.length ? lastSentence(prependUntilTwoSentenceEnds(previousBlock, '')) : '';
    };
    update(l.line, { closers: closers[i], contexts: contexts[i], previous });
    if (cleft && l.cleft !== undefined) update(l.line, { cleft: { text: l.cleft, contexts: cleft[i] } });
    for (const [s, following] of contexts[i]) {
      if (hasInstructionResidue(s, following) || hasInstructionResidueUndecorated(s, following, closers[i])) update(l.line, { residue: true });
    }
  });
  return out;
}

function sentenceContexts(texts: readonly string[]): SentenceWithNext[][] {
  const masked = maskQuoted(texts.join('\n'));
  let offset = 0;
  const perLine = texts.map((t) => {
    const part = masked.slice(offset, offset + t.length);
    offset += t.length + 1;
    return sentencesOf(part);
  });
  const flat = perLine.flat();
  let k = 0;
  return perLine.map((sentences) => sentences.map((s) => [s, flat[++k] ?? '']));
}

function hasInstructionResidue(sentence: string, following: string): boolean {
  const writing = sentence.match(WRITING_ACTION);
  if (writing && (writing[0].includes('ます') || RESIDUE_OPENER_RE.test(sentence)) && WRITING_STYLE.test(sentence)) return true;
  if (!(SCOPE_EXCLUSION.test(sentence) || (writing && WRITING_LIMIT.test(sentence)))) return false;
  return !(READER_SCOPE.test(sentence) || SCOPE_REFERENCE.test(sentence) || SCOPE_REFERENCE.test(following));
}

function hasInstructionResidueUndecorated(sentence: string, following: string, closers: string): boolean {
  const core = stripEndDecoration(sentence, closers);
  if (core !== sentence && hasInstructionResidue(core, following)) return true;
  const pieces = decorationBreaks(sentence);
  return !!pieces?.some((piece, i) => hasInstructionResidue(stripEndDecoration(piece, closers), pieces[i + 1] ?? following));
}

export const isBoldLabelItem = (raw: string): boolean => BOLD_LABEL_ITEM.test(raw);

// Emoji (every line, including headings and tables).
export function checkEmoji(raw: string, line: number): LintWarning[] {
  const found = emojiMatches(raw);
  return found.length ? [warn(line, 'emoji', `絵文字（${found.slice(0, 3).join(' ')}）があります`, '飾りを外し、言葉で書く')] : [];
}

export function checkHeading(text: string, line: number, linesBefore?: () => readonly string[]): LintWarning[] {
  const plain = text.replace(/^\s*#{1,6}\s*/, '').replace(/`[^`]*`/g, '').replace(/[*_]{1,3}/g, '').trim();
  const out = checkDash(plain, line);
  if (/とは[：:]/.test(plain)) {
    out.push(warn(line, 'heading-colon', '見出しが「Xとは：Y」の形です', 'コロンのあとの語句を落とさず、「Xの仕組みと使い方」のような名詞句にする'));
  }
  if (SUMMARY_HEADING.test(plain) || SUMMARY_HEADING.test(stripEndDecoration(plain))) {
    out.push(warn(line, 'summary-heading', '短い文書に「まとめ」「おわりに」の見出しがあります', '本文の繰り返しなら削る。新しい情報や結論の絞り込み、数値を担うなら残す', 'info'));
  }
  if (REDUNDANT_BRACKET.test(plain)) out.push(warn(line, 'redundant-bracket', '見出しに情報の増えない補足のかっこがあります', 'かっこを削る'));
  out.push(...checkVocabulary(plain, line, linesBefore));
  return out;
}

export function checkSentenceEnds(sentences: readonly Sentence[]): LintWarning[] {
  const out: LintWarning[] = [];
  let prev: Sentence | null = null;
  let prevEnd: string | null = null;
  let count = 1;
  for (const s of splitDecorationBreaks(sentences)) {
    const end = endKind(s.text.replace(/[。！？\s]+$/, ''));
    if (end && end === prevEnd && prev?.group === s.group) {
      count++;
      if (count === 3) out.push(warn(s.line, 'sentence-end-repeat', `文末の「${end}」が 3 回以上続いています`, '読みにくくなっていないか確かめ、文末の形を変える。自然な説明や文体なら残してよい'));
    } else {
      count = 1;
    }
    prev = s;
    prevEnd = end;
  }
  return out;
}

// Determines the sentence-ending kind, checking in the same order as yomiyasu.
function endKind(s: string): string | null {
  const core = stripEndDecoration(s);
  const clean = core === s ? s : core.replace(/[。！？\s]+$/, '');
  return SENTENCE_ENDS.find((e) => clean.endsWith(e)) ?? null;
}

const BREAK_LOOKBACK_CHARS = 8;
const MIN_CHARS_AROUND_BREAK = 4;

function splitDecorationBreaks(sentences: readonly Sentence[]): readonly Sentence[] {
  if (!sentences.some((s) => END_DECORATION_CHAR.test(s.text))) return sentences;
  return sentences.flatMap((s) => {
    const pieces = decorationBreaks(s.text);
    if (!pieces) return [s];
    const chars = Array.from(s.text);
    const textEnd = Array.from(s.text.trimEnd()).length;
    const cuts: number[] = [];
    let position = 0;
    let start = 0;
    for (const piece of pieces.slice(0, -1)) {
      position += Array.from(piece).length;
      if (chars.slice(Math.max(start, position - BREAK_LOOKBACK_CHARS), position).join('').trim().length >= MIN_CHARS_AROUND_BREAK
        && textEnd - position >= MIN_CHARS_AROUND_BREAK) {
        cuts.push(position);
        start = position;
      }
    }
    return [0, ...cuts].map((from, i) => ({ ...s, text: chars.slice(from, cuts[i] ?? chars.length).join('').trim() }));
  });
}

// Bold and list frequency. Only checked when the body text exceeds 300 characters.
export function checkMetrics({ chars, lines, listLines, bold }: TextMetrics, line = 1): LintWarning[] {
  const out: LintWarning[] = [];
  if (chars <= 300) return out;
  const perThousand = Math.round((bold / chars) * 1000 * 100) / 100;
  const ratio = lines ? listLines / lines : 0;
  if (perThousand > 3.0) {
    out.push(warn(line, 'excess-bold', `太字が多すぎます（1,000 字あたり ${perThousand} 個。目安は 2.0 以下）`, '強調の役割を確かめ、いらない太字だけを外す'));
  }
  if (ratio > 0.25) {
    out.push(warn(line, 'excess-list', `箇条書きの行が多すぎます（${Math.round(ratio * 1000) / 10}%。目安は 15% 以下）`, '項目の役割を確かめ、考えや論理の流れは地の文で書く'));
  }
  return out;
}

export function documentChecks(warnings: readonly LintWarning[], metrics: TextMetrics, boldLabelLines: readonly number[]): { warnings: LintWarning[]; dashHits: number } {
  let dashHits = 0;
  const out = warnings.filter((w) => {
    if (w.rule === 'summary-heading') return metrics.chars < 2000;
    if (!DASH_RULES.has(w.rule)) return true;
    return ++dashHits <= DASH_FINDING_LIMIT;
  });
  const negations = [...new Set(out.filter((w) => w.rule === 'negative-parallel').map((w) => w.line))];
  if (negations.length >= 3) {
    out.push(warn(negations[2], 'negative-parallel-density', `否定の対比（「AではなくB」など）が文書に ${negations.length} か所あります（行 ${negations.slice(0, 5).join(', ')}）`, '1 か所ずつ役割を確かめ、言い切れば足りる所だけを肯定文にする', 'info'));
  }
  if (boldLabelLines.length >= 3) {
    out.push(warn(boldLabelLines[0], 'bold-label-list', `太字の見出し語とコロンで始まる箇条書きが ${boldLabelLines.length} 行あります（行 ${boldLabelLines.slice(0, 5).join(', ')}）`, '値が日時や数値などの短い事実なら残す。見出し語が抽象的で値が一文の説明なら、地の文にするか太字とコロンを外す', 'info'));
  }
  return { warnings: out, dashHits };
}

const DASH_RULES: ReadonlySet<LintRule> = new Set(['dash-decoration', 'dash-insertion', 'dash-list-ending']);
// Rules that yomiyasu adds after 2.2.0 and leaves out of the score.
const UNSCORED_RULES: ReadonlySet<LintRule> = new Set([
  'calque', 'metaphor-label', 'katakana-term', 'thin-evaluation', 'say-hedge', 'copy-comma-noun', 'bare-verb-chain',
  'renyo-noun', 'ai-phrase',
]);
const DOCUMENT_WEIGHTS: Partial<Record<LintRule, number>> = { 'excess-bold': 2, 'excess-list': 2, 'bold-label-list': 1 };
const SEVERITY_WEIGHTS: Record<Severity, number> = { error: 3, warn: 2, info: 1 };

export function aiScore(warnings: readonly Pick<LintWarning, 'rule' | 'severity'>[], proseChars = 0, dashHits = 0): number {
  const found = warnings.filter((w) => w.severity && !UNSCORED_RULES.has(w.rule));
  if (!found.length) return 100;
  let lineWeight = 0;
  let docWeight = 0;
  for (const w of found) {
    const doc = DOCUMENT_WEIGHTS[w.rule];
    if (doc !== undefined) docWeight += doc;
    else if (w.rule !== 'negative-parallel-density' && w.severity) lineWeight += SEVERITY_WEIGHTS[w.severity];
  }
  lineWeight += Math.max(0, dashHits - found.filter((w) => DASH_RULES.has(w.rule)).length) * SEVERITY_WEIGHTS.warn;
  const m = Math.max(proseChars, 1000);
  const num = 100 * 40 * m;
  const den = (40 + docWeight) * m + 1000 * lineWeight;
  return Math.max(1, Math.min(99, Math.floor((2 * num + den) / (2 * den))));
}


// Warnings are printed on one line, so newlines inside multi-line bold are shown as ↵.
const oneLine = (s: string): string => s.replace(/\n/g, '↵');

export function checkBold(text: string, startLine: number): LintWarning[] {
  return boldProblems(text, { startLine, skipFrontmatter: false }).map((p) => warn(
    p.line, 'bold-not-rendered', `太字の印（**）が記号に接していて、太字にならず ** がそのまま表示されます：「${oneLine(p.found)}」`,
    p.suggest ? `${p.how}：「${oneLine(p.suggest)}」` : p.how, 'error',
  ));
}
