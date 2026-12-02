// Phrase and sentence-shape rules ported from scripts/yomiyasu_lint.py in yomiyasu (https://github.com/nanaism/yomiyasu) v3.4.1:
// renyo_noun (_v230_renyo_findings, with references/lists/renyo-nouns.txt embedded), ai_phrase (_v250_ai_phrase_findings),
// and say_hedge, copy_comma_noun and bare_verb_chain (_v220_shape_findings). All are info and left out of the score.
// Changes for explain:
// - explain has no document type, so the rules behave as yomiyasu does without one.
// - Quote lines (video narration) are checked like paragraphs. Table rows with status no and ~~strikethrough~~ are skipped.
// - The visible text is rebuilt from each row's source line, since explain does not keep yomiyasu's protected spans.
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

import type { LintRule, LintWarning } from './yomiyasu.ts';
import type { ProseRow } from './yomiyasu-extra.ts';

type ExtraRule = (rows: readonly ProseRow[], found: readonly LintWarning[]) => LintWarning[];

const info = (line: number, rule: LintRule, message: string, suggestion: string, words?: readonly string[]): LintWarning =>
  words ? { line, rule, message, suggestion, severity: 'info', words } : { line, rule, message, suggestion, severity: 'info' };

const blank = (s: string): string => s.replace(/[^\r\n]/g, ' ');
const CONTAINER_PREFIX = /^[ \t]*(?:>[ \t]?)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$))?/;
const AUTOLINK_OR_TAG = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9][A-Za-z0-9.-]*|\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?|!--[^]*?--)>/g;
const IMAGE = /!\[[^\]\n]*\]\([^)\n]*\)/g;
const LINK_DESTINATION = /(?<=\])\([^)\s]*(?:\s+"[^"\n]*")?\)/g;
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<>]+/g;
const STRIKE = /~~[^~\n]+~~/g;

// Masks inline code spans: a run of backticks closes at the next run of the same width.
function maskCode(text: string): string {
  if (!text.includes('`')) return text;
  const runs = [...text.matchAll(/`+/g)].map((m) => [m.index, m.index + m[0].length] as const);
  let out = text;
  for (let i = 0; i < runs.length; i++) {
    const width = runs[i][1] - runs[i][0];
    const j = runs.findIndex((r, k) => k > i && r[1] - r[0] === width);
    if (j === -1) continue;
    out = out.slice(0, runs[i][0]) + blank(out.slice(runs[i][0], runs[j][1])) + out.slice(runs[j][1]);
    i = j;
  }
  return out;
}

// The row's source line with markup that yomiyasu treats as opaque blanked out (its _prose_visible_text): container prefixes,
// inline code, HTML tags, autolinks, images, link destinations and bare URLs. Link text and the brackets around it stay.
function visibleText(row: ProseRow): string {
  let text = row.raw;
  if (row.kind === 'list' || row.kind === 'quote') text = text.replace(CONTAINER_PREFIX, blank);
  text = maskCode(text);
  if (text.includes('<')) text = text.replace(AUTOLINK_OR_TAG, blank);
  if (text.includes('](')) text = text.replace(IMAGE, blank).replace(LINK_DESTINATION, blank);
  if (text.includes('http') || text.includes('www.')) {
    text = text.replace(BARE_URL, (url) => {
      let end = url.length;
      while (end && '?!.,:*_~'.includes(url[end - 1])) end--;
      let excess = (url.slice(0, end).match(/\)/g)?.length ?? 0) - (url.slice(0, end).match(/\(/g)?.length ?? 0);
      while (excess-- > 0 && url[end - 1] === ')') end--;
      return blank(url.slice(0, end)) + url.slice(end);
    });
  }
  if (text.includes('~~')) text = text.replace(STRIKE, blank);
  return text.replaceAll('__', '').replaceAll('*', '');
}

// Masks balanced 「」『』[] including nesting (yomiyasu's _mask_quoted_segments).
function maskQuoted(text: string): string {
  const closing: Record<string, string> = { '「': '」', '『': '』', '[': ']' };
  const stacks: Record<string, number[]> = { '」': [], '』': [], ']': [] };
  const changes = new Int32Array(text.length + 1);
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

const V220_QUOTES = /“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’/g;
const V220_IDENTIFIER = /(?<![A-Za-z0-9])[A-Za-z0-9]+(?:[_./\\][A-Za-z0-9]+)+[_./]?|(?<![a-z])[a-z]+[A-Z][A-Za-z0-9]*|[_./\\][A-Za-z0-9_]+/g;
const V220_SENTENCE = /[^。．！？!?|｜]+[。．！？!?]*/g;

// What the word rules see (_v220_scan_text): quotes and ASCII identifiers blanked out.
function scanText(visible: string): string {
  let text = visible;
  if (/[「『[]/.test(text)) text = maskQuoted(text);
  if (/[“"‘]/.test(text)) text = text.replace(V220_QUOTES, blank);
  return text.replace(V220_IDENTIFIER, blank);
}

const NO_ROW = /^(no|✗|✘)(\s|$)/;
const skippedTable = (row: ProseRow): boolean =>
  row.kind === 'table' && row.raw.trim().replace(/^\||\|$/g, '').split('|').some((c) => NO_ROW.test(c.trim()));

const RENYO_NOUNS: readonly string[] = Object.freeze([
  '確かめ', '直し', '比べ', '測り', '補い', '決め', '選び', '集め', '探し', '捜し', '整え', '揃え', 'そろえ', '重ね', '外し', '戻し', '削り',
  '消し', '残し', '伏せ', '伝え', '預け', '並べ', '分け', '混ぜ', '減らし', '増やし', '広げ', '縮め', '伸ばし', '延ばし', '遅らせ', '終え',
  '続け', '動かし', '移し', '貼り', '挙げ', '数え', '改め', '入れ', 'たしかめ', 'くらべ', 'おぎない', 'ととのえ', '育て', '足し', '試し',
]);
const RENYO_SKIP_AFTER: Readonly<Record<string, readonly string[]>> = { '育て': ['の親', 'の母', 'の父'], '足し': ['に'], '試し': ['に'] };
const RENYO_BEFORE = '(?<=[一-龥々〆ァ-ヴーぁ-んA-Za-z0-9０-９Ａ-Ｚａ-ｚ）」』\\]) ])の';
const RENYO_AFTER = '(?=が(?!た[いかくけさそ])|を|は|に(?!く[いかくけさそ])|で|も(?!の)|と|や(?!す[いかくけさそ])|へ|の|だけ|まで'
  + '|など|から|より|こそ|さえ|しか|ばかり|くらい|ぐらい|ほど'
  + '|[、。，．）」』！？!?（(・／/:：|｜\\s]|$)';
const RENYO = new RegExp(`${RENYO_BEFORE}(${[...RENYO_NOUNS].sort((a, b) => b.length - a.length).join('|')})${RENYO_AFTER}`, 'g');
const RENYO_KINDS: ReadonlySet<ProseRow['kind']> = new Set(['paragraph', 'list', 'heading', 'table', 'quote']);

export const renyoNoun: ExtraRule = (rows) => {
  const out: LintWarning[] = [];
  for (const row of rows) {
    if (!row.raw.includes('の') || !RENYO_KINDS.has(row.kind) || skippedTable(row)) continue;
    const scan = scanText(visibleText(row));
    const words = new Set<string>();
    for (const m of scan.matchAll(RENYO)) {
      const end = m.index + m[0].length;
      if (!(RENYO_SKIP_AFTER[m[1]] ?? []).some((part) => scan.startsWith(part, end))) words.add(m[1]);
    }
    if (!words.size) continue;
    const shown = [...words].map((w) => `の${w}`).join('、');
    out.push(info(row.line, 'renyo-noun', `他動詞を1語だけ名詞にした語を「の」で受ける形です（${shown}）`,
      '目的語と動詞の文に戻す（結果を確かめる）か、定着した漢語の名詞にする（結果の確認）。ほかの和語の連用形名詞に替えるだけで済ませない', [...words]));
  }
  return out;
};

const AI_PHRASE_HEAD = /見立て|潜|招く|欠かせない存在|挙動を|なんよ|を[一-龥々]{2,}[。．]/;
const AI_PHRASE_HEAD_V320 = /多岐に|求められて/;
const AI_PARAGRAPH_ONLY: ReadonlySet<string> = new Set(['多岐にわたる', 'が求められている']);
const AI_PERSON_WORDS = '人|者|員|士|医|さん|様|さま|氏|先生|医師|専門家|アナリスト|エコノミスト|記者|筆者|編集部|当社|弊社|同社|会社'
  + '|政府|当局|警察|検察|日銀|銀行|気象台|省|庁|局|都|府|県|市|区|町|村|国|自治体|委員会|協会|機関|大学|研究所'
  + '|チーム|部|課|業界|社長|会長|部長|課長|店長|院長|監督|代表|教授|首相|大臣|知事|市長|私|僕|わたし|ぼく|我々'
  + '|われわれ|彼|彼女|あなた|皆さん';
const AI_PERSON_PLURAL = '(?:たち|ら|ども|陣|側)?';
const AI_JUDGE = new RegExp(`(?:${AI_PERSON_WORDS})${AI_PERSON_PLURAL}(?:は|が|も|の|では|によると|によれば|としては)`);
const AI_HIDDEN = '(?:リスク|問題|課題|罠|わな|落とし穴|危険性?|本質|闇|バグ)';
const AI_HIDDEN_BEFORE = '(?:各種の|様々な|さまざまな|多くの|数々の|大きな|思わぬ|見えない|本当の|深刻な|重大な|新たな)?';
const AI_INVITER = new RegExp(`(?:${AI_PERSON_WORDS}|上司|父|母|親|夫|妻|兄|姉|弟|妹|祖父|祖母|息子|娘|子ども|子供|家族|友人`
  + `|知人|友達|先輩|後輩|同僚|店|当店|学校|団体|館|団|主催者|運営)${AI_PERSON_PLURAL}$`);
const AI_PHRASE_FORMS: readonly (readonly [string, RegExp])[] = [
  ['見立てです', /(?:という|との|の)見立て(?:です|でした|だ|だった|である)[。．！!]*$/],
  ['潜む', new RegExp(`${AI_HIDDEN}(?:が|も|は)[、，,]?潜(?:む|ん[でだ]|み|ま|め)|に潜(?:む|んでいる|んでいた|んだ)${AI_HIDDEN_BEFORE}${AI_HIDDEN}(?!な)`)],
  ['が招く', /が招く(?=[一-龥々ァ-ヴー])/],
  // Also 「今や」 before 「欠かせない存在」 in the same sentence, checked in essentialHit (yomiyasu's 今や[^。]*?欠かせない存在 is quadratic).
  ['欠かせない存在', /欠かせない存在と(?:なって|なりつつ)/],
  ['という挙動を排除', /という挙動を(?:排除|防止|阻止)/],
  ['なんよ', /なんよね?[。．！!？?]*$/],
  ['て形の体言止め', /(?:[ぁ-ん]て|[んい]で|[一-龥々]て)[、，,][^。、，,]{1,20}?を[一-龥々]{2,}[。．]$/],
  ['多岐にわたる', /多岐に(?:わた|渡)(?:る|り|っ)/],
  ['が求められている', /が求められて(?:いる|います|いた|いました|おり)/],
];
// Words ending in て or で that are not the te-form of a verb (yomiyasu's _TE_NOT_VERB).
const TE_NOT_VERB: readonly string[] = [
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
const AI_KINDS: ReadonlySet<ProseRow['kind']> = new Set(['paragraph', 'list', 'heading', 'table', 'quote']);

function essentialHit(sentence: string): boolean {
  const now = sentence.indexOf('今や');
  return now !== -1 && sentence.lastIndexOf('欠かせない存在') >= now + 2;
}

function aiPhraseWords(sentence: string, row: ProseRow, newOnly: boolean, words: string[]): void {
  const kind = row.kind === 'quote' ? 'paragraph' : row.kind;
  for (const [name, re] of AI_PHRASE_FORMS) {
    if (newOnly && !AI_PARAGRAPH_ONLY.has(name)) continue;
    if (words.includes(name)) continue;
    if (name === '欠かせない存在' && essentialHit(sentence)) {
      words.push(name);
      continue;
    }
    const m = re.exec(sentence);
    if (!m) continue;
    if (name === '見立てです' && AI_JUDGE.test(sentence.slice(0, sentence.indexOf('見立て', m.index)))) continue;
    if (name === 'が招く' && AI_INVITER.test(sentence.slice(0, m.index))) continue;
    if (name === 'なんよ' && kind !== 'paragraph' && kind !== 'list') continue;
    if (name === 'て形の体言止め' && (kind !== 'paragraph' || TE_NOT_VERB.some((w) => sentence.slice(0, m.index + 2).endsWith(w)))) continue;
    if (AI_PARAGRAPH_ONLY.has(name) && kind !== 'paragraph') continue;
    words.push(name);
  }
}

export const aiPhrase: ExtraRule = (rows) => {
  const out: LintWarning[] = [];
  for (const row of rows) {
    if (!AI_KINDS.has(row.kind)) continue;
    const head = AI_PHRASE_HEAD.test(row.raw);
    if ((!head && !AI_PHRASE_HEAD_V320.test(row.raw)) || skippedTable(row)) continue;
    const words: string[] = [];
    for (const [part] of scanText(visibleText(row)).matchAll(V220_SENTENCE)) {
      const sentence = part.trim();
      if (sentence) aiPhraseWords(sentence, row, !head, words);
    }
    if (!words.length) continue;
    out.push(info(row.line, 'ai-phrase', `AI の文章によく出る言い回しです（${words.join('、')}）`,
      '判断した人、潜むものの中身、何が起きるかなど、足りない情報がないか確かめて書き足す。足りていれば残してよい', words));
  }
  return out;
};

const SHAPE_COMMA_GATE = /[ないたのうくぐすつぬぶむるか][*_]*、(?:[^、。\n]{1,14}。|[^。\n]{0,30}、[^、。\n]{0,30}[うくぐすつぬぶむる][*_]*。)/;
const SHAPE_HEADING_MARK = /^\s*#{1,6}(?:\s+|$)|\s+#+\s*$/g;
const SHAPE_CURLY_QUOTED = /“[^“”]*”|"[^"]*"/g;
const SHAPE_SENTENCE = /[^。！？!?]+(?:[。！？!?]+|$)/g;
const SHAPE_KINDS: ReadonlySet<ProseRow['kind']> = new Set(['paragraph', 'list', 'heading', 'quote']);
const SAY_HEDGE = /(.{0,4})と(?:言|い)えるでしょう[。！!]?$/;
const SAY_HEDGE_NOUN_END = /[一-龯々〆ヵヶァ-ヴーｦ-ﾟA-Za-z0-9０-９Ａ-Ｚａ-ｚ]/;
const SAY_HEDGE_NA_ADJECTIVE = /(?:的|重要|有効|必要|適切|十分|妥当|有用|大切|確実|可能|重大|有益|顕著|明確|不可欠|理想|最適|容易|困難|安全|安心)$/;
const SAY_HEDGE_JUDGE = /(?:に|へ)(?:当た|あた)る(?:と(?:言|い)えるでしょう)|に該当する(?:と(?:言|い)えるでしょう)/;
const COPY_COMMA_NOUN = /(?:^|、)([^、]+?[ないたの])、([一-龯々〆ヵヶぁ-ゖァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ]{1,7})。$/;
const COPY_MODIFIER_PARTICLE = /を|[はがで](?![ぁ-ゖ])/;
const COPY_NOT_MODIFIER: ReadonlySet<string> = new Set(['はい', 'いいえ', 'いい', 'また', 'まあ', 'あの', 'その', 'この', 'どの', 'あのね',
  'ええ', 'いや', 'おい', 'なお', 'ただ', 'しかし', 'ちなみ', 'つまり', 'さて', 'では']);
const COPY_I_NOUNS: ReadonlySet<string> = new Set(['思い', '想い', '願い', '違い', '匂い', '出会い', '味わい', '祝い', '誓い', '迷い', '笑い', '住まい',
  '佇まい', '問い', '扱い', '装い', '幸い']);
const COPY_NOUN_NOT = /(?:[るたすだてでねよわかぞぜさうくぐつぬぶむずじ]|ない|ません|しい|たい)$|[はがにでの]/;
const BARE_VERB_PART = /^[一-龯々ぁ-ゖァ-ヴー]*[うくぐすつぬぶむる]か?$/;
const BARE_VERB_LAST = /^[一-龯々ぁ-ゖァ-ヴー]*[うくぐすつぬぶむる]$/;
const BARE_VERB_POLITE = /(?:ます|です|ません)か?$/;
const BARE_VERB_NOT_VERB = /(?:^[一二三四五六七八九十百千0-9０-９いくひとふたみよ]+つ|しく)か?$/;
const BARE_VERB_PARTICLE = /を|[はがに](?![ぁ-ゖ])/;

const SHAPES = {
  'say-hedge': ['文末が「と言えるでしょう」です', '評価をぼかしているだけなら、誰が何をどうするかを書いて言い切る。推量の「でしょう」と、ある区分に当たるかを判断する文は残してよい'],
  'copy-comma-noun': ['修飾語と短い名詞の間に読点を打ち、名詞で終えるキャッチコピーの形です', '誰が何をどうするかを書いた文に直すか確かめる。書き手が意図した表現なら残してよい'],
  'bare-verb-chain': ['主語も目的語もない動詞を読点で並べて止める文です', '誰が何をどうするかを書き足すか確かめる。書き手が意図した表現なら残してよい'],
} as const;

function shapeText(row: ProseRow): string {
  let text = visibleText(row);
  if (row.kind === 'heading') text = text.replace(SHAPE_HEADING_MARK, '');
  if (/[「『[“"]/.test(text)) {
    text = maskQuoted(text);
    if (text.includes('“') || text.includes('"')) text = text.replace(SHAPE_CURLY_QUOTED, blank);
  }
  return text;
}

function sayHedge(sentence: string): boolean {
  const m = SAY_HEDGE.exec(sentence);
  if (!m || SAY_HEDGE_JUDGE.test(sentence)) return false;
  const head = m[1];
  return !(head && SAY_HEDGE_NOUN_END.test(head.at(-1) as string) && !SAY_HEDGE_NA_ADJECTIVE.test(head));
}

function copyCommaNoun(sentence: string): boolean {
  if (sentence.length > 20 || !sentence.endsWith('。')) return false;
  const m = COPY_COMMA_NOUN.exec(sentence);
  if (!m) return false;
  const modifier = m[1].trim();
  const noun = m[2].endsWith('を') ? m[2].slice(0, -1) : m[2];
  if (!noun || noun.length > 6 || modifier.length < 2 || COPY_NOT_MODIFIER.has(modifier) || COPY_MODIFIER_PARTICLE.test(modifier)) return false;
  if (noun.endsWith('い') && !COPY_I_NOUNS.has(noun)) return false;
  return !COPY_NOUN_NOT.test(noun);
}

function bareVerbChain(sentence: string): boolean {
  if (sentence.length > 30 || !sentence.endsWith('。')) return false;
  const parts = sentence.slice(0, -1).split('、').map((p) => p.trim());
  if (parts.length < 3 || BARE_VERB_PARTICLE.test(sentence)) return false;
  const verb = (part: string, re: RegExp) => re.test(part) && !BARE_VERB_POLITE.test(part) && !BARE_VERB_NOT_VERB.test(part);
  return parts.slice(0, -1).every((p) => verb(p, BARE_VERB_PART)) && verb(parts.at(-1) as string, BARE_VERB_LAST);
}

export const shapeFindings: ExtraRule = (rows) => {
  const out: LintWarning[] = [];
  for (const row of rows) {
    if (!SHAPE_KINDS.has(row.kind) || !(row.raw.includes('えるでしょう') || SHAPE_COMMA_GATE.test(row.raw))) continue;
    const found = new Set<keyof typeof SHAPES>();
    for (const [part] of shapeText(row).matchAll(SHAPE_SENTENCE)) {
      const sentence = part.trim();
      if (!sentence) continue;
      if (sentence.includes('える') && sayHedge(sentence)) found.add('say-hedge');
      if (sentence.includes('、')) {
        if (copyCommaNoun(sentence)) found.add('copy-comma-noun');
        if (bareVerbChain(sentence)) found.add('bare-verb-chain');
      }
    }
    for (const rule of ['say-hedge', 'copy-comma-noun', 'bare-verb-chain'] as const) {
      if (found.has(rule)) out.push(info(row.line, rule, SHAPES[rule][0], SHAPES[rule][1]));
    }
  }
  return out;
};
