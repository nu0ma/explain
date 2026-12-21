// explain CLI: render / video / lint / config / list / help.
// main() accepts I/O streams and environment variables, so tests can substitute them.

import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { VERSION } from './assets.ts';
import { join, resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { renderDoc, RenderError, LintError } from './render.ts';
import { parseDoc, ParseError, CHOICES } from './parse.ts';
import { lintDoc, lintReport, formatWarning, blockingWarnings } from './lint/ste.ts';
import { aiScore } from './lint/yomiyasu.ts';
import { COMPONENTS } from './components/index.ts';
import { THEMES } from './themes/index.ts';
import { renderVideo, prepareVideo } from './video/render.ts';
import { serveWatch } from './watch.ts';
import { fileStamp, clock } from './time.ts';
import { pickProvider, compressAudio, cacheStats, CACHE_MAX_BYTES, TtsError, VOICES } from './video/tts.ts';
import { exportMp4, ExportError } from './video/export.ts';
import { snapshot, type LayoutIssue } from './snapshot.ts';
import { explainHome, readConfig, setConfig, resetConfig, isConfigKey, CONFIG_KEYS, ConfigError, type ConfigValues } from './config.ts';

const MAX_LISTED_WARNINGS = 20;

type Print = (s?: string) => void;
type Fail = (s: string) => void;
type TtsProvider = ReturnType<typeof pickProvider>;
type EncodeAudio = typeof compressAudio;
type Warning = Parameters<typeof formatWarning>[0];

export type MainIO = {
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  stdin?: AsyncIterable<string | Buffer>;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  // Stops `render --watch`; without it, SIGINT stops the server.
  signal?: AbortSignal;
  // Replaces the TTS provider chosen from --voice (null means captions only).
  ttsProvider?: TtsProvider;
  encodeAudio?: EncodeAudio | null;
  // Replaces the Chrome-based layout check and screenshot of render --png.
  inspect?: typeof snapshot;
};

export type CliOptions = {
  out?: string;
  'no-open'?: boolean;
  open?: boolean;
  static?: boolean;
  'allow-network'?: boolean;
  watch?: boolean;
  theme?: string;
  template?: string;
  style?: string;
  mode?: string;
  voice?: string;
  'voice-name'?: string;
  mp4?: boolean;
  png?: boolean;
  report?: string;
  video?: boolean;
  help?: boolean;
  version?: boolean;
};

type Context = { print: Print; fail: Fail; env: NodeJS.ProcessEnv; cwd?: string };

const USAGE = `explain ${VERSION} — Markdown の原稿から 1 ファイルの解説 HTML と解説動画を作る

使い方:
  explain render <file|->  [-o 出力先] [--no-open] [--static] [--watch] [--theme blueprint|shadcn]
                           [--template sheet|doc] [--style off|80|strict] [--mode auto|light|dark]
                           [--png] [--report json]
                                                     解説ページ（HTML）を作る。--watch は保存するたびに作り直してブラウザを再読み込みする
  explain video  <file|->  [-o 出力先] [--voice say|irodori|irodori-cpu|off] [--voice-name 声] [--mp4] [--no-open]
                           [--theme blueprint|shadcn|3b1b] [--mode auto|light|dark]
                                                     3b1b 風の解説動画の再生ページを作る（--mp4 で動画ファイルも保存）
  explain lint   <file|->  [--style off|80|strict] [--video]
                                                     STE 検査だけする。--video は動画の原稿を explain video と同じ規則で検査する
  explain config [set <キー> <値> | get <キー> | reset [キー]]
                                                     設定を表示・変更する
  explain cache [clear]                              音声のキャッシュの場所と大きさを表示する。clear で消す
  explain list                                       テンプレート・テーマ・部品の一覧
  explain help [部品名|format|video]                 部品の書き方・原稿の書式

- ファイルの代わりに - を渡すと標準入力から読む（heredoc 向け：explain render - <<'EOF' ... EOF）。
- 出力先の既定は ~/.explain/pages/ と ~/.explain/videos/（環境変数 EXPLAIN_HOME で変更できる）。
- --watch はローカルのサーバーからページを配信し、原稿を保存するたびに作り直す（Ctrl+C で終了）。-o を渡すとファイルにも書く。
- 外部の画像・CSS・スクリプトの読み込みと fetch などの通信は既定で止める。信頼できる原稿で必要なときだけ --allow-network で許可する。
- --static は <script> を含まない HTML を出す（切り替えボタンと原稿コピーなし。配色は OS の設定に従う）。
- --png は Chrome でページを開き、ページ全体の画像を HTML と同じ名前の .png に保存する。あわせてレイアウトを検査し、
  パネルからのはみ出し、図の外に出た文字、重なった文字を出す。
- --report json は結果を JSON で標準出力に出す（エージェント向け）。ブラウザは --open を付けたときだけ開く。
- ブラウザを自動で開くか、既定のテーマなどは explain config で設定する。--open / --no-open はその回だけ有効。`;

const FORMAT = `原稿の書式（拡張 Markdown）

---
template: sheet        # sheet 図面ボード（既定。パネルをグリッドに並べる）| doc 1 段組の解説（目次つき）
theme: blueprint       # blueprint 図面風（既定）| shadcn カード風。ページ上で切り替えられる
title: ページの題名     # 本文の先頭行 "# 題名" でもよい
subtitle: 副題          # 省略可
cols: 3                # sheet のグリッドの列数。既定は 3
style: 80              # STE 検査の厳しさ：off | 80（既定。警告だけ）| strict（警告があれば生成しない）
mode: auto             # auto（OS の設定に従う）| light | dark
static: true           # <script> なしの HTML を出す（--static と同じ）
source: example.com    # そのほかのキーはページ上部のメタ情報行に出る（値に " #" を書くとコメント扱い）
---
導入文（省略可。題名の下に出る）

## A パネルの題名 {span=2 meta="右上の補足"}
ふつうの Markdown：段落、リスト、表、引用、インラインコード……
表のセルに ok / no / warn と書くと（"ok 承認済み" のように後ろに文字を続けてもよい）✓ / ✗ / ! のバッジになる。

\`\`\`flow LR          ← コードブロックの言語名が部品名。後ろは部品の引数
A -> B
\`\`\`

\`\`\`svg              ← html / svg のコードブロックはそのまま埋め込む。部品で表せない図はここに書く
<svg viewBox="0 0 320 60"><g data-key="待機" data-step="1"><rect x="10" y="10" width="90" height="40" fill="var(--fill)" stroke="var(--ink)"/><text x="55" y="35" text-anchor="middle" fill="var(--ink)">待機</text></g></svg>
\`\`\`

- "## " でパネルを始める。英字の ID は省略できる（A、B、C… を自動で振る）。span でパネルを複数列に広げる。
- 部品の一覧は explain list、各部品の書き方は explain help <部品名>。
- Markdownでは、段落、見出し（#）、リスト（入れ子にできる）、表（区切り行の:で左・中央・右にそろえる）、引用、コードブロック、区切り線（---）を書ける。
  文中では\`コード\`、**太字**、*斜体*、~~取り消し線~~、[リンク](URL)、<URL>、行末の\\による改行を使える。
- Markdownに書いたHTMLのタグは、そのまま文字として表示する。タグを埋め込むときはhtml / svgのコードブロックに書く。
  javascript:で始まるリンクはリンクにせず、書いたままの文字で出す。
- html / svg ブロックの色は、テーマの CSS 変数で書くと明暗とテーマの切り替えに追従する。
  --ink --ink-2 --ink-3（文字）、--line --line-2（線）、--paper --fill --bg（背景）、--accent、--add、--warn、--err、--ok（とそれぞれの -bg）、--font-sans、--font-mono。
- 動画では、html / svg の要素に data-step="N" を付けると N の小さい順に現れる。data-step のない要素は最初から出る。
  data-key="名前" を付けると、ナレーションの [名前] でカメラが寄り、となりの場面の同じ名前の要素へなめらかに動く。
- --static では、html / svg に <script>、on〜 属性、javascript: を書けない。`;

const VIDEO_FORMAT = `動画の原稿の書式（explain video）

---
title: TCP の 3 ウェイハンドシェイク
subtitle: なぜ 3 回なのか          # 省略可。タイトル画面の副題
theme: blueprint                 # blueprint 図面風（既定。explain config の theme に従う）| shadcn カード | 3b1b ダーク
mode: auto                       # auto（OS の設定に従う。MP4 はライト）| light | dark（blueprint + dark は濃紺の図面）
---
> タイトル画面のナレーション（省略可。書かなければタイトル画面を 2.4 秒表示する）

## 両端が待っている
\`\`\`sequence
Client -> Server: SYN
Server -> Client: SYN-ACK
Client -> Server: ACK
\`\`\`
> クライアントが SYN を送り、接続を求める。
> [Server] は SYN-ACK を返す。
> クライアントが ACK を返し、接続が確立する。

- "## " で場面を始める。場面には部品や Markdown（画面）を置き、> で始まる行がナレーション（1 行が 1 拍）。
- N 番目のナレーションが流れるときに、画面の N 番目の手順が現れる。flow / sequence / tree はソースの 1 行が 1 手順。
  timeline、limits、表の行、リスト項目、段落は項目ごとに自動で分ける。手順がナレーションより多いときは各文に均等に割り振る。
  ナレーションが手順より多いときは、余った先頭の文を前置きとして使い、新しい内容は出さない。
- この割り振りは既定値で、原稿で上書きできる。
  > (+2) 文      ← この文で手順を 2 つ出す。(+0) なら何も出さない。場面に 1 つでも (+N) があると、
                   印のない文は手順を 1 つ出し、余った手順は最後の文で出す
  > (pause 1.5s) ← 声も字幕もなしで 1.5 秒止める（(間 1.5秒) とも書ける。30 秒まで）。場面の最後に書くと、次の場面へ移る前に止める
- ナレーションに [名前] と書くと、カメラが同じ名前の要素に寄って強調し、字幕のその語が黄色になる。
- となりあう場面に同じ名前のノードや参加者があると、前の位置から次の位置へなめらかに動く（場面をまたぐ変形）。
- 部品で表せない図は html / svg ブロックで書く。要素に data-step="N" を付けると手順になり、data-key="名前" を付けると [名前] のカメラと場面をまたぐ変形の対象になる（explain help format）。
- 音声：--voice say（既定。macOSのsayで読み上げる）| irodori（Irodori-TTS v5 Smallで読み上げる。環境変数EXPLAIN_IRODORI_DIRに、uv sync済みのIrodori-TTSのリポジトリを指定する）| irodori-cpu（irodoriをGPUがあってもCPUで動かす。音声はirodoriと別にキャッシュする）| off（字幕だけ）。
- 声：--voice-name か explain config set voice-name で選ぶ。sayでは声の名前（Kyokoなど。指定しなければ日本語の声をKyoko、Eddy、Flo、Reedの順に探す）。irodoriとirodori-cpuでは、.wavで終わる値はその録音の声をまね、それ以外は「低めで落ち着いた男性の声」のような声の説明として扱う。
- explain lint <file|-> --video は、音声を合成せずに explain video と同じ規則で原稿を検査する。
- 出力先は ~/.explain/videos/。--mp4 で同じ名前の .mp4 も保存する（Chrome と ffmpeg が必要）。
- ffmpeg があれば、再生ページに埋め込む音声を AAC に圧縮する（なければ WAV のまま）。
- 動画は再生に JavaScript が要るため、--static は使えない。`;

export async function main(argv: string[], io: MainIO = {}): Promise<number> {
  const out = io.stdout ?? process.stdout;
  const err = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  const print: Print = (s = '') => out.write(`${stripControls(s)}\n`);
  const fail: Fail = (s) => err.write(`${stripControls(s)}\n`);

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' },
        'no-open': { type: 'boolean' },
        open: { type: 'boolean' },
        static: { type: 'boolean' },
        'allow-network': { type: 'boolean' },
        watch: { type: 'boolean' },
        theme: { type: 'string' },
        template: { type: 'string' },
        style: { type: 'string' },
        mode: { type: 'string' },
        voice: { type: 'string' },
        'voice-name': { type: 'string' },
        mp4: { type: 'boolean' },
        png: { type: 'boolean' },
        report: { type: 'string' },
        video: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    fail(`✗ 引数を解釈できません：${errorMessage(e)}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals: [cmd, arg, ...rest] } = parsed;
  const opts: CliOptions = values;

  if (opts.version) return print(VERSION), 0;
  if (opts.help || !cmd) return print(USAGE), 0;

  switch (cmd) {
    case 'render':
      if (opts.report !== undefined && opts.report !== 'json') {
        fail(`✗ --report の値 "${opts.report}" は使えません。選択肢：json`);
        return 2;
      }
      if (opts.watch && (opts.png || opts.report)) {
        fail('✗ --watch と --png / --report は一緒に使えません');
        return 2;
      }
      if (opts.watch) return cmdWatch(arg, opts, { print, fail, env, cwd: io.cwd, signal: io.signal });
      return withSource(arg, io, fail, (src) => cmdRender(src, opts, { print, fail, env, cwd: io.cwd, inspect: io.inspect }));
    case 'video':
      if (opts.static) {
        fail('✗ explain video では --static を使えません。動画の再生には JavaScript が必要です');
        return 2;
      }
      return withSource(arg, io, fail, (src) => cmdVideo(src, opts, { print, fail, env, cwd: io.cwd, provider: io.ttsProvider, encodeAudio: io.encodeAudio }));
    case 'lint': return withSource(arg, io, fail, (src) => cmdLint(src, opts, { print, fail }));
    case 'config': return cmdConfig([arg, ...rest].filter((x) => x !== undefined), { print, fail, env });
    case 'cache': return cmdCache(arg, { print, fail, env });
    case 'list': return cmdList(print), 0;
    case 'help': return cmdHelp(arg, { print, fail });
    default:
      fail(`✗ "${cmd}" というコマンドはありません\n\n${USAGE}`);
      return 2;
  }
}

async function withSource(arg: string | undefined, io: MainIO, fail: Fail, fn: (src: string) => number | Promise<number>): Promise<number> {
  if (!arg) {
    fail('✗ 原稿を指定してください。ファイルのパスを渡すか、- で標準入力から読みます');
    return 2;
  }
  let src: string;
  try {
    src = arg === '-' ? await readStream(io.stdin ?? process.stdin) : readFileSync(resolve(io.cwd ?? process.cwd(), arg), 'utf8');
  } catch (e) {
    fail(`✗ 原稿を読めません：${errorMessage(e)}`);
    return 2;
  }
  if (!src.trim()) {
    fail('✗ 原稿が空です');
    return 2;
  }
  return fn(src);
}

async function readStream(stream: AsyncIterable<string | Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// Whether to open automatically: --open (always opens) > --no-open > EXPLAIN_NO_OPEN (other than 0) > CI > the open setting.
export function shouldOpen(opts: Pick<CliOptions, 'open' | 'no-open'>, env: NodeJS.ProcessEnv, config: Partial<Pick<ConfigValues, 'open'>>): boolean {
  if (opts.open) return true;
  if (opts['no-open']) return false;
  if (env.EXPLAIN_NO_OPEN && env.EXPLAIN_NO_OPEN !== '0') return false;
  if (env.CI) return false;
  return config.open !== false;
}

async function cmdRender(src: string, opts: CliOptions, { print, fail, env, cwd, inspect = snapshot }: Context & { inspect?: typeof snapshot }): Promise<number> {
  const json = opts.report === 'json';
  const config = readConfig(env);
  if (config.warning) fail(`! ${config.warning}`);
  const { theme, mode, style } = config.values;
  let result;
  try {
    result = renderDoc(src, { theme: opts.theme, template: opts.template, style: opts.style, mode: opts.mode, static: opts.static }, { theme, mode, style }, { allowNetwork: opts['allow-network'] });
  } catch (e) {
    if (json) return print(JSON.stringify({ ok: false, error: errorJson(e) }, null, 2)), 1;
    return reportError(e, fail);
  }
  const file = writeOutput(result.html, { dir: 'pages', title: result.meta.title, out: opts.out, env, cwd });

  let png: string | null = null;
  let layout: { issues: LayoutIssue[]; truncated: number } | null = null;
  let snapError: string | null = null;
  if (opts.png) {
    png = file.replace(/\.html?$/i, '') + '.png';
    try {
      layout = await inspect(file, png, { env, allowNetwork: opts['allow-network'] });
    } catch (e) {
      if (!(e instanceof ExportError)) throw e;
      png = null;
      snapError = e.message;
    }
  }

  if (json) {
    print(JSON.stringify({
      ok: !snapError,
      file,
      png,
      template: result.meta.template,
      theme: result.meta.theme,
      static: result.static,
      panels: result.stats.panels,
      components: result.stats.components,
      warnings: result.warnings,
      layout: layout && { issues: layout.issues, truncated: layout.truncated },
      ...(snapError ? { error: { message: `画像を作れません：${snapError}` } } : {}),
    }, null, 2));
  } else {
    const comps = Object.entries(result.stats.components).map(([k, v]) => `${k}×${v}`).join(' ');
    print(`✓ ${file}`);
    print(`  ${result.meta.template} · ${result.meta.theme} · パネル ${result.stats.panels} 枚${comps ? ` · ${comps}` : ''}${result.static ? ' · 静的（script なし）' : ''}`);
    printWarnings(result.warnings, print, result.meta.style);
    if (png && layout) {
      print(`✓ ${png}`);
      printLayout(layout, print);
    }
    if (snapError) fail(`✗ 画像を作れません：${snapError}。ページはできています`);
  }
  if (json ? opts.open : shouldOpen(opts, env, config.values)) openFile(file);
  return snapError ? 1 : 0;
}

function printLayout({ issues, truncated }: { issues: LayoutIssue[]; truncated: number }, print: Print): void {
  if (!issues.length) return print('  レイアウト ✓ 問題 0 件');
  print(`  レイアウトの問題 ${issues.length + truncated} 件（原稿を直してから再実行してください）：`);
  issues.forEach((i) => print(`  ${i.panel ? `[${i.panel}] ` : ''}${i.message}`));
  if (truncated) print(`  … ほかに ${truncated} 件`);
}

// The error part of --report json. Mirrors reportError.
function errorJson(e: unknown): Record<string, unknown> {
  if (e instanceof RenderError) return { line: e.line, component: e.component, message: e.message, example: e.example ?? null };
  if (e instanceof ParseError) return { line: e.line || null, message: e.message };
  if (e instanceof LintError) return { message: e.message, warnings: e.warnings };
  throw e;
}

// --watch accepts only a manuscript file. Errors do not stop it; fixing and saving rebuilds the page.
async function cmdWatch(arg: string | undefined, opts: CliOptions, { print, fail, env, cwd, signal }: Context & { signal?: AbortSignal }): Promise<number> {
  if (!arg || arg === '-') {
    fail('✗ --watch には原稿のファイルを指定してください。標準入力は見張れません');
    return 2;
  }
  const file = resolve(cwd ?? process.cwd(), arg);
  const config = readConfig(env);
  if (config.warning) fail(`! ${config.warning}`);
  const { theme, mode, style } = config.values;
  const out = opts.out ? resolve(cwd ?? process.cwd(), opts.out) : null;
  const build = (): string | null => {
    let src: string;
    try {
      src = readFileSync(file, 'utf8');
    } catch (e) {
      fail(`✗ 原稿を読めません：${errorMessage(e)}`);
      return null;
    }
    try {
      const result = renderDoc(src, { theme: opts.theme, template: opts.template, style: opts.style, mode: opts.mode, static: opts.static }, { theme, mode, style }, { allowNetwork: opts['allow-network'] });
      if (out) {
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, result.html);
      }
      print(`✓ ${clock()} 作り直しました · パネル ${result.stats.panels} 枚`);
      printWarnings(result.warnings, print, result.meta.style);
      return result.html;
    } catch (e) {
      try {
        reportError(e, fail);
      } catch {
        fail(`✗ 内部エラー：${(e instanceof Error && e.stack) || e}`);
      }
      return null;
    }
  };

  let stopSignal = signal;
  if (!stopSignal) {
    const ac = new AbortController();
    process.once('SIGINT', () => ac.abort());
    stopSignal = ac.signal;
  }
  try {
    await serveWatch(file, build, {
      signal: stopSignal,
      onListen: (url) => {
        print(`✓ ${url}（原稿を保存すると作り直します。Ctrl+C で終了）`);
        if (shouldOpen(opts, env, config.values)) openFile(url);
      },
    });
  } catch (e) {
    fail(`✗ サーバーを起動できません：${errorMessage(e)}`);
    return 1;
  }
  return 0;
}

async function cmdVideo(
  src: string,
  opts: CliOptions,
  { print, fail, env, cwd, provider: injected, encodeAudio = compressAudio }: Context & { provider?: TtsProvider; encodeAudio?: EncodeAudio | null },
): Promise<number> {
  const config = readConfig(env);
  if (config.warning) fail(`! ${config.warning}`);
  const voice = opts.voice ?? config.values.voice;
  if (!(VOICES as readonly string[]).includes(voice)) {
    fail(`✗ voice の値 "${voice}" は使えません。選択肢：${VOICES.join(' | ')}`);
    return 2;
  }
  let result: Awaited<ReturnType<typeof renderVideo>>;
  let voiceName: string;
  try {
    const provider = injected !== undefined ? injected : pickProvider(voice, { voiceFile: join(ttsCacheDir(env), 'voice.json'), env, voiceName: voiceNameFrom(opts['voice-name'] ?? config.values['voice-name'], cwd ?? process.cwd()), refDir: ttsCacheDir(env) });
    result = await renderVideo(src, {
      provider,
      cacheDir: ttsCacheDir(env),
      defaults: { style: config.values.style, theme: config.values.theme, mode: config.values.mode },
      overrides: { style: opts.style, theme: opts.theme, mode: opts.mode },
      onProgress: (msg: string) => fail(`  ${msg}`),
      encodeAudio,
      allowNetwork: opts['allow-network'],
    });
    voiceName = provider ? provider.name : 'なし（字幕のみ）';
  } catch (e) {
    if (e instanceof TtsError) {
      fail(`✗ 音声を合成できません：${e.message}。--voice off にすると字幕だけで作れます`);
      return 1;
    }
    return reportError(e, fail);
  }
  const file = writeOutput(result.html, { dir: 'videos', title: result.meta.title, out: opts.out, env, cwd });
  print(`✓ ${file}`);
  print(`  video · 場面 ${result.stats.panels} 個 · ナレーション ${result.beats} 文 · ${result.duration.toFixed(1)} 秒 · 音声：${voiceName}`);
  printWarnings(result.warnings, print, result.meta.style);

  if (opts.mp4) {
    const mp4 = file.replace(/\.html?$/i, '') + '.mp4';
    try {
      const started = Date.now();
      await exportMp4(file, mp4, { wav: result.wav, env, allowNetwork: opts['allow-network'], onProgress: (i: number, n: number) => fail(`  MP4 を書き出し中：${i}/${n} フレーム`) });
      print(`✓ ${mp4}（書き出し ${((Date.now() - started) / 1000).toFixed(0)} 秒）`);
    } catch (e) {
      if (!(e instanceof ExportError)) throw e;
      fail(`✗ MP4 を書き出せません：${e.message}。再生ページはできているので、ブラウザでそのまま再生できます`);
      return 1;
    }
  }
  if (shouldOpen(opts, env, config.values)) openFile(file);
  return 0;
}

// --video checks a video script with the same steps explain video takes before it synthesizes the narration.
function cmdLint(src: string, opts: CliOptions, { print, fail }: Pick<Context, 'print' | 'fail'>): number {
  if (opts.style !== undefined && !(CHOICES.style as readonly string[]).includes(opts.style)) {
    fail(`✗ style の値 "${opts.style}" は使えません。選択肢：${CHOICES.style.join(' | ')}`);
    return 2;
  }
  let style: string;
  let warnings: ReturnType<typeof lintDoc>;
  let report: Omit<ReturnType<typeof lintReport>, 'warnings'> = { proseChars: 0, dashHits: 0 };
  try {
    if (opts.video) {
      const { video, warnings: found } = prepareVideo(src, { overrides: { style: opts.style } });
      style = video.meta.style;
      warnings = found;
      if (style !== 'off') report = lintReport(video.doc);
    } else {
      const doc = parseDoc(src);
      style = opts.style ?? doc.meta.style;
      if (style !== 'off') ({ warnings, ...report } = lintReport(doc));
      else warnings = [];
    }
  } catch (e) {
    return reportError(e, fail);
  }
  printWarnings(warnings, print, style);
  if (style !== 'off') {
    print(`  AI っぽさのスコア ${aiScore(warnings, report.proseChars, report.dashHits)}/100（yomiyasu の基準。見直し候補の重み（error 3、warn 2、info 1）を地の文 1,000 字あたりに直して出す目安で、文章の質の点数ではない）`);
  }
  return style === 'strict' && blockingWarnings(warnings).length ? 1 : 0;
}

function printWarnings(warnings: readonly Warning[], print: Print, style: string): void {
  if (style === 'off') return print('  STE 検査はオフです');
  if (!warnings.length) return print('  STE ✓ 警告 0 件');
  print(`  STE 警告 ${warnings.length} 件（原稿を直してから再実行してください）：`);
  warnings.slice(0, MAX_LISTED_WARNINGS).forEach((w) => print(`  ${formatWarning(w)}`));
  if (warnings.length > MAX_LISTED_WARNINGS) print(`  … ほかに ${warnings.length - MAX_LISTED_WARNINGS} 件。すべて見るには explain lint を使ってください`);
}

function reportError(e: unknown, fail: Fail): number {
  if (e instanceof RenderError) {
    fail(`✗ L${e.line} [${e.component}] ${e.message}`);
    if (e.example) fail(`  正しい例：\n${e.example.replace(/^/gm, '    ')}`);
    fail(`  書き方の詳細：explain help ${e.component}`);
    return 1;
  }
  if (e instanceof ParseError) {
    fail(`✗ ${e.line ? `L${e.line} ` : ''}原稿を解析できません：${e.message}`);
    return 1;
  }
  if (e instanceof LintError) {
    fail(`✗ ${e.message}。ページは生成していません：`);
    e.warnings.forEach((w) => fail(`  ${formatWarning(w)}`));
    return 1;
  }
  throw e;
}

const showValue = (v: string | boolean): string => (typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v));

function cmdConfig(args: string[], { print, fail, env }: Omit<Context, 'cwd'>): number {
  const [action, key, value] = args;
  try {
    if (action === 'set') {
      if (key === undefined || value === undefined) throw new ConfigError('使い方：explain config set <キー> <値>');
      print(`✓ ${key} = ${showValue(setConfig(key, value, env))}`);
      return 0;
    }
    if (action === 'get') {
      if (key === undefined || !isConfigKey(key)) throw new ConfigError(`設定項目 "${key}" はありません。使える項目：${Object.keys(CONFIG_KEYS).join(' | ')}`);
      print(showValue(readConfig(env).values[key]));
      return 0;
    }
    if (action === 'reset') {
      resetConfig(key, env);
      print(key ? `✓ ${key} を既定値に戻しました` : '✓ すべての設定を既定値に戻しました');
      return 0;
    }
    if (action !== undefined) throw new ConfigError(`"${action}" という操作はありません。使い方：explain config [set <キー> <値> | get <キー> | reset [キー]]`);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    fail(`✗ ${e.message}`);
    return 2;
  }
  const { values, stored, warning, path } = readConfig(env);
  const shown: Record<string, string | boolean> = values;
  if (warning) fail(`! ${warning}`);
  print(`設定ファイル：${path}`);
  for (const [k, spec] of Object.entries(CONFIG_KEYS)) {
    const mark = k in stored ? '*' : ' ';
    const options = spec.type === 'bool' ? 'on | off' : spec.type === 'string' ? '自由に書く' : spec.choices.join(' | ');
    print(`${mark} ${k.padEnd(7)}${showValue(shown[k]).padEnd(10)}${spec.label}（${options}）`);
  }
  if (env.EXPLAIN_NO_OPEN && env.EXPLAIN_NO_OPEN !== '0') print('注意：環境変数 EXPLAIN_NO_OPEN が有効なため、open の設定より優先されます。');
  print('* はあなたが変更した値です。変更：explain config set <キー> <値>　既定値に戻す：explain config reset [キー]');
  return 0;
}

const voiceNameFrom = (value: string, cwd: string): string => (/\.wav$/i.test(value.trim()) ? resolve(cwd, value.trim()) : value);

const ttsCacheDir = (env: NodeJS.ProcessEnv): string => join(explainHome(env), 'cache', 'tts');
const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function cmdCache(action: string | undefined, { print, fail, env }: Omit<Context, 'cwd'>): number {
  const dir = ttsCacheDir(env);
  const { files, bytes } = cacheStats(dir);
  if (action === 'clear') {
    rmSync(dir, { recursive: true, force: true });
    print(`✓ 音声のキャッシュを消しました（${files.length} 件、${mb(bytes)}）`);
    return 0;
  }
  if (action !== undefined) {
    fail(`✗ "${action}" という操作はありません。使い方：explain cache [clear]`);
    return 2;
  }
  print(`音声のキャッシュ：${dir}`);
  print(`  ${files.length} 件、${mb(bytes)}（上限 ${mb(CACHE_MAX_BYTES)}。超えたら最後に使った時刻が古いものから消す）`);
  print('消す：explain cache clear');
  return 0;
}

function cmdList(print: Print): void {
  print('テンプレート (template):');
  print('  sheet   図面ボード：英字の番号つきパネルをグリッドに並べる。1 画面で全体を見せる（既定）');
  print('  doc     1 段組の解説：上から順に読む。パネルが 3 枚以上なら目次がつく');
  print('  video   解説動画：explain video で作る。書き方は explain help video');
  print('\nテーマ (theme):');
  for (const [name, t] of Object.entries(THEMES)) print(`  ${name.padEnd(10)}${t.label}`);
  print('\n部品（コードブロックの言語名）:');
  for (const c of COMPONENTS.values()) print(`  ${c.name.padEnd(10)}${c.summary}`);
  print('  html/svg  部品で表せない図を自分で書く（explain help format）');
  print('\n部品の書き方：explain help <部品名>　原稿の書式：explain help format');
}

function cmdHelp(name: string | undefined, { print, fail }: Pick<Context, 'print' | 'fail'>): number {
  if (!name) return print(USAGE), 0;
  if (name === 'format') return print(FORMAT), 0;
  if (name === 'video') return print(VIDEO_FORMAT), 0;
  const comp = COMPONENTS.get(name);
  if (!comp) {
    fail(`✗ "${name}" という部品はありません。使えるもの：${[...COMPONENTS.keys()].join(', ')}, format, video`);
    return 2;
  }
  print(`${comp.name} — ${comp.summary}\n\n${comp.syntax}\n\n使いどころ：\n${comp.tips}\n\n例：\n${comp.example}`);
  return 0;
}

function slug(title: string | undefined): string {
  const s = String(title || 'page').trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || 'page';
}

// Write to -o if given, otherwise to EXPLAIN_HOME/<dir>/<title>-<timestamp>.html, and return the written path.
function writeOutput(
  html: string,
  { dir, title, out, env, cwd }: { dir: string; title?: string; out?: string; env: NodeJS.ProcessEnv; cwd?: string },
): string {
  const file = out
    ? resolve(cwd ?? process.cwd(), out)
    : join(explainHome(env), dir, `${slug(title)}-${fileStamp()}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  return file;
}

function openFile(file: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  try {
    spawn(cmd, [file], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch {
    // Failing to open a browser does not affect the output; the path is already printed.
  }
}

// Messages echo text from the manuscript and the page. Drop control characters other than tab and newline so that text cannot send escape sequences to the terminal.
function stripControls(s: string): string {
  return [...s].filter((c) => !isControl(c)).join('');
}

export function isControl(c: string): boolean {
  const n = c.codePointAt(0) ?? 0;
  return (n < 0x20 && c !== '\t' && c !== '\n') || (n >= 0x7f && n <= 0x9f);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
