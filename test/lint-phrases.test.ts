import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDoc } from '../src/parse.ts';
import { lintDoc } from '../src/lint/ste.ts';
import type { LintRule } from '../src/lint/yomiyasu.ts';

const PHRASE_RULES: ReadonlySet<LintRule> = new Set(['renyo-noun', 'ai-phrase', 'say-hedge', 'copy-comma-noun', 'bare-verb-chain']);
const found = (body: string) => lintDoc(parseDoc(`## A\n${body}`)).filter((w) => PHRASE_RULES.has(w.rule));
const rules = (body: string) => found(body).map((w) => w.rule);

test('renyo-noun: 他動詞を1語だけ名詞にした語を「の」で受ける形を拾い、当たった語を words に入れる', () => {
  const [w] = found('結果の確かめと案の比べをする。');
  assert.equal(w.rule, 'renyo-noun');
  assert.equal(w.severity, 'info');
  assert.deepEqual(w.words, ['確かめ', '比べ']);
  assert.match(w.message, /の確かめ、の比べ/);
});

test('renyo-noun: 外す後ろの字、動詞に続く形、カギ括弧とコードの中、識別子は拾わない', () => {
  const cases = ['育ての親に会う。', '生活の足しになる。', '値の確かめやすさを見る。', '「結果の確かめ」と書く。', '`表の直し` を読む。', '設定は check_の確かめ です。'];
  for (const req of cases) assert.deepEqual(rules(req), [], req);
});

test('ai-phrase: AI の文章によく出る言い回しを拾い、判断した人がいる文や段落だけの形は外す', () => {
  const cases = [
    { req: 'この設計にはバグが潜む。', want: ['ai-phrase'] },
    { req: '今年は上がるという見立てです。', want: ['ai-phrase'] },
    { req: '政府は上がるという見立てです。', want: [] },
    { req: '今や AI は欠かせない存在だ。', want: ['ai-phrase'] },
    { req: '課題は多岐にわたります。', want: ['ai-phrase'] },
    { req: '- 課題は多岐にわたります。', want: [] },
    { req: '設定を見直して、速度を改善。', want: ['ai-phrase'] },
    { req: '負荷に応じて、速度を改善。', want: [] },
  ];
  for (const { req, want } of cases) assert.deepEqual(rules(req), want, req);
  assert.deepEqual(found('この設計にはバグが潜む。')[0].words, ['潜む']);
});

test('文の形: say-hedge、copy-comma-noun、bare-verb-chain を拾う', () => {
  const cases = [
    { req: 'この方法は有効と言えるでしょう。', want: ['say-hedge'] },
    { req: 'これは契約と言えるでしょう。', want: [] },
    { req: '丁寧な、人。', want: ['copy-comma-noun'] },
    { req: '暑い、暑い。', want: [] },
    { req: '切るか、続けるか、決める。', want: ['bare-verb-chain'] },
    { req: '案を切るか、続けるか、決める。', want: [] },
  ];
  for (const { req, want } of cases) assert.deepEqual(rules(req), want, req);
});
