// pause_comma, ported from scripts/yomiyasu_lint.py in yomiyasu (https://github.com/nanaism/yomiyasu) v3.4.1.
// Changes for explain:
// - explain has no document type, so pause_comma runs as with no type (short objects 「〜を、」 included).
//   slide_comma, which yomiyasu applies only to the type slides, is not ported.
// - The visible text of a line is rebuilt here from its source: list and quote markers, inline code, link destinations,
//   images, HTML tags, autolinks, bare URLs and ~~strikethrough~~ become spaces. Code spans do not cross lines.
// - Quote lines (video narration) are checked like paragraphs. Table rows are not checked.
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

import type { LintWarning } from './yomiyasu.ts';
import type { ProseRow } from './yomiyasu-extra.ts';

const CONTAINER_MARKER = /(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/y;
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\p{Cc} ]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*>)/uy;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|[^ \t"'=<>`]+))?)*[ \t]*\/?>|<!--.*?-->/y;
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<>]+/y;
const STRIKE = /~~[^~]*~~/g;
const ASCII_PUNCT = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

// The length of the list and quote markers at the start of a line (yomiyasu's container prefix).
function containerPrefix(raw: string): number {
  let pos = 0;
  for (;;) {
    let at = pos;
    while (at < raw.length && at - pos < 3 && raw[at] === ' ') at++;
    if (raw[at] === '>') {
      pos = at + 1;
      if (raw[pos] === ' ' || raw[pos] === '\t') pos++;
      continue;
    }
    CONTAINER_MARKER.lastIndex = at;
    const m = CONTAINER_MARKER.exec(raw);
    if (!m) return pos;
    pos = at + m[0].length;
  }
}

function linkEnd(text: string, open: number): number {
  let pos = open + 1;
  let depth = 0;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '\\') pos++;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      if (!depth) return pos + 1;
      depth--;
    } else if (ch === '<' || ch === '>') return -1;
    pos++;
  }
  return -1;
}

/** The line as yomiyasu's prose checks see it: markup that is not prose becomes spaces, so positions stay those of the source. */
function visibleLine(raw: string): string {
  const chars = raw.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) chars[k] = ' ';
  };
  blank(0, containerPrefix(raw));
  const brackets: number[] = [];
  let pos = 0;
  while (pos < raw.length) {
    const ch = raw[pos];
    if (ch === '\\' && pos + 1 < raw.length && ASCII_PUNCT.includes(raw[pos + 1])) {
      pos += 2;
      continue;
    }
    if (ch === '`') {
      let end = pos;
      while (raw[end] === '`') end++;
      const fence = raw.slice(pos, end);
      let close = raw.indexOf(fence, end);
      while (close >= 0 && raw[close + fence.length] === '`') {
        let next = close;
        while (raw[next] === '`') next++;
        close = raw.indexOf(fence, next);
      }
      if (close >= 0) {
        blank(pos, close + fence.length);
        pos = close + fence.length;
      } else pos = end;
      continue;
    }
    if (ch === '<') {
      AUTOLINK.lastIndex = pos;
      HTML_TAG.lastIndex = pos;
      const m = AUTOLINK.exec(raw) ?? HTML_TAG.exec(raw);
      if (m) {
        blank(pos, pos + m[0].length);
        pos += m[0].length;
        continue;
      }
    }
    if (ch === '[') brackets.push(pos);
    else if (ch === ']' && brackets.length) {
      const open = brackets.pop() as number;
      if (raw[pos + 1] === '(') {
        const end = linkEnd(raw, pos + 1);
        if (end >= 0) {
          blank(open > 0 && raw[open - 1] === '!' ? open - 1 : pos + 1, end);
          pos = end;
          continue;
        }
      }
    }
    if (ch === 'h' || ch === 'w') {
      BARE_URL.lastIndex = pos;
      const m = BARE_URL.exec(raw);
      if (m && (ch === 'h' || pos === 0 || /[\s*_~(]/.test(raw[pos - 1]))) {
        let end = pos + m[0].length;
        while (end > pos && '?!.,:*_~'.includes(raw[end - 1])) end--;
        let excess = (raw.slice(pos, end).match(/\)/g)?.length ?? 0) - (raw.slice(pos, end).match(/\(/g)?.length ?? 0);
        while (excess > 0 && raw[end - 1] === ')') {
          end--;
          excess--;
        }
        blank(pos, end);
        pos = end;
        continue;
      }
    }
    pos++;
  }
  for (const m of raw.matchAll(STRIKE)) blank(m.index, m.index + m[0].length);
  return chars.join('');
}

// Short subject and topic commas. The checks run in the order a to t; a matching exception keeps the comma.
const KANJI = '一-龥々〆ヵヶ';
const PAUSE_WORD = new RegExp(`[${KANJI}ぁ-んァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ]`);
const OPEN = new Set('「『（(“【［[');
const CLOSE = new Set('」』）)”】］]');
const BOUNDARY = new Set('、，,。！？!?：:');
const SENTENCE_END = new Set('。！？!?');
const COMMAS = new Set('、，,');
const LEAD_SYMBOLS = ' \t　・※•●○◆◇■□▶▷→＊*-';
const NOT_LEAD = (ch: string) => !LEAD_SYMBOLS.includes(ch) && !OPEN.has(ch);
const CHECKBOX = /^\[[ xX]\]\s*/;

const COMPOUND = [
  'においては', 'にとっては', 'については', 'に対しては', 'によっては', 'についても', 'においても', 'にとっても', 'に対しても',
  'としては', 'としても', 'からは', 'までは', 'よりは', 'からも', 'までも',
  'へは', 'とは', 'では', 'には', 'にも', 'でも', 'とも', 'へも', 'ても',
].sort((a, b) => b.length - a.length);
const CHUNKS = [...COMPOUND, 'は', 'が', 'も'];
const CONNECTIVE_CHUNKS = new Set(['でも', 'ても', 'とも', 'としても', 'によっては', 'とは']);
const CONNECTIVE = new Set([
  'それでは', 'これでは', 'では', 'しかも', 'けれども', 'それでも', 'それにしても', 'とはいえ',
  'ただ', 'もっとも', 'それとも', 'そもそも', 'つきましては', '少なくとも', 'そのためには',
  '今でも', 'なかでも', '中でも', 'それには', 'まずは', '最後には', 'さらには', 'ひいては', 'ついては',
  'このたびは', 'この度は', '平素は', '日頃は', '日ごろは', '先日は', '昨日は', '本日は', '今回も',
  '実は', '要は',
  'ところが', 'あるいは', 'または', 'もしくは', 'というのも', 'じつは', 'ときには', '時には', 'こんにちは', 'こんばんは',
]);
const CONNECTIVE_END = /的には$|的にも$/;
const OPENERS_REPORTED_BY_OTHER_RULES = /^(?:本記事では|ポイントは|(?:まず|ここで)?(?:重要|大切|大事)なのは|避けたいのは)$/;

const GA_CONJ_END = /(?:です|ます|でした|ました|ません|ませんでした|だ|だった|である|であった|た|る|い|ない|なかった|う|く|ぐ|す|つ|ぬ|ぶ|む|よう|たい|らしい|ん|ある|いる|した|する|れる|せる|ている|ていた|ておく|けれど)$/;
const GA_NOUN_HIRA = /(?:さん|さま|様|くん|ちゃん|こと|もの|とき|ところ|ほう|ため|の|さ|たち|ら|など|だけ|まで|ばかり|くらい|ぐらい|ほど|こそ|もと|うち|あと|まえ|わけ|はず|よう|みんな|それ|これ|あれ|どれ|ここ|そこ|どこ|誰|僕|私)$/;
const GA_KANA_BEFORE = /[ぁ-ん]$/;
const GA_VERB_AFTER = /[らりるれろっ]/y;
const NOUNISH_END = new RegExp(`[${KANJI}ァ-ヴーｦ-ﾟA-Za-z0-9０-９Ａ-Ｚａ-ｚ」』）)\\]>%％]$`);

const VERB_ATTR = '(?:[るたうくすつぬむぶぐ]|ない|ている|ていた|された|される|できる|した|する|った|んだ|いた|えた|れた|せた|きた|だった|ような)';
const CLAUSE_IN = new RegExp(`(?<=[${KANJI}ぁ-んァ-ヴー])${VERB_ATTR}(?=[${KANJI}ァ-ヴーｦ-ﾟA-Za-z0-9０-９Ａ-Ｚａ-ｚ【「『（(［\\[]|の|こと|もの|とき|ところ|ほう)`);
const OKURI_NOUN = /(?:問い合わせ|打ち合わせ|取り消し|申し込み|引き渡し|割り当て|振り込み|書き込み|読み込み|受け付け|立ち上げ|切り替え|切り出し|入れ替え|洗い出し|聞き取り|見積もり|取り込み|呼び出し|払い戻し|組み合わせ|貸し出し|締め|売り場|手当て|付け直し|使い方|考え方|進め方|書き方|作り)/g;
const CLEFT = new RegExp(`${VERB_ATTR}(?:の|こと)$|(?:かった|しい|たい|ない|な|だった)の$`);
const FRAME = new RegExp(`${VERB_ATTR}(?:場合|とき|時|際|ころ|あと|後|うち|ため|上|うえ|前|間|限り|範囲|以上|あいだ|のち|直前|直後|最中|途中|以降|以前|前後)(?:に|で)?$|(?:場合|とき|際)(?:に|で)?$|${VERB_ATTR}$`);
const FRAME_CHUNKS = new Set(['は', 'も', 'には', 'では', 'からは', 'までは']);
const PERSON = /(?:僕|ぼく|私|わたし|わたくし|俺|おれ|あたし|自分|彼女|彼|我々|われわれ|あなた|君|きみ)(?:たち|ら|達)?$|(?:の人|人たち|人々)$/;
const DEMONSTRATIVE = /^(?:それ|これ|あれ|そこ|ここ|あそこ|こちら|そちら|どれ|どこ)$/;
const FIXED_SUBJ = /(?:必要|こと|可能性|恐れ|おそれ|余地)$/;
const FIXED_PRED = /^(?:あ|な|でき|大き|高)/;
const NOMINAL_END = new RegExp(`(?:こと|もの)$|${VERB_ATTR}の$`);
const LETTER_ADDRESS = /(?<!客)(?:様|さま|各位)$/;
const LETTER_GREETING = /(?:ますます|益々|いよいよ|一層)/y;
const ITEM_START = /^\s*(?:[-*+•]|\d+[.)．])\s/;
const LABEL_LINE = /^[^、，,]{0,12}$(?<![ぁ-ん。！？!?」』）)])/;
const TE_NOT_VERB = [
  'について', 'によって', 'として', 'に関して', 'に対して', 'を通して', 'にとって', 'につれて', 'において',
  'にあたって', 'に当たって', 'に際して', 'をめぐって', 'を巡って', 'に沿って', 'にわたって', 'に先立って',
  'そして', 'さて', 'すべて', '全て', 'かつて', 'やがて', '改めて', 'あらためて', '初めて', 'はじめて', '決して',
  'けっして', '大して', 'たいして', '極めて', 'きわめて', 'あえて', '敢えて', 'かえって', '却って', '至って',
  '総じて', '概して', 'がいして', 'おしなべて', '強いて', '果たして', 'はたして', '従って', 'したがって',
  'よって', '次いで', 'ついで', '併せて', 'あわせて', '合わせて', '続いて', '揃って', 'そろって', 'あて', '宛て',
  'めがけて', '目がけて', 'を通じて', 'に応じて', 'に基づいて', 'に基いて', 'に加えて', 'に向けて', 'を受けて',
  'をもって', 'に従って', 'を含めて', 'に限って', 'にかけて', 'に比べて', 'に伴って', 'を除いて', 'を経て',
  'にて', 'せいで', 'くらいで', 'ぐらいで',
];
const TE = '(?:(?<=[っいしきぎちにびみりえけげせぜてねべめれ])て|(?<=[見出寝着似煮経])て|(?<=[んい])で)'
  + TE_NOT_VERB.map((w) => `(?<!${w})`).join('')
  + '(?!い[るたなま]|る|き[たてま]|お[りくいき]|あ[るりげ]|は|も)';
const NO_STOP = '[^、，,。！？!?]';
const TE_CLAUSE = `${NO_STOP}{1,8}?${TE}`;
const MODIFIED_NOUN = `${VERB_ATTR}[${KANJI}ァ-ヴー]{1,8}`;
const CASE_PARTICLE = '(?:に|へ|と|から|より|を)';
const TE_ATTR_OBJECT = new RegExp(`${TE_CLAUSE}${NO_STOP}{1,10}?${MODIFIED_NOUN}を`, 'y');
const OBJECT_ATTACH = new RegExp(`(?:${TE_CLAUSE})?${NO_STOP}{0,10}?${MODIFIED_NOUN}${CASE_PARTICLE}`, 'y');
const OBJECT_MAX = 6;
const OBJECT_LIST_ITEM = 8;
const OBJECT_QUESTION = new Set(['何', '誰', '何か', '誰か', '何事', '何もの']);
const OBJECT_NOUN = new RegExp(`^(?:この|その|あの|どの)?[${KANJI}ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ・]+(?:の[${KANJI}ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ]+)?$`);
const LATER_MO = new RegExp(`(?<!最)[${KANJI}ァ-ヴーA-Za-z0-9）」』]も(?!の)`);
const NOUN_PAIR = new RegExp(`[${KANJI}ァ-ヴーA-Za-z0-9さみ](と|や)[${KANJI}ァ-ヴーA-Za-z0-9]`);

const MAX_LEN = 20;
const LIST_ITEM_MAX = 18;
const SHORT_CLAUSE = 10;
const CLAUSE_TOPIC = 14;
const SHORT_FRAME = 7;
const NEAR_SUBJECT = 12;
const AFTER_MAX = 84;
const FRAME_NOTE_CHUNKS = new Set(['では', 'には']);
const FRAME_NOTE_MIN = 20;

type Hit = [index: number, chunk: string, phrase: string];

function lstrip(s: string, chars: string): string {
  let i = 0;
  while (i < s.length && chars.includes(s[i])) i++;
  return s.slice(i);
}

const nonSpaceLength = (s: string): number => s.replace(/\s/g, '').length;

function chunkAt(t: string, i: number): [chunk: string, start: number] {
  for (const comp of COMPOUND) {
    const st = i + 1 - comp.length;
    if (st < 0 || !t.startsWith(comp, st)) continue;
    // At the start of the text the previous character is empty, which yomiyasu counts as a match ("" in "...").
    const prev = st > 0 ? t[st - 1] : '';
    if (comp.startsWith('と') && (!prev || 'こひもあ'.includes(prev))) continue;
    if ((comp === 'では' || comp === 'でも') && (!prev || prev === 'ん')) continue;
    if (comp.startsWith('に') && (!prev || prev === 'な')) continue;
    return [comp, st];
  }
  return [t[i], i];
}

function hasNearbySubject(after: string, window = 60): boolean {
  const parts = after.split(/(、|。)/);
  let text = '';
  for (let k = 0; k < parts.length; k += 2) {
    const seg = parts[k];
    text += seg;
    const item = seg.length <= LIST_ITEM_MAX && !/[ぁ-ん]{2,}$/.test(seg) && !/[をにでへとがはも]$/.test(seg)
      && !seg.includes('を') && parts[k + 1] === '、';
    if (!item) break;
    text += '、';
  }
  for (const m of text.slice(0, window).matchAll(/が|は/g)) {
    const before = text.slice(0, m.index);
    if (!before || before.endsWith('、')) continue;
    const end = m.index + 1;
    if (m[0] === 'が') {
      if (GA_CONJ_END.test(before) && !GA_NOUN_HIRA.test(before)) continue;
      if (FIXED_SUBJ.test(before) && FIXED_PRED.test(text.slice(end))) continue;
      GA_VERB_AFTER.lastIndex = end;
      if (GA_KANA_BEFORE.test(before) && !GA_NOUN_HIRA.test(before) && GA_VERB_AFTER.test(text)) continue;
    }
    const nominal = NOMINAL_END.test(before);
    if (m[0] === 'は' && !nominal && /(?:で|に|と|て|から|まで|へ|より|だけ|ので)$/.test(before)) continue;
    if ('をにへとのやか'.includes(before.at(-1) as string) && !nominal) continue;
    return true;
  }
  return false;
}

function quoteBlocks(phrase: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of phrase) {
    if (OPEN.has(ch)) {
      depth++;
      if (depth === 1) {
        cur = '';
        continue;
      }
    }
    if (CLOSE.has(ch) && depth > 0) {
      depth--;
      if (depth === 0) {
        out.push(cur);
        continue;
      }
    }
    if (depth > 0) cur += ch;
  }
  return out;
}

interface Context {
  depth: number[];
  phraseStartAt: number[];
  sentenceIds: number[];
  spans: [number, number][];
  nonLeadCountBefore: number[];
}

function context(t: string): Context {
  const depth: number[] = [];
  const phraseStartAt = [0];
  const sentenceIds: number[] = [];
  const spans: [number, number][] = [];
  const nonLeadCountBefore = [0];
  let d = 0;
  let boundary = 0;
  let sentenceStart = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (OPEN.has(ch)) d++;
    depth.push(d);
    sentenceIds.push(spans.length);
    if (d === 0) {
      if (BOUNDARY.has(ch)) boundary = i + 1;
      if (SENTENCE_END.has(ch)) {
        spans.push([sentenceStart, i]);
        sentenceStart = i + 1;
      }
    }
    phraseStartAt.push(boundary);
    nonLeadCountBefore.push(nonLeadCountBefore[i] + (NOT_LEAD(ch) ? 1 : 0));
    if (CLOSE.has(ch) && d > 0) d--;
  }
  spans.push([sentenceStart, t.length]);
  return { depth, phraseStartAt, sentenceIds, spans, nonLeadCountBefore };
}

function phraseEnd(t: string, k: number, depth: readonly number[]): number {
  while (k < t.length && !(depth[k] === 0 && BOUNDARY.has(t[k]))) k++;
  return k;
}

const unquote = (t: string, depth: readonly number[]): string => Array.from(t, (ch, i) => (depth[i] ? '〇' : ch)).join('');

function headHits(t: string): Hit[] {
  if (!t.includes('は、') && !t.includes('が、') && !t.includes('も、')) return [];
  const { depth, phraseStartAt, sentenceIds, spans, nonLeadCountBefore } = context(t);
  const positions: number[] = [];
  for (let i = t.indexOf('、', 1); i >= 0; i = t.indexOf('、', i + 1)) if ('はがも'.includes(t[i - 1])) positions.push(i - 1);
  const chunkCommaCountsBySentence = spans.map(() => new Map<string, number>());
  for (const i of positions) {
    if (depth[i] > 0) continue;
    if (t[i] === 'が') {
      const pre = t.slice(Math.max(0, i - 8), i);
      if (GA_CONJ_END.test(pre) && !(GA_NOUN_HIRA.test(pre) || NOUNISH_END.test(pre))) continue;
    }
    const inSentence = chunkCommaCountsBySentence[sentenceIds[i]];
    for (const chunk of CHUNKS) {
      const st = i + 1 - chunk.length;
      if (st >= 0 && t.startsWith(chunk, st)) inSentence.set(chunk, (inSentence.get(chunk) ?? 0) + 1);
    }
  }
  const hits: Hit[] = [];
  let unquoted: string | null = null;
  for (const i of positions) {
    // a: inside a quote. b: the longest chunk. c: connectives and concessions.
    if (depth[i] > 0) continue;
    const [chunk, cstart] = chunkAt(t, i);
    if (CONNECTIVE_CHUNKS.has(chunk)) continue;
    // d: list symbols and check boxes at the start of the phrase.
    const j = phraseStartAt[cstart];
    const phrase = lstrip(lstrip(t.slice(j, cstart), LEAD_SYMBOLS).replace(CHECKBOX, ''), LEAD_SYMBOLS);
    if (!phrase || !PAUSE_WORD.test(phrase)) continue;
    // e: a phrase that continues a quote. f: the contrastive 「が」. g: te-form.
    if (CLOSE.has(phrase[0]) || (phrase[0] === 'と' && j >= 1 && COMMAS.has(t[j - 1]))) continue;
    if (chunk === 'が' && GA_CONJ_END.test(phrase) && !(GA_NOUN_HIRA.test(phrase) || NOUNISH_END.test(phrase))) continue;
    if ((chunk === 'は' || chunk === 'も') && /(?:て|で)$/.test(phrase)) continue;
    if (chunk === 'も' && /(?:けれど|しか|それで|それに|ど)$/.test(phrase)) continue;
    // h: connectives and set phrases. i: openers other rules report.
    const [sstart, send] = spans[sentenceIds[i]];
    const atStart = nonLeadCountBefore[j] === nonLeadCountBefore[sstart];
    const whole = phrase + chunk;
    if (CONNECTIVE.has(whole) || CONNECTIVE_END.test(whole)) continue;
    if (atStart && OPENERS_REPORTED_BY_OTHER_RULES.test(whole)) continue;
    LETTER_GREETING.lastIndex = i + 2;
    if (chunk === 'には' && LETTER_ADDRESS.test(phrase) && LETTER_GREETING.test(t)) continue;
    // j: a subject holding a quote. k: phrases over 20 characters without spaces.
    if (/[」』”）)]と/.test(phrase)) continue;
    if (quoteBlocks(phrase).some((inner) => /[、。！？!?]/.test(inner) || inner.length > 12)) continue;
    const plen = nonSpaceLength(phrase);
    if (plen > MAX_LEN) continue;
    // l: cleft sentences. m: conditions and scenes over 7 characters. n: question clauses.
    if ((chunk === 'は' || chunk === 'が') && CLEFT.test(phrase)) continue;
    if (FRAME_CHUNKS.has(chunk) && FRAME.test(phrase) && plen > SHORT_FRAME) continue;
    if (phrase.endsWith('か') && plen > SHORT_CLAUSE) continue;
    // o: a subject inside the phrase. p: a clause inside the phrase (over 14 characters), with okurigana nouns hidden.
    if (phrase.length > 1 && /[^、]が(?!、)|[^でにとて]は(?!、)/.test(phrase.slice(0, -1))) continue;
    const masked = phrase.replace(OKURI_NOUN, (m) => '名'.repeat(m.length));
    if (plen > CLAUSE_TOPIC && CLAUSE_IN.test(masked)) continue;
    // q: another subject or topic within 12 characters after the comma. Brackets do not count.
    unquoted ??= unquote(t, depth);
    const after = unquoted.slice(i + 2, Math.min(send + 1, i + 2 + AFTER_MAX));
    TE_ATTR_OBJECT.lastIndex = 0;
    if (hasNearbySubject(after, NEAR_SUBJECT) || TE_ATTR_OBJECT.test(after)) continue;
    // r: parallel phrases in the sentence, words joined in the phrase, and 「と、」「や、」 right before.
    if ((chunkCommaCountsBySentence[sentenceIds[i]].get(chunk) ?? 0) > 1) continue;
    if (NOUN_PAIR.test(phrase)) continue;
    if (j >= 2 && 'とや'.includes(t[j - 2]) && t[j - 1] === '、') continue;
    if (chunk.endsWith('も') && LATER_MO.test(t.slice(i + 2, phraseEnd(t, i + 2, depth)))) continue;
    // s: persons and demonstratives. t: the same character on both sides of the comma.
    if (PERSON.test(phrase) || DEMONSTRATIVE.test(phrase)) continue;
    if (i + 2 < t.length && t[i + 2] === t[i]) continue;
    hits.push([i, chunk, phrase]);
  }
  return hits;
}

function objectHits(t: string): Hit[] {
  if (!/を[、，,]/.test(t)) return [];
  const { depth, phraseStartAt, sentenceIds, spans } = context(t);
  const hits: Hit[] = [];
  let unquoted: string | null = null;
  for (let i = t.indexOf('を'); i >= 0; i = t.indexOf('を', i + 1)) {
    if (!COMMAS.has(t[i + 1]) || depth[i] > 0) continue;
    const j = phraseStartAt[i];
    const phrase = lstrip(lstrip(t.slice(j, i), LEAD_SYMBOLS).replace(CHECKBOX, ''), LEAD_SYMBOLS);
    if (phrase.length > OBJECT_MAX || !OBJECT_NOUN.test(phrase) || OBJECT_QUESTION.has(phrase)) continue;
    if (j >= 2 && COMMAS.has(t[j - 1])) {
      const prev = lstrip(t.slice(phraseStartAt[j - 2], j - 1), LEAD_SYMBOLS);
      if (prev && (prev.endsWith('を') || (prev.length <= OBJECT_LIST_ITEM && NOUNISH_END.test(prev)))) continue;
    }
    if (t.slice(i + 2, phraseEnd(t, i + 2, depth)).includes('を')) continue;
    unquoted ??= unquote(t, depth);
    if (hasNearbySubject(unquoted.slice(i + 2, Math.min(spans[sentenceIds[i]][1] + 1, i + 2 + AFTER_MAX)))) continue;
    OBJECT_ATTACH.lastIndex = i + 2;
    if (OBJECT_ATTACH.test(unquoted)) continue;
    hits.push([i, 'を', phrase]);
  }
  return hits;
}

function frameNotes(t: string, hits: readonly Hit[]): Set<number> {
  const found = new Set<number>();
  if (!hits.some(([, chunk]) => FRAME_NOTE_CHUNKS.has(chunk))) return found;
  const { depth, phraseStartAt, sentenceIds, spans, nonLeadCountBefore } = context(t);
  for (const [i, chunk] of hits) {
    if (!FRAME_NOTE_CHUNKS.has(chunk) || i + 1 >= t.length) continue;
    const [sstart, send] = spans[sentenceIds[i]];
    if (nonLeadCountBefore[phraseStartAt[i + 1 - chunk.length]] !== nonLeadCountBefore[sstart]) continue;
    let end = i + 2;
    while (end < send && !(depth[end] === 0 && COMMAS.has(t[end]))) end++;
    if (nonSpaceLength(t.slice(i + 2, end)) >= FRAME_NOTE_MIN) found.add(i);
  }
  return found;
}

const plainOf = (raw: string): string => visibleLine(raw).trim().replaceAll('__', '').replaceAll('*', '');

const LIST_ITEM_START = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]|$)/;

interface Unit {
  list: boolean;
  lines: { line: number; plain: string }[];
}

function units(rows: readonly ProseRow[]): Unit[] {
  const out: Unit[] = [];
  let unit: Unit | null = null;
  let last: ProseRow | null = null;
  let inList = false;
  const flush = () => {
    if (unit?.lines.length) out.push(unit);
    unit = null;
  };
  for (const row of rows) {
    if (row.kind === 'list') inList = true;
    else if (row.kind !== 'paragraph' || !/^[ \t]/.test(row.raw)) inList = false;
    const continued = last !== null && row.line === last.line + 1 && (row.block === last.block || (inList && row.kind === 'paragraph'));
    last = row;
    if (row.kind !== 'paragraph' && row.kind !== 'list' && row.kind !== 'quote') {
      flush();
      continue;
    }
    if (!continued || (row.kind === 'list' && LIST_ITEM_START.test(row.raw))) flush();
    const plain = plainOf(row.raw);
    if (!plain) {
      flush();
      continue;
    }
    const current = unit as Unit | null;
    if (current && (ITEM_START.test(row.raw) || LABEL_LINE.test(current.lines.at(-1)?.plain ?? ''))) flush();
    unit ??= { list: row.kind === 'list' || inList, lines: [] };
    unit.lines.push({ line: row.line, plain });
  }
  flush();
  return out;
}

interface LineHits {
  hits: Hit[];
  framed: boolean;
}

function lastCompleteSentenceEnd(text: string): number {
  return Math.max(...Array.from('。！？!?', (ch) => text.lastIndexOf(ch)));
}

function lineHits(rows: readonly ProseRow[]): Map<number, LineHits> {
  const out = new Map<number, LineHits>();
  for (const { list, lines } of units(rows)) {
    const joined = lines.map((l) => l.plain).join('');
    const offsets: number[] = [];
    let pos = 0;
    for (const l of lines) {
      offsets.push(pos);
      pos += l.plain.length;
    }
    const endsMidSentence = !list && /[ぁ-ん、，,]$/.test(joined.trimEnd());
    const checkedUpTo = endsMidSentence ? lastCompleteSentenceEnd(joined) : joined.length;
    const hits = [...headHits(joined), ...objectHits(joined)].sort((a, b) => a[0] - b[0]);
    const framed = frameNotes(joined, hits);
    for (const [i, chunk, phrase] of hits) {
      if (i > checkedUpTo) continue;
      let k = offsets.length - 1;
      while (offsets[k] > i) k--;
      const line = lines[k].line;
      const entry = out.get(line) ?? { hits: [], framed: false };
      entry.hits.push([i - offsets[k], chunk, phrase]);
      entry.framed ||= framed.has(i);
      out.set(line, entry);
    }
  }
  return out;
}

export function pauseComma(rows: readonly ProseRow[]): LintWarning[] {
  const out: LintWarning[] = [];
  for (const [line, { hits, framed }] of lineHits(rows)) {
    const shown = hits.slice(0, 3).map(([, chunk, phrase]) => `「${phrase}${chunk}、」`).join('') + (hits.length > 3 ? `ほか ${hits.length - 3} か所` : '');
    const objects = hits.some(([, chunk]) => chunk === 'を');
    out.push({
      line,
      rule: 'pause-comma',
      message: `${objects ? '短い主語や主題、目的語' : '短い主語や主題'}のすぐあとに読点があります（${shown}）`,
      suggestion: '間を作るだけの読点なら、語順と述語を変えずに読点だけを外す。すぐあとに別の主語や主題が来るとき、長い条件や場面を区切るとき、語を並べるとき、外すと語がつながるか掛かり先が変わるときは残す'
        + (framed ? '。文頭の場面の枠（「この記事では、」など）のあとの句が長く、外すと区切りが見えにくくなるなら残してよい' : ''),
      severity: 'info',
    });
  }
  return out;
}
