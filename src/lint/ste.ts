// Prose checks that apply the ideas of STE (Simplified Technical English) to Japanese. Only the manuscript's prose is checked.
// Rules: sentence length, sentences per paragraph, verbose verb phrases, hedging, emphasis/exaggeration, and chains of 「の」.
// All are warnings; strictness is set by style.
// Also checks patterns common in AI-written Japanese (rules ported from yomiyasu; see yomiyasu.ts). info findings do not
// block generation even with strict.
// Skipped: code and inline code, ~~strikethrough~~ (bad examples), table rows with status no, headings, components other than callout.

import { JA_VERBOSE, JA_HEDGES, JA_EMPHASIS } from './wordlist.ja.ts';
import { checkLine, checkEmoji, checkHeading, checkSentenceEnds, checkMetrics, checkBold, documentChecks, isBoldLabelItem, unitContext } from './yomiyasu.ts';
import type { LintWarning, Sentence, TextMetrics, UnitLine } from './yomiyasu.ts';
import { extraFindings } from './yomiyasu-extra.ts';
import type { ProseRow } from './yomiyasu-extra.ts';
import type { Block, ParsedDoc } from '../parse.ts';
import { isCJK } from '../svg/text.ts';

export type { LintRule, LintWarning, Severity } from './yomiyasu.ts';

/** Sentence kind; procedural (numbered list items) has a stricter length limit. */
export type SentenceKind = 'procedural' | 'descriptive';

/** A lexical finding before the line number is attached; `index` orders findings within a unit. */
type LexicalFinding = Omit<LintWarning, 'line' | 'severity'> & { index: number };

interface LintContext {
  sentences: Sentence[];
  /** The paragraph number of the next sentence; anything other than a paragraph line starts a new one. */
  group: number;
  metrics: TextMetrics;
  boldLabelLines: number[];
  rows: ProseRow[];
  block: number;
  visibleLines: UnitLine[];
  previousProseBlock: string[];
}

/** The result of linting a document, with what the score needs besides the warnings. */
export interface LintReport {
  warnings: LintWarning[];
  /** Body text length (headings, tables, quotes, code and URLs excluded). */
  proseChars: number;
  /** All dash findings, including those over the shown limit. */
  dashHits: number;
}

export const LIMITS: Readonly<Record<SentenceKind, number>> = Object.freeze({ procedural: 35, descriptive: 45 });
export const MAX_SENTENCES = 6;
const NO_CHAIN_MIN = 3; // warn on 3 or more 「の」 (A の B の C の D)

const PUNCT = /[，。！？；：、（）「」『』“”‘’《》【】・…〜\u3000]/;
const WORD = /[A-Za-z0-9_][\w'’./-]*/g;
// One element of a noun phrase: a run of characters without whitespace, punctuation, brackets or common particles.
const ELEMENT_CHAR = '[^\\s、。，．！？「」『』（）()\\[\\]・:：,.をはがにでへもやとの]';
const ELEMENT = `${ELEMENT_CHAR}+`;
// The lookbehind starts a match only at the first character of an element. Without it, a long run without 「の」 was retried from every position.
const NO_CHAIN = new RegExp(`(?<!${ELEMENT_CHAR})(?:${ELEMENT}の){${NO_CHAIN_MIN},}${ELEMENT}`, 'g');
const NOUN_BEFORE = /([一-鿿゠-ヿ々A-Za-z0-9]+)$/;
const GUESS = /推測[：:]/;
const EMPHASIS_RE = JA_EMPHASIS.map((e) => ({
  ...e,
  // 「大変更」「大変化」「大変動」 are not exaggeration, so exclude them.
  re: new RegExp(e.word === '大変' ? '大変(?![更化動])' : e.word, 'g'),
}));

// Splits text into sentences on 。！？ (closing brackets stay with the preceding sentence). Callers split on newlines by passing one line at a time.
export function splitSentences(text: unknown): string[] {
  const parts = String(text).match(/[^。！？]+(?:[。！？]+[」』）)]*|$)|[。！？]+/g) ?? [];
  return parts.map((s) => s.trim()).filter((s) => s && !/^[。！？」』）)]+$/.test(s));
}

// Sentence length: each full-width character (excluding punctuation) counts as 1, and each English word, number or identifier counts as 1.
export function sentenceLength(sentence: string): number {
  const cjk = [...sentence].filter((c) => isCJK(c) && !PUNCT.test(c)).length;
  const words = sentence.match(WORD)?.length ?? 0;
  return cjk + words;
}

export function formatWarning(w: Omit<LintWarning, 'suggestion'> & { suggestion?: string }): string {
  return `L${w.line} [${w.rule}]${w.severity === 'info' ? '（参考）' : ''} ${w.message}${w.suggestion ? ` → ${w.suggestion}` : ''}`;
}

// Warnings that block generation with style: strict (excluding info).
export const blockingWarnings = (warnings: readonly LintWarning[]): LintWarning[] => warnings.filter((w) => w.severity !== 'info');

export function lintDoc(doc: ParsedDoc): LintWarning[] {
  return lintReport(doc).warnings;
}

export function lintReport(doc: ParsedDoc): LintReport {
  const warnings: LintWarning[] = [];
  const ctx: LintContext = {
    sentences: [], group: 0, metrics: { chars: 0, lines: 0, listLines: 0, bold: 0, prose: 0 }, boldLabelLines: [], rows: [], block: 0, visibleLines: [], previousProseBlock: [],
  };
  const heading = (title: string, line: number, raw: string) => {
    warnings.push(...checkEmoji(title, line), ...checkHeading(title, line, linesBefore(ctx, line)), ...checkBold(raw, line));
    countPlain(raw, ctx.metrics);
    addRow(ctx, 'heading', line, raw, clean(title));
    ctx.visibleLines.push({ line, text: clean(title) });
    ctx.previousProseBlock = [clean(title)];
  };
  const lintBlocks = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      if (b.type !== 'md') ctx.previousProseBlock = [];
      if (b.type !== 'md' && b.lang !== 'callout') continue;
      const start = b.type === 'md' ? b.line : b.line + 1;
      lintMarkdown(b.text, start, warnings, ctx);
      warnings.push(...checkBold(b.text, start));
    }
  };
  if (doc.titleLine) heading(doc.meta.title, doc.titleLine, `# ${doc.meta.title}`);
  lintBlocks(doc.intro);
  for (const p of doc.panels) {
    heading(p.title, p.line, `## ${p.title}`);
    lintBlocks(p.blocks);
  }
  warnings.push(...checkSentenceEnds(ctx.sentences), ...checkMetrics(ctx.metrics));
  warnings.push(...extraFindings(ctx.rows, warnings));
  // Sort by line number (within a line, keep the order in which checks ran).
  const sorted = warnings.map((w, i) => [w, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(([w]) => w);
  const { warnings: checked, dashHits } = documentChecks(sorted, ctx.metrics, ctx.boldLabelLines);
  return { warnings: checked.sort((a, b) => a.line - b.line), proseChars: ctx.metrics.prose, dashHits };
}

function addRow(ctx: LintContext, kind: ProseRow['kind'], line: number, raw: string, text: string): void {
  const last = ctx.rows.at(-1);
  if (kind === 'heading' || !last || last.kind !== kind || last.block !== ctx.block) ctx.block++;
  ctx.rows.push({ line, kind, raw, text, block: ctx.block });
}

function linesBefore(ctx: LintContext, line: number): () => string[] {
  return () => {
    const i = ctx.visibleLines.findLastIndex((p) => p.line < line);
    return ctx.visibleLines.slice(Math.max(0, i - 2), i + 1).map((p) => p.text);
  };
}

// Counts for bold and list frequency (yomiyasu's analyze_markdown_metrics). Quote, table, image and HTML lines are not counted.
function countPlain(raw: string, m: TextMetrics): void {
  const t = raw.trim();
  if (/^(>|\||!\[|\[!\[|<)/.test(t)) return;
  if (t) m.lines++;
  if (/^\s*([-*+]|\d+\.)\s+/.test(raw) && !/[-*+]\s+\[.*?\]\(https?:\/\//.test(raw)) m.listLines++;
  m.bold += raw.match(/\*\*[^*]+\*\*/g)?.length ?? 0;
  m.chars += Array.from(raw.replace(/\s+/g, '')).length;
  if (/^#{1,6}(\s|$)/.test(t) || /^[-*_]{3,}$/.test(t)) return;
  const visible = stripTags(raw.replace(/`[^`]*`/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\]\([^)]*\)/g, ']')).replace(/https?:\/\/\S+/g, '');
  m.prose += Array.from(visible.replace(/\s+/g, '')).length;
}

// Collects body sentences for the sentence-end repetition check (yomiyasu's extract_plain_sentences).
function collectSentences(raw: string, line: number, ctx: LintContext, continuation: boolean): void {
  const t = raw.trim();
  if (!t || /^(#|\||!\[|\[!\[|<|>)/.test(t) || /^[-*+]\s|^\d+\.\s/.test(t) || continuation) {
    ctx.group++;
    return;
  }
  for (const s of clean(t).split(/(?<=[。！？])/)) {
    const text = s.trim();
    if (Array.from(text).length > 3) ctx.sentences.push({ line, text, group: ctx.group });
  }
}

function clean(text: string): string {
  return stripTags(text
    .replace(/~~[^~]*~~/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
    .replace(/[*_]{1,3}/g, '');
}

// Removes tags until none are left, so a nested fragment like <scr<x>ipt> cannot leave a tag behind.
function stripTags(text: string): string {
  let prev;
  do {
    prev = text;
    text = text.replace(/<[^>]+>/g, '');
  } while (text !== prev);
  return text;
}

function lintMarkdown(text: string, startLine: number, out: LintWarning[], ctx: LintContext): void {
  ctx.block++;
  let para: { line: number; count: number } | null = null;
  const flush = () => {
    if (para && para.count > MAX_SENTENCES) {
      out.push({ line: para.line, rule: 'paragraph-length', message: `段落が ${para.count} 文あります（上限 ${MAX_SENTENCES}）`, suggestion: '段落を分けるか、リストにする' });
    }
    para = null;
  };
  let before = '';
  let unit: (UnitLine & { kind: string; raw: string; before: string })[] = [];
  const flushUnit = () => {
    if (!unit.length) return;
    const context = unitContext(unit, ctx.previousProseBlock);
    for (const { line, text, raw, before } of unit) out.push(...checkLine(text, line, { ...context.get(line), raw, before, linesBefore: linesBefore(ctx, line) }));
    ctx.previousProseBlock = unit[0].kind === 'quote' ? [] : unit.map((u) => u.text);
    unit = [];
  };
  // Each list item is a unit of its own, as in yomiyasu.
  const addUnit = (kind: string, line: number, raw: string, text: string, continues = false) => {
    if (unit.length && (unit.at(-1)?.kind !== kind || (kind === 'list' && !continues))) flushUnit();
    const cleft = raw.includes('`') && raw.includes('のは、') ? clean(raw.replace(/`[^`]*`/g, 'Ｘ')) : undefined;
    unit.push({ kind, line, raw, text, before, cleft });
    before = text;
  };
  ctx.group++;
  let inHtml = false;
  let listIndent = 0;
  text.split('\n').forEach((raw, i) => {
    const line = startLine + i;
    const t = raw.trim();
    if (/^<(div|svg|table|details|figure)/i.test(t)) inHtml = true;
    if (inHtml) {
      ctx.block++;
      if (/<\/(div|svg|table|details|figure)>\s*$/i.test(t)) inHtml = false;
      before = '';
      flushUnit();
      ctx.previousProseBlock = [];
      return flush();
    }
    if (t && clean(t).trim()) ctx.visibleLines.push({ line, text: clean(t) });
    if (t) out.push(...checkEmoji(t.replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)|https?:\/\/\S+/g, ''), line));
    const marker = raw.match(/^\s*(?:[-*+]|\d+[.)])\s+/);
    if (marker) listIndent = marker[0].length;
    else if (t && raw.length - raw.trimStart().length < listIndent) listIndent = 0;
    const continuation = !marker && listIndent > 0 && !!t && !/^(#{1,6}\s|\||>|!\[|\[!\[|<|[-*_]{3,}$)/.test(t);
    countPlain(raw, ctx.metrics);
    collectSentences(raw, line, ctx, continuation);
    if (/^#{1,6}\s/.test(t)) {
      flushUnit();
      out.push(...checkHeading(t, line, linesBefore(ctx, line)));
      addRow(ctx, 'heading', line, raw, clean(t.replace(/^#{1,6}\s+/, '')));
      before = clean(t.replace(/^#{1,6}\s+/, ''));
      ctx.previousProseBlock = [before];
    }
    if (!t || /^#{1,6}\s/.test(t) || /^[-*_]{3,}$/.test(t)) {
      ctx.block++;
      if (/^[-*_]{3,}$/.test(t)) before = '';
      flushUnit();
      return flush();
    }
    if (/^(!\[|\[!\[|<)/.test(t)) {
      ctx.block++;
      before = '';
      flushUnit();
      ctx.previousProseBlock = [];
      return flush();
    }
    const guess = GUESS.test(t);
    if (t.startsWith('|')) {
      before = '';
      flushUnit();
      ctx.previousProseBlock = [];
      flush();
      if (/^\|?[\s:|-]+\|?$/.test(t)) return;
      addRow(ctx, 'table', line, raw, clean(t));
      const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.some((c) => /^(no|✗|✘)(\s|$)/.test(c))) return;
      cells.forEach((c) => {
        const source = c.replace(/^(ok|warn|✓|✔|⚠)(\s|$)/, '');
        const cell = clean(source);
        checkUnit(cell, line, 'descriptive', guess, out);
        out.push(...checkLine(cell, line, { table: true, raw: source }));
      });
      return;
    }
    const list = t.match(/^(?:([-*+])|(\d+)[.)])\s+(.*)$/);
    if (list) {
      flush();
      if (isBoldLabelItem(raw)) ctx.boldLabelLines.push(line);
      const item = clean(list[3]);
      addRow(ctx, 'list', line, raw, item);
      checkUnit(item, line, list[2] ? 'procedural' : 'descriptive', guess, out);
      addUnit('list', line, list[3], item);
      return;
    }
    if (continuation) {
      flush();
      const body = clean(t);
      addRow(ctx, 'list', line, raw, body);
      checkUnit(body, line, 'descriptive', guess, out);
      addUnit('list', line, t, body, true);
      return;
    }
    const quote = t.startsWith('>');
    const source = t.replace(/^>\s*/, '');
    const body = clean(source);
    addRow(ctx, quote ? 'quote' : 'paragraph', line, raw, body);
    const n = checkUnit(body, line, 'descriptive', guess, out);
    if (quote) before = '';
    addUnit(quote ? 'quote' : 'paragraph', line, source, body);
    if (quote) before = '';
    if (!para) para = { line, count: 0 };
    para.count += n;
  });
  flushUnit();
  flush();
}

const preview = (s: string): string => (s.length > 24 ? `${s.slice(0, 24)}…` : s);

// Checks one unit of text (a list item, a cell, or one line of a paragraph) and returns its sentence count.
function checkUnit(text: string, line: number, kind: SentenceKind, guess: boolean, out: LintWarning[]): number {
  const sentences = splitSentences(text);
  for (const s of sentences) {
    const count = sentenceLength(s);
    const limit = LIMITS[kind];
    if (count > limit) {
      out.push({ line, rule: 'sentence-length', message: `${kind === 'procedural' ? '手順の文' : '文'}が ${count} 字です（上限 ${limit}）：「${preview(s)}」`, suggestion: '文を分ける' });
    }
  }
  const lexical = [...verbose(text), ...(guess ? [] : hedges(text)), ...emphasis(text)];
  out.push(...lexical.sort((a, b) => a.index - b.index).map(({ index, ...w }) => ({ line, ...w })));
  for (const m of text.matchAll(NO_CHAIN)) {
    const n = (m[0].match(/の/g) ?? []).length;
    out.push({ line, rule: 'no-chain', message: `「の」が ${n} 回続いています：「${preview(m[0])}」`, suggestion: '「の」を減らすか、文を分ける' });
  }
  return sentences.length;
}

// Verbose verb phrases. Longer phrases are matched first; matches overlapping an already matched range are not counted.
function verbose(text: string): LexicalFinding[] {
  const taken: [start: number, end: number][] = [];
  const found: LexicalFinding[] = [];
  for (const { re, label, fix } of JA_VERBOSE) {
    for (const m of text.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      const noun = text.slice(0, start).match(NOUN_BEFORE)?.[1] ?? '';
      found.push({ index: start, rule: 'verbose', message: `冗長な表現「${noun}${m[0]}」（${label}）`, suggestion: fix(noun) });
    }
  }
  return found;
}

function hedges(text: string): LexicalFinding[] {
  return JA_HEDGES.flatMap(({ re, label }) => [...text.matchAll(re)].map((m) => ({
    index: m.index, rule: 'hedge', message: `ぼかし表現「${m[0]}」（${label}）`, suggestion: '言い切るか根拠を書く。推測なら行に「推測：」と書く',
  })));
}

function emphasis(text: string): LexicalFinding[] {
  return EMPHASIS_RE.flatMap(({ re, word, fix }) => [...text.matchAll(re)].map((m) => ({
    index: m.index, rule: 'emphasis', message: `強調・誇張「${word}」`, suggestion: fix,
  })));
}
