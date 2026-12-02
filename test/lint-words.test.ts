import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDoc } from '../src/parse.ts';
import { lintDoc } from '../src/lint/ste.ts';
import type { LintWarning } from '../src/lint/yomiyasu.ts';

const WORD_RULES = new Set(['calque', 'metaphor-label', 'katakana-term', 'thin-evaluation']);
const lint = (body: string): LintWarning[] => lintDoc(parseDoc(body)).filter((w) => WORD_RULES.has(w.rule));
const hits = (body: string) => lint(body).map((w) => [w.rule, ...(w.words ?? [])]);

test('calque：機械が主語で人の動作の動詞を使う文と、場所のたとえや直訳の句を拾う', () => {
  const cases = [
    { req: '## A\n再送ジョブが通知を拾います。', want: [['calque', '拾う']] },
    { req: '## A\n要求は、まずこのサーバーの受け口に届きます。', want: [['calque', '受け口']] },
    { req: '## A\nこの変更には足すものがない。', want: [['calque', '足すものがない']] },
    { req: '## A\nCI の門で止めます。', want: [['calque', '門']] },
    { req: '## A\nテストは背景実行にします。', want: [['calque', '背景実行']] },
  ];
  for (const { req, want } of cases) assert.deepEqual(hits(req), want, req);
});

test('calque：定着した言い方、読み手に頼む形、カギ括弧とインラインコードの中は拾わない', () => {
  const cases = [
    '## A\nテストがすべて通りました。',
    '## A\nキャッシュが効いています。',
    '## A\nスクリプトに1行を足してください。',
    '## A\n「再送ジョブが拾います」と書きます。',
    '## A\n`再送ジョブが拾います` と書きます。',
  ];
  for (const req of cases) assert.deepEqual(hits(req), [], req);
});

test('calque：指摘の文に型と当たった言い方を出す（info）', () => {
  const [w] = lint('## A\nサーバーが応答を拾い、ログに足します。');
  assert.equal(w.severity, 'info');
  assert.deepEqual(w.words, ['拾う', '足す']);
  assert.match(w.message, /型1: .*「拾う」「足す」/);
});

test('katakana-term と thin-evaluation：一覧の語と、評価を言い直すだけの文を拾う', () => {
  const cases = [
    { req: '## A\n次のマイルストーンを決めます。', want: [['katakana-term', 'マイルストーン']] },
    { req: '## A\nマイルストーン1を決めます。', want: [] },
    { req: '## A\n本体の質感も上質です。', want: [['thin-evaluation', '質感']] },
    { req: '## A\n紙を替えたので、書き心地がなめらかです。', want: [] },
  ];
  for (const { req, want } of cases) assert.deepEqual(hits(req), want, req);
});

test('metaphor-label：本文に出てこない短い比喩の見出しを拾い、よく使う節の名前は拾わない', () => {
  const body = '申し込みの手順と、届いた書類を確かめる流れを順に書きます。担当者は受け付けた日のうちに内容を確かめ、足りない書類があれば申込者に連絡します。';
  assert.deepEqual(hits(`## 玄関の横\n${body}`), [['metaphor-label', '玄関の横']]);
  assert.deepEqual(hits(`## 手順\n${body}`), []);
});
