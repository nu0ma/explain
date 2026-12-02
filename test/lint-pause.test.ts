import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDoc } from '../src/parse.ts';
import { lintDoc } from '../src/lint/ste.ts';
import { aiScore } from '../src/lint/yomiyasu.ts';

const pauseLines = (body: string) => lintDoc(parseDoc(`## A\n${body}`)).filter((w) => w.rule === 'pause-comma').map((w) => w.line);

test('pause-comma：短い主語・主題・目的語のあとの読点を拾い、掛かり先を決める読点は残す', () => {
  const cases = [
    { req: '設定は、あとから変更できます。', want: [2] },
    { req: '設定を、あとから変更します。', want: [2] },
    { req: '- 設定は、あとから変更できます。', want: [2] },
    { req: '設定は、`config` で変えられます。', want: [2] },
    { req: '店長は、慌てて逃げた客を追いかけた。', want: [] },
    { req: '私は、彼が来ると思った。', want: [] },
    { req: '鍵を、なくした人に届けた。', want: [] },
    { req: '[設定は、ここ](https://example.com)で変えます。', want: [] },
  ];
  for (const { req, want } of cases) assert.deepEqual(pauseLines(req), want, req);
});

test('pause-comma：段落の行をつないで読み、句点がないまま途中で切れた文は拾わない', () => {
  assert.deepEqual(pauseLines('検索の結果は、画面の右に\n出ます。'), [2]);
  assert.deepEqual(pauseLines('検索の結果は、画面の右に'), []);
});

test('pause-comma：参考（info）の指摘として点数に数える', () => {
  const [w] = lintDoc(parseDoc('## A\n設定を、あとから変更します。')).filter((x) => x.rule === 'pause-comma');
  assert.equal(w.severity, 'info');
  assert.equal(aiScore([w], 1000), 98);
});
