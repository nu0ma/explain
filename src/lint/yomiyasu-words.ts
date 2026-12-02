// The word rules of yomiyasu (https://github.com/nanaism/yomiyasu) v3.4.1 (_v220_word_findings in scripts/yomiyasu_lint.py):
// calque (types 1-5), metaphor-label, katakana-term, and thin-evaluation. All are info and not scored. The word lists,
// patterns, and conditions follow the original script.
// Changes for explain:
// - Rows come from explain's prose rows, so quotes (video narration) are checked and code blocks are not. The scan text is
//   built from the row's source line the way yomiyasu masks it (container prefix, inline code, link destinations, HTML tags,
//   URLs), and ~~strikethrough~~ and table rows with status no are skipped as in the other rules.
// - The whole-document text (for the technical-document test and the label's body check) is the prose rows joined, since
//   code blocks are not available here.
// - The lists are built in (yomiyasu reads references/lists/ when present; those files hold the same lists).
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

const variants = new WeakMap<RegExp, { g: RegExp; y: RegExp }>();
function variant(re: RegExp, kind: 'g' | 'y'): RegExp {
  let v = variants.get(re);
  if (!v) {
    const base = re.flags.replace(/[gy]/g, '');
    v = { g: new RegExp(re.source, `${base}g`), y: new RegExp(re.source, `${base}y`) };
    variants.set(re, v);
  }
  return v[kind];
}
/** Python's pattern.match(s, pos). */
function matchAt(re: RegExp, s: string, pos: number): RegExpExecArray | null {
  const y = variant(re, 'y');
  y.lastIndex = pos;
  return y.exec(s);
}
/** Python's pattern.search(s, start, end). */
function search(re: RegExp, s: string, start = 0, end = s.length): RegExpExecArray | null {
  const g = variant(re, 'g');
  g.lastIndex = start;
  return g.exec(end < s.length ? s.slice(0, end) : s);
}
/** Python's pattern.finditer(s, start, end) for patterns that cannot match empty. */
function findAll(re: RegExp, s: string, start = 0, end = s.length): RegExpExecArray[] {
  const g = variant(re, 'g');
  const text = end < s.length ? s.slice(0, end) : s;
  const out: RegExpExecArray[] = [];
  g.lastIndex = start;
  for (let m = g.exec(text); m; m = g.exec(text)) {
    out.push(m);
    if (m[0] === '') g.lastIndex++;
  }
  return out;
}
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byLength = (words: Iterable<string>): string[] => [...new Set(words)].sort((a, b) => b.length - a.length);
const alternation = (words: Iterable<string>): RegExp => new RegExp(byLength(words).map(escapeRe).join('|'));
const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);
const countOf = (text: string, piece: string): number => text.split(piece).length - 1;
const unique = (items: readonly string[]): string[] => [...new Set(items)];

const isKanji = (c: string): boolean => (c >= '一' && c <= '龥') || '々〆ヵヶ'.includes(c);
const isKatakana = (c: string): boolean => (c >= 'ァ' && c <= 'ヴ') || c === 'ー';
const isHiragana = (c: string): boolean => c >= 'ぁ' && c <= 'ん';
const isWordChar = (c: string): boolean => isKanji(c) || (c >= 'ァ' && c <= 'ヴ');
const isAsciiAlnum = (c: string): boolean => /^[A-Za-z0-9]$/.test(c);
const isAlnum = (c: string): boolean => isAsciiAlnum(c) || (c >= '０' && c <= '９') || (c >= 'Ａ' && c <= 'Ｚ') || (c >= 'ａ' && c <= 'ｚ');

const SUGGESTION = '文脈を見て、誰が何をどうするかを書き直すか確かめる。文字どおりの意味や定着した言い方なら残してよい';
const CALQUE_TYPE_NAMES: Record<number, string> = {
  1: '型1: 機械やシステムが人の動作をする言い方',
  2: '型2: 実物の名前の代わりに場所のたとえを使う名詞',
  3: '型3: 英語の言い方を一語ずつ写した句',
  4: '型4: 英語の短い術語に当てた漢字1字の名詞',
  5: '型5: 英語の術語に当てた2字以上の名詞',
};
const quoted = (items: readonly string[]): string => items.map((w) => `「${w}」`).join('');
const info = (line: number, rule: LintRule, message: string, found: readonly string[]): LintWarning => ({
  line, rule, message, suggestion: SUGGESTION, severity: 'info', words: found,
});

const V220_QUOTES = /“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’/g;
const V220_IDENTIFIER = /(?<![A-Za-z0-9])[A-Za-z0-9]+(?:[_./\\][A-Za-z0-9]+)+[_./]?|(?<![a-z])[a-z]+[A-Z][A-Za-z0-9]*|[_./\\][A-Za-z0-9_]+/g;
const V220_SENTENCE = /[^。．！？!?|｜]+[。．！？!?]*/g;
const spaces = (s: string): string => ' '.repeat(s.length);

/** Masks balanced 「」『』[] including nesting (yomiyasu's _mask_quoted_segments). */
function maskQuoted(text: string): string {
  const closing: Record<string, string> = { '「': '」', '『': '』', '[': ']' };
  const stacks: Record<string, number[]> = { '」': [], '』': [], ']': [] };
  const changes = new Map<number, number>();
  for (const m of text.matchAll(/[「」『』[\]]/g)) {
    const c = m[0];
    if (c in closing) stacks[closing[c]].push(m.index);
    else if (stacks[c].length) {
      const start = stacks[c].pop() as number;
      changes.set(start, (changes.get(start) ?? 0) + 1);
      changes.set(m.index + 1, (changes.get(m.index + 1) ?? 0) - 1);
    }
  }
  if (!changes.size) return text;
  let out = '';
  let depth = 0;
  let cursor = 0;
  for (const point of [...changes.keys()].sort((a, b) => a - b)) {
    const change = changes.get(point) as number;
    if (!change) continue;
    out += depth ? ' '.repeat(point - cursor) : text.slice(cursor, point);
    cursor = point;
    depth += change;
  }
  return out + (depth ? ' '.repeat(text.length - cursor) : text.slice(cursor));
}

const CONTAINER = /^[ \t]*(?:>[ \t]?)*(?:(?:[-*+]|\d+[.)])[ \t]+)?/;
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
const HTML_TOKEN = /<(?:\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?|!--[\s\S]*?--)>/y;
const BARE_URL = /(?:https?:\/\/|www\.)[^\s<]*/y;

function linkEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
    else if (c === '\n') return -1;
  }
  return -1;
}

/** The source line with what yomiyasu's _prose_visible_text masks turned into spaces. */
function visibleText(row: ProseRow): string {
  const raw = row.raw;
  const out = raw.split('');
  const mask = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(to, out.length); i++) out[i] = ' ';
  };
  if (row.kind !== 'heading' && row.kind !== 'table') mask(0, CONTAINER.exec(raw)?.[0].length ?? 0);
  const brackets: number[] = [];
  for (let pos = 0; pos < raw.length;) {
    const c = raw[pos];
    if (c === '\\' && /[!-/:-@[-`{-~]/.test(raw[pos + 1] ?? '')) {
      pos += 2;
      continue;
    }
    if (c === '`') {
      let end = pos + 1;
      while (raw[end] === '`') end++;
      const fence = raw.slice(pos, end);
      let close = raw.indexOf(fence, end);
      while (close >= 0 && raw[close + fence.length] === '`') {
        let next = close;
        while (raw[next] === '`') next++;
        close = raw.indexOf(fence, next);
      }
      if (close >= 0) {
        mask(pos, close + fence.length);
        pos = close + fence.length;
      } else pos = end;
      continue;
    }
    if (c === '~' && raw.startsWith('~~', pos)) {
      const close = raw.indexOf('~~', pos + 2);
      if (close > pos + 2) {
        mask(pos, close + 2);
        pos = close + 2;
        continue;
      }
    }
    if (c === '<') {
      const m = matchAt(AUTOLINK, raw, pos) ?? matchAt(HTML_TOKEN, raw, pos);
      if (m) {
        mask(pos, pos + m[0].length);
        pos += m[0].length;
        continue;
      }
    }
    if (c === '[') brackets.push(pos);
    else if (c === ']' && brackets.length) {
      const open = brackets.pop() as number;
      if (raw[pos + 1] === '(') {
        const end = linkEnd(raw, pos + 1);
        if (end > 0) {
          if (open > 0 && raw[open - 1] === '!') mask(open - 1, end);
          else mask(pos + 1, end);
          pos = end;
          continue;
        }
      }
    }
    if ((c === 'h' || c === 'w') && (raw.startsWith('http://', pos) || raw.startsWith('https://', pos) || raw.startsWith('www.', pos))) {
      const m = matchAt(BARE_URL, raw, pos);
      if (m && !(raw.startsWith('www.', pos) && pos && !/[\s*_~(]/.test(raw[pos - 1]))) {
        let end = pos + m[0].length;
        while (end > pos && '?!.,:*_~'.includes(raw[end - 1])) end--;
        let excess = countOf(raw.slice(pos, end), ')') - countOf(raw.slice(pos, end), '(');
        while (excess-- > 0 && raw[end - 1] === ')') end--;
        mask(pos, end);
        pos = Math.max(end, pos + 1);
        continue;
      }
    }
    pos++;
  }
  return out.join('');
}

/** The text the word rules look at (yomiyasu's _v220_scan_text): quotes and identifiers become spaces. */
function scanText(row: ProseRow): string {
  let text = visibleText(row).replaceAll('__', '').replaceAll('*', '');
  if (/[「『[]/.test(text)) text = maskQuoted(text);
  if (/[“"‘]/.test(text)) text = text.replace(V220_QUOTES, spaces);
  return text.replace(V220_IDENTIFIER, spaces);
}

const CALQUE_SUBJECTS = words(
  'ジョブ 処理 バッチ サーバー サーバ システム API 関数 スクリプト キュー ワーカー '
  + 'プロセス モジュール 設定 鍵 ミドルウェア クライアント ビルド エージェント フック クエリ '
  + 'チェック インデックス キャッシュ ライブラリ プログラム アプリ サービス ツール コマンド '
  + 'パイプライン ルーター ロードバランサー ゲートウェイ プロキシ データベース DB Webhook ボット '
  + 'クローラー スケジューラー コンテナ ノード クラスター センサー 端末 デバイス 機器 装置 '
  + '受信側 送信側 監視 ファイアウォール フィルター パーサー コンパイラ リンター エンジン ブラウザ '
  + 'プラグイン 拡張機能 バックエンド フロントエンド テスト 体重計 計測器 cron CI ',
);
const SUBJECT_ALTERNATION = byLength(CALQUE_SUBJECTS).map(escapeRe).join('|');
const PERSON_END_WORDS = '者|員|人|さん|様|さま|氏|チーム|部|課|室|班|係|担当|会社|社|陣|部門|部署';
const CALQUE_SUBJECT_WORD = new RegExp(`(?<![A-Za-z])(?:${SUBJECT_ALTERNATION})`);
const CALQUE_SUBJECT_EXT = 6;
const CALQUE_SUBJECT_PARTICLES = ['こそ', 'は', 'が', 'も'];
const CALQUE_PERSON_SUBJECT = new RegExp(`(?:${PERSON_END_WORDS}|私|僕|わたし|ぼく|我々|皆さん|みなさん|お客様|彼|彼女|あなた)(?:は|が|も|こそ)`);
const CALQUE_PERSON_EXT = new RegExp(`(?:${PERSON_END_WORDS})$`);
const CALQUE_VERBS: readonly (readonly [string, string])[] = [
  ['拾う', '拾(?:う|い|わ|っ[てた]|え|お)'],
  ['引き込む', '引き込(?:む|み|ん|ま|め)'],
  ['引く', '(?<!差し)引(?:く|い[てた]|か(?:な|ず|れ)|き(?=[ぁ-ん])|け(?=[ぁ-ん]))'],
  ['通す', '(?<!を)通(?:す|し(?=[ぁ-ん])|さ(?:な|ず|せ))'],
  ['通る', '通(?:る|り(?=[ぁ-ん])(?![にのだでがはをもと])|ら(?:な|ず)|っ[てた]|れ(?=[ぁ-ん]))'],
  ['効く', '効(?:く|き(?=[ぁ-ん])|か(?:な|ず)|い[てた]|け(?=[ぁ-ん]))'],
  ['響く', '響(?:く|き(?=[ぁ-ん])|か(?:な|ず)|い[てた]|け(?=[ぁ-ん]))'],
  ['足す', '足(?:す|し(?=[ぁ-ん])|さ(?:な|ず|れ)|せ(?=[ぁ-ん]))'],
  ['抱える', '抱え(?:る|て|た|ま|な|ず|込)'],
  ['見張る', '見張(?:る|り|っ[てた]|ら|れ)'],
  ['食う', '食(?:う|い(?=[ぁ-ん])|わ(?:な|ず|れ)|っ[てた])|食べ(?:る|て|た|ま|な|ず|られ)'],
  ['受け止める', '受け止め'],
  ['飲み込む', '[飲呑]み込(?:む|み|ん|め|ま)'],
  ['覚える', '覚え(?:る|て|た|ま|な|ず|させ|られ)'],
  ['忘れる', '忘れ(?:る|て|た|ま|な|ず|られ)'],
  ['投げる', '投げ(?:る|て|た|ま|な|ず|込|つけ|られ)'],
  ['叩く', '叩(?:く|き(?=[ぁ-ん])|か(?:な|ず|れ)|い[てた])'],
  ['話す', '話(?:す|し(?=[ぁ-ん])|さ(?:な|ず)|せ(?=[ぁ-ん]))'],
  ['喋る', '喋(?:る|り|ら|っ[てた]|れ)'],
  ['助ける', '助け(?:る|て|た|ま|な|ず|られ)'],
  ['手伝う', '手伝(?:う|い|わ|っ[てた]|え)'],
  ['気にする', '気に(?:す|し|せ|さ)'],
  ['怒る', '怒(?:る|り(?=ま)|ら|っ[てた])'],
  ['文句を言う', '文句を(?:言|い)'],
];
const CALQUE_COMPOUND_OK = new Set(['引き込む', '抱える', '見張る', '受け止める', '飲み込む', '覚える', '忘れる', '投げる', '喋る', '助ける', '手伝う', '文句を言う']);
const CALQUE_VERB_EACH = CALQUE_VERBS.map(([name, pattern]) => ({
  stem: pattern.replace(/^(?:\(\?<![^)]*\))*(?:\[[^\]]*\])?/, '')[0],
  name,
  re: new RegExp(pattern),
}));
const CALQUE_VERB_STEMS = new Set(CALQUE_VERB_EACH.map((v) => v.stem));
const ESTABLISHED_ADVERB = `、?(?:(?:${byLength(['すべて', '全部', '全て', '無事に', '無事', 'まだ', 'もう', 'ちゃんと', 'きちんと', 'しっかり',
  'うまく', 'よく', '正しく', '問題なく', 'なかなか', 'いつも', '必ず', '全然', '一度で', '最後まで']).join('|')})、?){0,2}`;
// Python's \w matches any letter or digit, hence the u flag and \p classes.
const CALQUE_ESTABLISHED_TYPE1 = new RegExp([
  `テスト(?:が|は|も)${ESTABLISHED_ADVERB}通`,
  `テスト(?:一式)?[0-9０-９]*件?(?:が|は|も)(?:[0-9０-９]+件(?:とも|すべて)?|\\s?[A-Za-z][\\p{L}\\p{N}_.\\-]{0,15}\\s?で)?${ESTABLISHED_ADVERB}\\s?通`,
  `(?:ビルド|CI|コンパイル|審査|申請|予算|企画|法案|稟議|認証|筋|話|声|意見|理屈|名前|電気|電流)\\s?(?:が|は|も)${ESTABLISHED_ADVERB}通`,
  '[Pp][Ii][Nn][Gg]\\s*(?:が|は|も)\\s*通', '疎通',
  `(?:キャッシュ|インデックス|薬|ブレーキ|冷房|暖房|エアコン|設定|オプション|フラグ|権限|フック|上限)\\s?(?:が|は|も)${ESTABLISHED_ADVERB}効`,
  '(?:設定|オプション|フラグ|権限|フック|上限|ルール|規則)\\s?(?:が|は|も)、?[^。]{0,30}?に(?:も)?効',
  '(?:声|音|ノイズ|電波|信号|振動)を拾',
  '(?:誤り|誤字|脱字|表現|候補|エラー|警告|違反|表記ゆれ|変更|差分)を[^。、]{0,6}拾',
  'から[^。、]{0,15}(?:額|数|値|分|量|費|料|金|点|[0-9０-９]+)を引(?:く|き|い|か)',
  '(?:線|辞書|くじ|クジ|風邪|かぜ|手|目|注意|関心|興味|気|幕|身|糸|尾|図|グラフ|罫線|下線|傍線|カーテン|ブラインド)を引',
  '落とし物を拾', '(?:例外|エラー|exception|Exception)を投げ',
  '(?:課題|問題|負債|リスク|不安|悩み|弱点|欠陥|バグ|不具合|矛盾)を(?:多く|いくつも|たくさん)?抱え',
].join('|'), 'u');
const CALQUE_KANA_RUN = /[ぁ-ん]*/;
const CALQUE_SUBJECT_REACH = 30;
const CALQUE_SUBJECT_BREAK = /[（()）「」『』→←]/;
const CALQUE_REQUEST = ['てください', 'て下さい', 'てくださ', 'いでくださ', 'いで下さ', 'なさい', 'ましょう', 'てほしい', 'て欲しい', 'ていただ', 'てもらえ'];
const CALQUE_ATTRIBUTIVE_END = ['た', 'る', 'う', 'く', 'す', 'つ', 'む', 'ぶ', 'ぐ', 'だ', 'ない', 'いる'];

const CALQUE_PLACE_ALWAYS = /受け口|(?:向け|用)の口|(?:出す|受ける|受け取る|返す|渡す|発行する)口(?=[はがをにでもへと、。]|$)/;
const CALQUE_PLACE_CONTEXT = /(?:入り?口|出口|窓口|玄関口?|関所|関門|裏口|勝手口|抜け道|裏道|通り道|合流地点|合流点|防波堤|砦)|の口(?=[はがをにでもへと、。]|$)/;
const CALQUE_PLACE_REAL = new RegExp(
  '(?:駅|正面|[東西南北]|番|建物|ビル|店|会場|公園|館|門|地下|トンネル|洞窟|港|校舎|病院|施設|部屋|通用|非常|改札|階段'
  + '|空港|ホーム|ホール|劇場|球場|庭|家|屋敷|森|山|川|村|町|街|道|高速|本館|別館|棟|フロア|階'
  + '|(?:サーバー?|マシン|コンピューター?|電算|計算機)(?:ルーム|室)|データセンター)の?$',
);
const CALQUE_PLACE_REAL_DOC = new RegExp(
  '(?:ルーム|室|センター|オフィス|倉庫|工場|店舗|売り場|ロビー|受付|玄関|フロント|(?:[東西南北]|正面|裏|表|反対|道路|線路)側'
  + '|(?:駐車|駐輪|乗り|広|運動|工事)場|鉄|トイレ|学校|社屋|建屋|非常用|団地|園|マンション|通路)の?$',
);
const CALQUE_ENTRY_WAIT = /の前(?:の|(?:で|に)(?:は、?)?(?:お?待|集ま|並|立))/;
const CALQUE_PLACE_ORG = new RegExp(
  '(?:部|課|室|係|局|センター|デスク|担当|相談|問い合わせ|問合せ|受付|事務所|事務局|総合|専用|役所|役場|銀行|郵便局'
  + '|市役所|区役所|窓口|申請|手続き|手続)の?$',
);
const CALQUE_MOUTH_REAL = /(?:人|彼|彼女|私|僕|子|犬|猫|魚|鳥|瓶|びん|袋|ボトル|缶|容器|鍋|壺|樽|筒|穴|管|ホース|川|洞窟|トンネル|火山|傷|蛇)の口$/;
const CALQUE_MOUTH_IDIOM = /口(?:に合|が(?:堅|固|軽|悪|うま|上手|重|滑|すべ|裂)|を(?:出|挟|はさ|開|ひら|閉|とざ|揃|そろ|つぐ|きく|利|割))/;
const CALQUE_TECH = new RegExp(
  `(?<![A-Za-z])(?:${SUBJECT_ALTERNATION}`
  + '|データ|URL|リクエスト|レスポンス|接続|通信|トラフィック|ログイン|認証|ポータル|ページ|画面|サイト|フォーム'
  + '|アドレス|ポート|エンドポイント|ネットワーク|テーブル|ファイル|ログ|エラー|通知|CSV|JSON|HTTP|送信|受信|集計|決済'
  + '|リポジトリ|コード|メソッド|クラス|インターフェース|SDK|トークン|パケット|イベント|メッセージ|ドライブ|チャンネル)',
);
const CALQUE_DOC_TECH_MIN = 5;
const CALQUE_DOC_TECH_GENERAL = new Set(words(
  '画面 通知 メッセージ イベント サイト フォーム チャンネル ページ 送信 受信 ポータル アドレス ログイン 集計 決済 '
  + 'ドライブ ファイル データ コード 設定 チェック テスト 監視 ツール サービス アプリ 端末 機器 装置 デバイス 処理 '
  + 'センサー 体重計 計測器 エラー 鍵 テーブル クラス',
));
const CALQUE_ENTRY_FLOW = /(?:の前|を通|に通|へ通|に集め|へ集め|にまとめ|へまとめ|に届|へ届|で受け|を経由|から入)/;
const CALQUE_ENTRY_SUBJECT = /(?:要求|呼び出し|リクエスト|トラフィック|パケット|接続|通信)(?:は|も)/;
const CALQUE_ORG_WORDS = ['センター', 'デスク', '担当', '事務局'];
const CALQUE_ORG_SUFFIXES = '部課室係局班';
const CALQUE_CODE = /(?<![A-Za-z])(?:モジュール|関数|クラス|API|エンドポイント|サーバー|サーバ|コード|ライブラリ|メソッド|インターフェース|SDK|ミドルウェア|プロキシ|ゲートウェイ)/;
const CALQUE_SAKI_KANJI = ['着地', '着弾', '漂着', '逃走', '終着', '着陸', '落下'];
const CALQUE_SAKI_TAIL = 'しせげけめりちきぎびみいえねべれじ';
const CALQUE_ESTABLISHED_SAKI = words(
  '宛先 宛て先 送信先 受信先 保存先 接続先 連絡先 取引先 依存先 問い合わせ先 問合せ先 '
  + '回し先 割り振り先 振り分け先 立ち寄り先 働き先 通い先 務め先 引き合い先 取り寄せ先 借り先 貸し先 '
  + '問合わせ先 提出先 申請先 申込先 申し込み先 照会先 相談先 通報先 報告先 連携先 格納先 '
  + '出力先 入力先 書き込み先 読み込み先 書き出し先 取り込み先 移動先 移行先 遷移先 参照先 '
  + '呼び出し先 配信先 通知先 公開先 共有先 掲載先 展開先 導入先 設置先 登録先 記録先 保管先 '
  + '退避先 返却先 回収先 引き取り先 引き継ぎ先 譲渡先 売却先 取得先 利用先 適用先 反映先 '
  + '割り当て先 割当先 代入先 転送先 送付先 返送先 請求先 支払先 支払い先 振込先 振り込み先 '
  + '入金先 送金先 投資先 融資先 寄付先 預け先 預入先 勤務先 勤め先 所属先 配属先 委託先 '
  + '外注先 発注先 受注先 仕入先 仕入れ先 購入先 調達先 供給先 納品先 納入先 出荷先 配送先 '
  + '配達先 届け先 送り先 販売先 輸出先 輸入先 取材先 派遣先 出向先 転勤先 赴任先 就職先 '
  + '転職先 進学先 留学先 旅行先 出張先 訪問先 避難先 移住先 越し先 滞在先 宿泊先 行き先 '
  + '得意先 嫁ぎ先 落ち着き先 引受先 受け入れ先 受入先 実習先 研修先 見学先 紹介先 取次先 '
  + '接種先 通院先 入院先 搬送先 転院先 飛び先 戻り先 移し先 写し先 優先 通信先 同期先 '
  + '複製先 複写先 配置先 配備先 配布先 発行先 発送先 発信先 着信先 返信先 回答先 問合先 '
  + '移転先 移設先 転居先 引越先 誘導先 案内先 相手先 顧客先 契約先 提携先 協力先 加盟先 '
  + '参加先 出資先 移籍先 異動先 転属先 採用先 応募先 投稿先 寄稿先 掲示先 提供先 供与先 '
  + '貸与先 買収先 寄贈先 支援先 返金先 引落先 引き落とし先 外出先 観光先 持参先 届出先 '
  + '表示先 書込先 読込先 待避先 復元先 復旧先 切替先 置換先 変換先 変更先 更新先 追加先 '
  + '代替先 委任先 依頼先 請負先 受託先 移管先 電話先 通話先 玄関先 納め先 戻し先 預かり先 '
  + '付け先 込み先 出し先 入れ先 渡し先 継ぎ先 替え先 換え先 向け先 扱い先 一足先 '
  + '掛かり先 係り先 掛り先 修飾先 '
  + '少し先 一つ先 二つ先 三つ先 ひとつ先 以上先 以下先 ',
);
const CALQUE_SAKI_TIME = /[年月日週間時分秒歩手里キロメートル]先$|[たうくるだつむぬぶぐす]先$/;

// Words that make 「効く」 literal (medicine, air conditioning, seasoning), from yomiyasu's metaphor_verb rule.
const KIKU_LITERAL_NEAR = '薬|剤|(?<=[0-9０-９数一二三四五六])錠|抗生物質|ワクチン|注射|点滴|麻酔|湿布|漢方|治療|鍼|ツボ|マッサージ|サプリメント|サプリ'
  + '|服用|服薬|内服|接種|症状|頭痛|腰痛|肩こり|肩凝り|花粉症|風邪|二日酔い|鼻炎|乾燥肌|肌荒れ|便秘|むくみ|筋肉痛|痛み'
  + '|日焼け止め|保湿|肥料|カフェイン|コーヒー|アルコール|酒|(?<!気の)毒'
  + '|冷房|暖房|エアコン|クーラー|ヒーター|空調|除湿|床暖房|床暖|ストーブ|冷蔵|冷凍|扇風機|冷え|入浴|湯船|風呂|温泉'
  + '|ブレーキ|制動|サスペンション|グリップ'
  + '|わさび|ワサビ|山葵|塩加減|塩気|塩味|塩分|塩|胡椒|こしょう|コショウ|スパイス|辛子|カラシ|出汁|香辛料|調味料|酢'
  + '|生姜|ショウガ|山椒|唐辛子|七味|柚子|ハーブ|ミント|にんにく|ニンニク|レモン|炭酸'
  + '|隠し味|酸味|辛味|辛み|辛さ|甘さ|甘み|甘味|酸っぱさ|苦味|苦み|旨味|うま味|風味|香り(?!づけ|付け)|味付け|味つけ'
  + '|(?<![一-龥々])味';
const KIKU_LITERAL_SOFTWARE = '(?<![A-Za-z])(?:ABS|JIT)|キャッシュ|インデックス|圧縮|最適化|プリフェッチ|チューニング|設定の変更|設定変更';
const KIKU_LITERAL = `${KIKU_LITERAL_NEAR}|${KIKU_LITERAL_SOFTWARE}`;
const KIKU_CONTEXT = '飲んで|飲んだ|飲む|飲め|飲み(?:始め|はじめ|続け)|飲ませ|飲み物|飲み方|食後|食前|就寝前|用法|用量|効き目は個人差|個人差';
const KIKU_STOP = '、，,。．！？!?';
const KIKU_LITERAL_SUBJECT = new RegExp(`(?:${KIKU_LITERAL})(?:(?:が|は|も|こそ|の|に|って|として)[、，,]?|[、，,])[^${KIKU_STOP}を]{0,10}$`);
const KIKU_CONTEXT_RE = new RegExp(`(?:${KIKU_LITERAL}|${KIKU_CONTEXT})(?![一-龥々ァ-ヴーA-Za-z])`);
const KIKU_CONTEXT_NEAR = new RegExp(`(?:${KIKU_LITERAL_NEAR}|${KIKU_CONTEXT})(?![一-龥々ァ-ヴーA-Za-z])`);
const KIKU_TIMING = /(?:[0-9０-９]+|数|半)\s*(?:分|時間)(?:間)?(?=ほど|くらい|ぐらい|程度|後|以内|経|たつ|たっ|で|もすると|もしないうち)/;

const CALQUE_PHRASES: readonly (readonly [string, string])[] = [
  ['足すものがない', '足すもの(?:が|は|も)(?:ない|ありません|なかった|ありませんでした|何もない)'],
  ['価値を足す', '価値を足'],
  ['失効が効く', '失効が効'],
  ['から効く', '(?:日|月|年|週|請求|分|回|以降|翌[日月週年]|来[月週年]|明日|今日|本日|次回)から効(?:く|き(?=[ぁ-ん])|い[てた])'],
  ['時間を取る', '(?<![0-9０-９])[0-9０-９]+(?:[.．][0-9０-９]+)?\\s*(?:ミリ秒|秒|分|時間)を取(?:る|り|っ|ら)'],
  ['意味をなす', '意味を(?:なす|成す|なし|成し)(?!てい?な|ませ|えな|得な)'],
  ['針を動かす', '針を(?:ほとんど|大きく|少し|まったく|全く|あまり)?動か'],
  ['ステップを取る', 'ステップを取'],
  ['所有権を持つ', '(?:問題|課題|タスク|機能|サービス|障害|不具合|チケット|作業|プロジェクト|コード|モジュール)(?:に(?:は|ついては)|の)、?[^。]{0,12}所有権を持'],
  ['違いを作る', '違いを作'],
  ['手を伸ばす', '(?:部|課|室|チーム|担当者?|窓口|サポート|事務局|私たち|弊社|当社|我々)(?:まで|に|へ)(?:お?気軽に)?手を伸ば'],
  ['ライブになる', 'ライブに(?:な|し)'],
  ['同じページにいる', '同じページ(?:の上)?に(?:い|立|そろ|揃)'],
  ['水を試す', '水を試'],
  ['透明に', '(?:にとって|に対して|から見て|からは)透明に|透明に(?:行われ|動作|処理|移行|切り替|動|扱)'],
  ['場所を取る', 'で場所を取(?:る|り|っ)'],
  ['ループを閉じる', 'ループを閉じ'],
  ['ループに入れる', 'ループに(?:入れ|入っ|加え)'],
  ['駆動される', '(?:データ|数字|数値|指標|顧客|ユーザー|利用者|テスト|仕様)に駆動され'],
  ['配達する', '(?:数字|数値|結果|成果|価値|売上|利益|成長|体験)を配達'],
  // yomiyasu's pattern ends with (?![^。]*(?:描|画家|美術|展示|額|飾)); calqueType3 checks that once per sentence (BIG_PICTURE_ART).
  ['大きな絵', '大きな絵(?:を|が|で|の中)'],
  ['インパクトを持つ', 'インパクトを持'],
  ['決定を作る', '決定を作'],
  ['質問を持つ', '質問を持(?:っ|ち|つ)'],
  ['真剣に取る', '真剣に取(?:る|り|っ|ら)'],
  ['目を保つ', '目を保'],
  ['テーブルに置く', '(?:案|提案|選択肢|アイデア|条件|議題)を[^。]{0,6}テーブルに(?:置|載せ|乗せ|出)'],
  ['次のレベルに', '次のレベルに(?:引き上げ|持っていく|押し上げ|連れて)'],
  ['機械どうし', '機械(?:どうし|同士)(?:の|で|が|は|を|に)'],
  ['ときに効く', '(?:とき|際|場合|うえ|上)に(?:いちばん|特に|大きく|強く)?効(?:く|き(?=[ぁ-ん])|い[てた])'],
  ['に響く', '(?:クライアント|サーバー?|性能|応答|処理|ユーザー|利用者|ダッシュボード|システム|速度|画面|負荷|料金|費用|コスト|請求)(?:の[^。、]{0,6})?に(?:まで|も)?響(?:く|き|い|か)'],
  ['データを引く', '(?:データ|ログ|レコード|設定|履歴)を(?:[^。、]{0,6})?(?<![間割])(?<!差し)引(?:く|き(?![出継続受取渡伸上下ず合寄止戻抜締起換替])|い|か|け)'],
  ['書き込みが通る', '(?:書き込み|読み込み|書き換え|削除|更新|操作|アクセス)(?:も|が|は)(?:[^。、]{0,4}[ぁ-ん])?通(?:る|り(?=[ぁ-ん])(?![にのだでがはをもと])|っ|ら|れ)'],
  ['ターン', '(?:毎|(?<![0-9０-９一二三])[0-9０-９一二三]+|各|次の|前の|同じ)ターン(?![ァ-ヴー])'],
  ['ここで効くのが', '(?:ここで|そこで|このとき|その場面で|最後に|ここから)[、，,]?効(?:く|いてくる)の(?:が|は)'],
  ['レベルの', '(?:リポジトリ|プロジェクト|ワークスペース|組織|ファイル)\\s?レベルの(?!高|低|差|違|向上|底上げ)(?=[一-龥々ァ-ヴーA-Za-z])'],
  ['テーブルにある', '(?<![一-龥々ァ-ヴーA-Za-z0-9\\s　の])テーブル(?:の上)?に(?:あ(?:る|り)|載って|乗って|載せ|乗せ)'],
];
const CALQUE_PHRASE = new RegExp(CALQUE_PHRASES.map(([, p]) => `(?:${p})`).join('|'));
const CALQUE_PHRASE_EACH = CALQUE_PHRASES.map(([name, p]) => ({ name, re: new RegExp(p) }));
const BIG_PICTURE_ART = /描|画家|美術|展示|額|飾/g;
const CALQUE_PHRASE_VERB: Record<string, string> = { ときに効く: '効く', に響く: '響く', データを引く: '引く', 書き込みが通る: '通る', ここで効くのが: '効く' };
const CALQUE_MATTERS_FOCUS = new RegExp(`[、，,]?[^。、，,]{0,8}?(?:${KIKU_LITERAL})(?:です|でした|だ|だった|である)?[。．！!]*$`);
const CALQUE_TABLE_SUBJECT = /(?:(?<![答図草文])案|選択肢|提案|議題|条件)(?:は|が|も|だけが|こそ)[、，,]?[^。]{0,20}$/;
const CALQUE_TABLE_ATTRIBUTIVE = /(?:いる|いた|おり)?[一-龥々ァ-ヴーA-Za-z0-9]/;
const CALQUE_TURN_CONTEXT = /指示|会話|依頼|プロンプト|モデル|エージェント|LLM|Claude|Codex|ツール|呼び出|読み込|応答|返答|トークン|コンテキスト|セッション/;
const CALQUE_TURN_GAME = /ゲーム|カード|山札|手札|プレイヤー|将棋|囲碁|チェス|手番|モンスター|敵|攻撃|対戦|駒|盤/;
const CALQUE_KIKU_DECIDE = /構成|設計|選ぶ|選び|決め|判断|見積|運用|導入|移行|方針|検討/;
const CALQUE_HIBIKU_LITERAL = /(?:心|胸|耳|琴線)に(?:まで|も)?響|(?:音|声|鐘|足音|歌)(?:が|は|も)/;
const CALQUE_HIBIKU_ALL = /(?<![安完健保万不十])全(?!然|く|体として|体的)[^。、のをがは\s]{1,6}に(?:まで|も)?響(?:く|き|い|か)/;
const CALQUE_HIBIKU_ALL_LITERAL = new RegExp(
  '(?:(?<![一-鿿])(?:話|音|声|歌|鐘|雷)|言葉|一言|スピーチ|訓示|あいさつ|挨拶|ニュース|演説|呼びかけ|呼び掛け|思い|想い|理念'
  + '|名声|名曲|痛み|衝撃|振動|揺れ|アラーム|アラート|サイレン|警報|ベル|チャイム|ブザー|汽笛|放送|アナウンス|メロディー|うなり'
  + '|着信|爆音|騒音|低音|足音|大声|拍手|歓声)(?:が|は|も)(?!け)',
);
const CALQUE_HIBIKU_MACHINE = new RegExp(
  '(?:券売|貸出|貸し出し|発券|自販|自動販売|複合|印刷|洗濯|精算|改札|読取|読み取り|端末|飛行|旅客|撮影|計算|工作|送風|空調'
  + '|掃除|乾燥|食洗|発電|充電|交換|配膳|給湯|注文|受付|両替|入金|出金|預け払い|搬送|仕分け|検品|梱包|包装|成形|射出|切削|溶接'
  + '|検査|測定|計測|加工|[0-9０-９]+号)機|機械',
);
const CALQUE_HIBIKU_ALL_NOUN = new RegExp(
  '(?:[一-鿿ァ-ヴー]{0,3}(?:音|声|音量)|言葉|話|一言|スピーチ|訓示|あいさつ|挨拶|メッセージ|ニュース|演説|呼びかけ|呼び掛け'
  + '|思い|想い|名前|名声|名曲|痛み|衝撃|振動|揺れ|アラーム|アラート|サイレン|警報|ベル|チャイム|ブザー|汽笛|放送|アナウンス'
  + '|メロディー|うなり|鐘|歌|音楽|拍手|歓声)',
);
const CALQUE_HIBIKU_LISTED = CALQUE_PHRASE_EACH.find((p) => p.name === 'に響く')?.re as RegExp;
const CALQUE_HIBIKU_COST = ['料金', '費用', 'コスト', '請求'];
const CALQUE_MACHINE_TALK = /通信|やり取り|やりとり|接続|データ|API|連携|認証|リクエスト|メッセージ|プロトコル|経路/;

const PUBLICATION_WORDS = '(?:(?<![ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])'
  + '(?:辞書|辞典|事典|図鑑|書籍|文庫|全集|単行本|雑誌|教科書|絵本|新聞|増刷|重版|改訂|改版|初版'
  + '|刊行|出版|版元|訳書|冊子|写真集|画集|詩集|歌集|句集|作品集|論文集|選集|叢書|出版物|刊行物'
  + '|第[0-9０-９一二三四五六七八九十百]+版)'
  + '|(?<![一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])(?:本書|原書|新書))(?!(?![版化時後前])[一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])'
  + '|(?<![一-龥々0-9０-９])本(?![一-龥々ァ-ヴーA-Za-z0-9０-９Ａ-Ｚａ-ｚ])';
const CALQUE_VERSION_PUB = new RegExp(`${PUBLICATION_WORDS}|版画|木版|活版|銅版|印刷|新聞|雑誌|刷|号|映画|吹き?替え|字幕|劇場|DVD|ブルーレイ|Blu-?ray|BD|ゲーム|コミック|漫画|マンガ|小説|写真集|楽譜|彫|刷り`);
const CALQUE_VERSION = [
  /(?:(?<=[たいなる])|(?<=の)|(?<=同じ))版(?=[はがをにでのもへと、。（(\s]|から|まで|ごと|だけ|より|$)(?!を重ね|を組|を彫|を刷)/,
  /(?<![一-龥々ァ-ヴーA-Za-z0-9０-９])(?<![A-Za-z0-9０-９][ 　])版(?:ごと|の(?:文字列?|番号|数字|名前|違い|差)|を(?:またい|分け|そろえ|揃え|固め))/,
];
const CALQUE_MARK = /(?<![一-龥々×○◎◆★☆▲△■□●◇◯※✓✔✕✖✗〇])(?<!焼き)(?<!バツ)(?<!マル)(?<!まる)(?<!チェック)(?<!という)(?<!示す)(?<!お)印(?![一-龥々])(?!として|の線|付近|の部分|の位置|のところ|す|され|さ|である|だった|を?押|鑑)/;
const CALQUE_MARK_CONTEXT = /(?<![A-Za-z])(?:lint|diff|check|CI|PR|info|warn|calque|規則|検査|検証|判定|推敲|レビュー|出力|ログ|レコード|フラグ|推量|引用|概数|直訳語|最終稿|(?:候補|記録|原文)(?![一-龥々]))/;
const CALQUE_HEAD = new RegExp(
  '(?<![ァ-ヴー])(?:行|文|段落|項目|一覧|出力|リスト|ファイル|ログ|配列|キュー|表|節|章|ページ|見出し|箇条書き|並び|後半|前半'
  + '|列挙|ブロック|コマンド|キー|パス|run|check|README|PR|プルリク|ブランチ|branch|main|master|手元|リモート'
  + '|ローカル)\\s?の頭(?![一-龥々])'
  + '|(?<![一-龥々])頭の(?:一覧|行|[0-9０-９一二三四五六七八九十]+(?:行|件|字|文|個|項目)|数行|並び)(?![一-龥々])',
);
const CALQUE_BRANCH = /(?<![一-龥々〆ヵヶ])枝(?![一-龥々〆ヵヶ])/;
const CALQUE_BRANCH_CONTEXT = /(?<![A-Za-z])(?:git|Git|GitHub|main|master|rebase|worktree)(?![A-Za-z])|マージ(?!ン)|プルリク/;
const CALQUE_TITLE = /(?:(?<![A-Za-z一-龥々〆ヵヶァ-ヴー])PR|(?<![A-Za-z])(?:プルリク(?:エスト)?|コミット|issue|Issue|イシュー|README))\s?の題(?![一-龥々〆ヵヶ])/;
const CALQUE_RULE = /(?<![一-龥々〆ヵヶ])(?<!飾り)罫(?![一-龥々〆ヵヶ])/;
const STYLE_CONTEXT = '(?<![A-Za-z])(?:CSS|border|px|HTML)(?![A-Za-z])';
const CALQUE_STYLE_CONTEXT = new RegExp(STYLE_CONTEXT);
const CALQUE_STAGE = new RegExp(
  '第\\s?[0-9０-９]+\\s?段(?![一-龥々〆ヵヶ])'
  + '|(?<![一-龥々〆ヵヶ])各段(?![一-龥々〆ヵヶ])'
  + '|(?<![一-龥々〆ヵヶァ-ヴー0-9０-９A-Za-z])段(?=[A-ZＡ-Ｚ0-9０-９])'
  + '|(?<![A-Za-z0-9_-])[A-Za-z][A-Za-z0-9_-]+ ?段(?![一-龥々〆ヵヶ])'
  + '|(?:次|前|後|最初|最後)の段(?=[でにをはがのへも、。])'
  + '|(?<![こそあ])の段(?=[でにをはがへも、。])',
);
const CALQUE_STAGE_CONTEXT = /(?<![A-Za-z])(?:CI|pipeline|stage|job|build|lint|LLM|GPU|CPU|ETL)(?![A-Za-z])|パイプライン|ジョブ|ビルド|デプロイ|ワークフロー|前処理|後処理|推論|学習(?!塾)|抽出|検査|レビュー|スクリプト|エージェント/;
const CALQUE_STAGE_LABEL = /(?<![一-龥々〆ヵヶァ-ヴー0-9０-９A-Za-zＡ-Ｚａ-ｚ])段(?:[A-ZＡ-Ｚ]|[0-9０-９]+)(?![A-Za-zＡ-Ｚａ-ｚ])/;
const CALQUE_STAGE_RANK = /碁|棋|段位|昇段|初段|有段|段級|級|柔道|剣道|空手|合気道|弓道|居合|薙刀|なぎなた|書道|茶道|華道|珠算|そろばん|師範|黒帯/;
const CALQUE_GATE = /(?:の|(?<![A-Za-z0-9_-])[A-Za-z][0-9_-]*[A-Za-z][A-Za-z0-9_-]*\s?)門(?![一-龥々〆ヵヶ])/;
const CALQUE_GATE_CONTEXT = /(?<![A-Za-z])(?:CI|PR|lint|hook|review|merge)(?![A-Za-z])|レビュー|検査|フック|マージ(?!ン)|コミット(?!メント)|テスト/;

const NOT_KANJI_BEFORE = '(?<![一-龥々〆ヵヶ])';
const CALQUE_BEFORE_WINDOW = 20;
const optionalRe = (pattern?: string): RegExp | null => (pattern ? new RegExp(pattern) : null);
interface CalqueTermSource {
  head: string;
  pattern: string;
  before?: string;
  context?: string;
}
const CALQUE_TERMS = ([
  { head: '背景', pattern: '背景実行' },
  { head: '背景', pattern: `${NOT_KANJI_BEFORE}背景(?=で(?:実行|走らせ|回し|動かし|待機))` },
  { head: '背景', pattern: `${NOT_KANJI_BEFORE}背景(?:ジョブ|タスク)` },
  { head: '基準線', pattern: `${NOT_KANJI_BEFORE}基準線`, context: '性能|処理時間|ベンチマーク' },
  { head: '時間窓', pattern: `${NOT_KANJI_BEFORE}時間窓`, context: '直近|集計|件数|ログ|メトリクス' },
  { head: '罫', pattern: `${NOT_KANJI_BEFORE}[上下左右]罫(?!線)(?![一-龥々〆ヵヶ])`, context: STYLE_CONTEXT },
  { head: '偽緑', pattern: '偽緑' },
  { head: '根因', pattern: `${NOT_KANJI_BEFORE}根因` },
  { head: '生成器', pattern: '(?<![一-龥々〆ヵヶァ-ヴー])生成器' },
  { head: '検査器', pattern: '(?<![一-龥々〆ヵヶァ-ヴー])検査器', before: '(?:入力|スキーマ|型|構文|書式|形式|値|引数|設定|JSON|YAML|XML|リクエスト|レスポンス|パラメーター?|フォーム)\\s?の$' },
  { head: '飛行中', pattern: `${NOT_KANJI_BEFORE}飛行中(?=の?(?:リクエスト|要求|ジョブ|タスク|書き込み|呼び出し|RPC|トランザクション))` },
  { head: '見張り', pattern: '見張り(?=の(?:ジョブ|プロセス|スクリプト))' },
  { head: '見張り', pattern: '見張り', before: '(?<![A-Za-z])(?:CI|cron|ジョブ|プロセス|ログ|サーバー|キュー)\\s?の$' },
  { head: '台本', pattern: '(?<![一-龥々〆ヵヶ])台本(?![一-龥々〆ヵヶ])(?=を(?:実行(?!委員)|走らせ))' },
  { head: '台本', pattern: '(?<![一-龥々〆ヵヶ])台本(?![一-龥々〆ヵヶ])', before: '(?<![A-Za-z])(?:シェル|bash|移行|デプロイ|ビルド|セットアップ|E2E|e2e)\\s?の$' },
] satisfies CalqueTermSource[]).map(({ head, pattern, before, context }) => ({
  head, re: new RegExp(pattern), before: optionalRe(before), context: optionalRe(context),
}));

const LABEL_MAX = 8;
const LABEL_COMMON = new Set(words(
  '概要 背景 目的 手順 結果 まとめ はじめに おわりに 注意 注意点 前提 課題 対策 原因 '
  + '準備 作り方 進め方 使い方 やり方 読み方 書き方 考え方 そのほか その他 参考 参考文献 '
  + '付録 補足 備考 要約 結論 考察 方法 経緯 現状 影響 今後 次回 予定 日程 費用 '
  + '体制 対象 範囲 方針 構成 仕様 設計 実装 導入 設定 環境 要件 機能 特徴 制限 '
  + '制約 問題 解決策 謝辞 用語 定義 例 実例 例文 質問 回答 連絡先 問い合わせ '
  + 'お問い合わせ 変更点 変更履歴 更新履歴 履歴 一覧 目次 序文 序章 終章 本文 内容 詳細 '
  + '評価 検証 試験 運用 保守 監視 障害 対応 復旧 再発防止 再発防止策 振り返り 所感 '
  + '感想 学び 教訓 議題 決定事項 宿題 出席者 参加者 日時 場所 持ち物 料金 価格 '
  + '申し込み 申込 締め切り 期限 期間 注意事項 留意事項 概略 全体像 仕組み 流れ 効果 '
  + '成果 実績 比較 分析 調査 測定 計画 提案 依頼 報告 お知らせ ご案内 案内 概況 '
  + '結び おわり 終わり あとがき まえがき 序論 本論 緒言 背景と目的 利点 欠点 長所 短所 '
  + '前提条件 動作環境 必要なもの インストール セットアップ トラブルシューティング ライセンス 関連 '
  + '関連資料 関連項目 参照 出典 注 脚注 当番 本番 順番 定番 一番 番号 係 '
  + '変更 再現 再現手順 決まり 道具 限界 命名 スクリプト チェックポイント 修正 不具合 動作 期待する動作 '
  + '実際の動作 回避策 移行 後片付け 片付け 後始末 引き継ぎ 切り戻し '
  + '資料 記録 メモ ノート 日報 週報 月報 議事録 手順書 仕様書 提案書 企画書 説明書 '
  + 'マニュアル ガイド 告知 通知 連絡 規約 規程 日記 雑記 覚え書き 備忘録 下書き 草稿 '
  + '原稿 索引 用語集 年表 略歴 経歴 自己紹介 紹介 プロフィール 挨拶 あいさつ お願い '
  + 'お詫び おわび ご報告 ご連絡 ご依頼 ご提案 募集 求人 告示 公告 通達 時系列 経過 '
  + 'タイムライン あらすじ 登場人物 配役 見出し 本文 題名 題 タイトル 件名 ',
));
const LABEL_NUMBERING = /^(?:[0-9０-９]+[.)．）]|[（(][0-9０-９]+[)）]|[①-⑳]|第[0-9０-９一二三四五六七八九十]+[章節部回条])/;
const LABEL_MARKS = ['「', '『', '“', '"', '（', '('];
const LABEL_ASCII = /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ]/;
const LABEL_NOT_JAPANESE = /[^ぁ-んァ-ヴー一-龥々〆ヵヶ]+/g;
const LABEL_ENDINGS = ['の横', 'のそば', '係', '番'];
const LABEL_NOT_ENDINGS = ['関係', '連係', '一番', '二番', '順番', '番号', '様', 'さま', '殿', '各位', '御中', 'さん', 'くん', 'ちゃん', '先生', '氏'];
const LABEL_MIN_BODY = 60;
const LABEL_SEPARATED = /[^\s—―─━・/／:：、，,|｜~〜\-–]\s*[\s—―─━・/／:：、，,|｜~〜\-–]+\s*[^\s—―─━・/／:：、，,|｜~〜\-–]/;
const LABEL_AFTER_NOUN = 'のとやをにがはでへもな';
const LABEL_ATTRIBUTIVE = 'たるいうくすつむぶぐだ';
const LABEL_ANYWHERE = 'のをがへ';
const LABEL_BETWEEN = 'とやにでは';
const LABEL_VERB_END = 'うくすつぬむぶぐる';
const LABEL_ABSTRACT_ENDINGS = [
  '性', '化', 'さ', 'み', '率', '量', '数', '値', '額', '費', '報', '処理', '方法', '方式', '内容', '制御', '報告', '報告書', '書',
  '事項', '事象', '一覧', '手順', '管理', '機能', '対応', '検証', '確認', '結果', '状況', '計画', '分析', '調査', '設計', '仕様',
  '要件', '概要', '方針', '表', '図', '例', '編', '章', '版', '案', '論', '法', '点', '策', '順', '式', '型', '層', '群', '集', '録',
  '記', '票', '欄', '項目', '条件', '基準', '形式', '構成', '構造', '一覧表', '履歴', '環境', '作業', '操作', '画面', '設定', '対象',
  '範囲', '期間', '日程', '体制', '役割', '担当', '権限', '規則', 'ルール', 'ポリシー', 'ガイド',
];
const endsWithAny = (s: string, items: readonly string[]): boolean => items.some((e) => s.endsWith(e));
const startsWithAny = (s: string, items: readonly string[], pos = 0): boolean => items.some((e) => s.startsWith(e, pos));
/** Python's str.strip(chars) for one character. */
const stripChar = (s: string, c: string): string => {
  let a = 0;
  let b = s.length;
  while (a < b && s[a] === c) a++;
  while (b > a && s[b - 1] === c) b--;
  return s.slice(a, b);
};

const KATAKANA_TERMS = words(
  'マイルストーン シナジー ソリューション エンゲージメント プラットフォーム コミットメント アライメント ナレッジ イニシアチブ バリュー スキーム インサイト エコシステム ケイパビリティ '
  + 'レバレッジ オポチュニティ ステークホルダー コンセンサス ロードマップ ベストプラクティス イノベーション トランスフォーメーション エクスペリエンス カスタマージャーニー タッチポイント '
  + 'モメンタム コアコンピタンス プレゼンス ウェルビーイング パーパス',
);
const SEI = '(?:高い|優れてい(?:ます|る)|抜群)';
const THIN_EVALUATION: readonly (readonly [string, string])[] = [
  ['座り心地', '(?:快適|よい|良い|いい|抜群)'],
  ['使い心地', '(?:よい|良い|いい|快適|抜群)'],
  ['書き心地', '(?:なめらか|滑らか|よい|良い|いい|抜群)'],
  ['寝心地', '(?:よい|良い|いい|快適|抜群)'],
  ['履き心地', '(?:よい|良い|いい|快適|抜群)'],
  ['着心地', '(?:よい|良い|いい|快適|抜群)'],
  ['乗り心地', '(?:快適|よい|良い|いい|抜群)'],
  ['居心地', '(?:よい|良い|いい|快適|抜群)'],
  ['肌触り', '(?:心地よい|心地良い|よい|良い|いい|なめらか|滑らか|抜群)'],
  ['手触り', '(?:心地よい|心地良い|よい|良い|いい|なめらか|滑らか|抜群)'],
  ['質感', '(?:上質|よい|良い|いい|高い|抜群)'],
  ['使い勝手', '(?:よい|良い|いい|抜群)'],
  ['手軽さ', '(?:抜群|魅力)'],
  ['打鍵感', '(?:心地よい|心地良い|よい|良い|いい|快適|抜群)'],
  ['装着感', '(?:快適|よい|良い|いい|抜群)'],
  ['仕上がり', '(?:美しい|きれい|綺麗|上質|抜群)'],
  ['味わい', '(?:深い|豊か|格別)'],
  ['香り', '(?:豊か|よい|良い|いい|格別)'],
  ['操作性', '(?:高い|優れてい(?:ます|る)|よい|良い|抜群)'],
  ['視認性', '(?:高い|優れてい(?:ます|る)|よい|良い|抜群)'],
  ...['利便性', '快適性', '安定性', '耐久性', '携帯性', '静音性', '保温性', '信頼性', '拡張性', '保守性', '可読性', '機能性', 'デザイン性', '品質', '性能']
    .map((noun) => [noun, SEI] as const),
];
const KATAKANA_RE = new RegExp(`(?:${byLength(KATAKANA_TERMS).map(escapeRe).join('|')})(?![ 　]?[0-9０-９A-Za-zＡ-Ｚａ-ｚ])`, 'g');
const THIN_NOUNS = byLength(THIN_EVALUATION.map(([noun]) => noun));
const THIN_NOUN_RE = alternation(THIN_NOUNS);
const THIN_ADVERB = '(?:とても|非常に|大変|たいへん|すごく|かなり|十分に?|抜群に|格段に|より|さらに|一段と)?';
const THIN_TAIL = '(?:です|でした|だ|だった|である|でございます|ですね|ですよ)?';
const THIN_RE = new RegExp(`^(?<prefix>[^、，,]{0,20}?)(?<body>${THIN_EVALUATION.map(([noun, predicate]) => `(?:${escapeRe(noun)}(?:が|は|も)${THIN_ADVERB}(?:${predicate}))`).join('|')})${THIN_TAIL}[。．！!]*$`);

const CALQUE_VERB_LITERALS = words(
  '拾う 拾い 拾わ 拾っ 拾え 拾お 引く 引い 引か 引き 引け 通す 通し 通さ 通る 通り '
  + '通ら 通っ 通れ 効く 効き 効か 効い 効け 響く 響き 響か 響い 響け 足す 足し 足さ '
  + '足せ 抱え 見張 食う 食い 食わ 食っ 食べ 受け止め 飲み込 呑み込 覚え 忘れ 投げ 叩く '
  + '叩き 叩か 叩い 話す 話し 話さ 話せ 喋 助け 手伝 気にす 気にし 気にせ 気にさ 怒る '
  + '怒り 怒ら 怒っ 文句を',
);
const CALQUE_PLACE_LITERALS = words('口 玄関 関所 関門 抜け道 裏道 通り道 合流 防波堤 砦 先');
const CALQUE_PHRASE_LITERALS = words(
  '秒を取 分を取 時間を取 場所を取 ステップを取 意味を 針を 所有権を持 違いを作 手を伸ば ライブに '
  + '同じページ 水を試 透明に ループを ループに 駆動され 配達 大きな絵 インパクトを持 決定を作 '
  + '質問を持 真剣に取 目を保 テーブルに置 テーブルに載 テーブルに乗 テーブルに出 次のレベルに 機械 ターン '
  + 'レベルの テーブルにあ テーブルの上に',
);
const CALQUE_KANJI1_CHARS = words('版 印 頭 枝 題 罫 段 門');
const CALQUE_TERM_LITERALS = words('背景 基準線 時間窓 上罫 下罫 左罫 右罫 偽緑 根因 生成器 検査器 飛行中 見張り 台本');
const TRIGGER_LITERALS = [
  ...CALQUE_VERB_LITERALS, ...CALQUE_PLACE_LITERALS, ...CALQUE_PHRASE_LITERALS, ...CALQUE_KANJI1_CHARS, ...CALQUE_TERM_LITERALS,
];
const CALQUE_PLACE_HEAD = alternation(CALQUE_PLACE_LITERALS);
const CALQUE_PHRASE_HEAD = alternation([...CALQUE_PHRASE_LITERALS, '効', '足す', '足し', '響', '引', '通']);
const CALQUE_TERM_HEAD = alternation(CALQUE_TERM_LITERALS);
const TRIGGER = alternation([...TRIGGER_LITERALS, ...KATAKANA_TERMS, ...THIN_NOUNS].map((w) => w.replace(/^[ぁ-ん]+/, '')).filter(Boolean));

const NEAR_WINDOW = 40;

function sentenceTest(sentence: string): (re: RegExp) => boolean {
  const memo = new Map<RegExp, boolean>();
  return (re) => {
    let value = memo.get(re);
    if (value === undefined) memo.set(re, (value = re.test(sentence)));
    return value;
  };
}

const nounStart = (text: string, pos: number): boolean => {
  const c = text[pos];
  return c !== undefined && (isKanji(c) || isKatakana(c) || /^[A-Za-z]$/.test(c));
};
const nounOrAlnum = (text: string, pos: number): boolean => {
  const c = pos >= 0 ? text[pos] : undefined;
  return c !== undefined && (isKanji(c) || isKatakana(c) || isAlnum(c));
};
const hasVerbStem = (text: string): boolean => [...CALQUE_VERB_STEMS].some((stem) => text.includes(stem));

/**
 * Returns a function giving, for a limit, the end of the last machine or system subject (「〜は」「〜が」「〜も」「〜こそ」) that ends
 * by the limit, or -1 (yomiyasu's _calque_subject_end). The subjects are found once per sentence, so a long sentence with many
 * verbs stays linear. Limits must not decrease between calls.
 */
function subjectEnds(sentence: string): (limit: number) => number {
  const ends: { end: number; order: number }[] = [];
  findAll(CALQUE_SUBJECT_WORD, sentence).forEach((subject, order) => {
    const end = subject.index + subject[0].length;
    for (let extra = 0; extra <= CALQUE_SUBJECT_EXT && end + extra < sentence.length; extra++) {
      const position = end + extra;
      const particle = CALQUE_SUBJECT_PARTICLES.find((p) => sentence.startsWith(p, position));
      if (particle !== undefined) {
        if (!CALQUE_PERSON_EXT.test(sentence.slice(end, position))) ends.push({ end: position + particle.length, order });
        break;
      }
      const c = sentence[position];
      if (!(isKanji(c) || isKatakana(c) || isAsciiAlnum(c))) break;
    }
  });
  ends.sort((a, b) => a.end - b.end);
  let next = 0;
  let best: { end: number; order: number } | null = null;
  return (limit) => {
    for (; next < ends.length && ends[next].end <= limit; next++) if (!best || ends[next].order > best.order) best = ends[next];
    return best ? best.end : -1;
  };
}

function calqueType1(sentence: string, found: string[]): boolean {
  if (!hasVerbStem(sentence) || !CALQUE_SUBJECT_WORD.test(sentence)) return false;
  let hit = false;
  let established: [number, number][] | null = null;
  let spanAt = 0;
  const matches = CALQUE_VERB_EACH.flatMap((verb, index) => (sentence.includes(verb.stem) ? findAll(verb.re, sentence).map((m) => ({ m, index })) : []))
    .sort((a, b) => a.m.index - b.m.index || a.index - b.index);
  let covered = -1;
  const subjectEnd = subjectEnds(sentence);
  for (const { m, index } of matches) {
    const start = m.index;
    if (start < covered) continue;
    const verb = CALQUE_VERB_EACH[index];
    if (start && isKanji(sentence[start - 1]) && !CALQUE_COMPOUND_OK.has(verb.name) && !m[0].startsWith('食べ')) continue;
    const end = start + m[0].length;
    covered = end;
    const subject = subjectEnd(start);
    if (subject < 0 || start - subject > CALQUE_SUBJECT_REACH || search(CALQUE_SUBJECT_BREAK, sentence, subject, start)) continue;
    if (search(CALQUE_PERSON_SUBJECT, sentence, subject, start)) continue;
    established ??= findAll(CALQUE_ESTABLISHED_TYPE1, sentence).map((e) => [e.index, e.index + e[0].length]);
    while (spanAt < established.length && established[spanAt][1] <= start) spanAt++;
    if (spanAt < established.length && established[spanAt][0] <= start) continue;
    const kana = matchAt(CALQUE_KANA_RUN, sentence, end)?.[0] ?? '';
    if (endsWithAny(m[0] + kana, CALQUE_ATTRIBUTIVE_END) && nounStart(sentence, end + kana.length)) continue;
    if (startsWithAny(kana, CALQUE_REQUEST)) continue;
    found.push(verb.name);
    hit = true;
  }
  return hit;
}

function sakiSpans(sentence: string): [number, number][] {
  const spans: [number, number][] = [];
  for (let position = sentence.indexOf('先'); position >= 0; position = sentence.indexOf('先', position + 1)) {
    const end = position + 1;
    const next = sentence[end];
    if (!position || (next !== undefined && (isKanji(next) || isKatakana(next)))) continue;
    let start: number | null = null;
    for (const word of CALQUE_SAKI_KANJI) {
      if (position >= word.length && sentence.startsWith(word, position - word.length)) {
        start = position - word.length;
        break;
      }
    }
    if (start === null && CALQUE_SAKI_TAIL.includes(sentence[position - 1])) {
      if (position >= 2 && isKanji(sentence[position - 2])) start = position - 2;
      else if (position >= 3 && isHiragana(sentence[position - 2]) && isKanji(sentence[position - 3]) && sentence.slice(position - 2, position) !== 'より') start = position - 3;
    }
    if (start !== null && !nounOrAlnum(sentence, start - 1)) spans.push([start, end]);
  }
  return spans;
}

function hasOrg(sentence: string): boolean {
  if (CALQUE_ORG_WORDS.some((w) => sentence.includes(w))) return true;
  for (let i = 1; i < sentence.length; i++) {
    if (CALQUE_ORG_SUFFIXES.includes(sentence[i]) && (isKanji(sentence[i - 1]) || isKatakana(sentence[i - 1])) && !(i + 1 < sentence.length && isKanji(sentence[i + 1]))) return true;
  }
  return false;
}

function docTech(text: string): boolean {
  const kinds = new Set(findAll(CALQUE_TECH, text).map((m) => m[0]).filter((w) => !CALQUE_DOC_TECH_GENERAL.has(w)));
  return kinds.size >= CALQUE_DOC_TECH_MIN;
}

function calqueType2(sentence: string, found: string[], isDocTech: boolean): boolean {
  if (!CALQUE_PLACE_HEAD.test(sentence)) return false;
  let hit = false;
  let tech: boolean | null = null;
  const techHere = () => (tech ??= CALQUE_TECH.test(sentence));
  let entrySubject: number | null = null;
  let code: boolean | null = null;
  let org: boolean | null = null;
  for (const m of findAll(CALQUE_PLACE_ALWAYS, sentence)) {
    if (m[0] !== '受け口' && nounStart(sentence, m.index + m[0].length)) continue;
    if (!endsWithAny(m[0], ['受け口', 'の口']) && !techHere()) continue;
    found.push(m[0] === '受け口' ? '受け口' : '口');
    hit = true;
  }
  for (const [start, end] of sakiSpans(sentence)) {
    const word = sentence.slice(start, end);
    const before = sentence.slice(Math.max(0, start - 8), end);
    if (CALQUE_SAKI_TIME.test(word) || endsWithAny(before, CALQUE_ESTABLISHED_SAKI)) continue;
    if (!CALQUE_SAKI_KANJI.some((k) => word.endsWith(`${k}先`)) && !techHere()) continue;
    found.push(word);
    hit = true;
  }
  for (const m of findAll(CALQUE_PLACE_CONTEXT, sentence)) {
    let word = m[0];
    const end = m.index + word.length;
    if (word !== 'の口' && nounStart(sentence, end)) continue;
    const before = sentence.slice(Math.max(0, m.index - 10), m.index);
    if (word === 'の口') {
      if (CALQUE_MOUTH_REAL.test(sentence.slice(Math.max(0, m.index - 6), end)) || matchAt(CALQUE_MOUTH_IDIOM, sentence, m.index + 1)) continue;
      if (endsWithAny(before, ['向け', '用'])) continue;
      word = '口';
    } else if (CALQUE_PLACE_REAL.test(before)) continue;
    if (word === '窓口') {
      if (CALQUE_PLACE_ORG.test(before) || !(code ??= CALQUE_CODE.test(sentence)) || (org ??= hasOrg(sentence))) continue;
    } else if (!techHere()) {
      if (entrySubject === null) {
        const first = search(CALQUE_ENTRY_SUBJECT, sentence);
        entrySubject = first ? first.index + first[0].length : -1;
      }
      if (!(isDocTech && ['入口', '入り口', '出口'].includes(word)
        && matchAt(CALQUE_ENTRY_FLOW, sentence, end)
        && entrySubject >= 0 && entrySubject <= m.index
        && !CALQUE_PLACE_REAL_DOC.test(before)
        && !matchAt(CALQUE_ENTRY_WAIT, sentence, end))) continue;
    }
    found.push(word);
    hit = true;
  }
  return hit;
}

function calqueType3(sentence: string, found: string[], isDocTech: boolean): boolean {
  if (!CALQUE_PHRASE_HEAD.test(sentence)) return false;
  let hit = false;
  let type1Here: string[] | null = null;
  const type1 = (): string[] => {
    if (!type1Here) {
      type1Here = [];
      calqueType1(sentence, type1Here);
    }
    return type1Here;
  };
  let tech: boolean | null = null;
  const techHere = () => (tech ??= CALQUE_TECH.test(sentence));
  let literal: boolean | null = null;
  const literalHere = () => (literal ??= CALQUE_HIBIKU_LITERAL.test(sentence));
  let hibiku = false;
  const has = sentenceTest(sentence);
  let lastArt: number | null = null;
  for (const m of findAll(CALQUE_PHRASE, sentence)) {
    const start = m.index;
    const end = start + m[0].length;
    const name = CALQUE_PHRASE_EACH.find((p) => matchAt(p.re, sentence, start))?.name ?? m[0];
    if ((name === 'から効く' || name === 'ときに効く') && has(KIKU_CONTEXT_RE)) continue;
    if (name === 'ときに効く' && has(CALQUE_ESTABLISHED_TYPE1)) continue;
    if (name === 'ここで効くのが') {
      const verbAt = sentence.indexOf('効', start);
      if (search(KIKU_LITERAL_SUBJECT, sentence, Math.max(0, verbAt - NEAR_WINDOW), verbAt) || matchAt(CALQUE_MATTERS_FOCUS, sentence, end)
        || has(KIKU_CONTEXT_NEAR) || has(KIKU_TIMING)) continue;
    }
    if (name === 'テーブルにある' && (!search(CALQUE_TABLE_SUBJECT, sentence, Math.max(0, start - NEAR_WINDOW), start) || matchAt(CALQUE_TABLE_ATTRIBUTIVE, sentence, end))) continue;
    if (name === 'ときに効く' && !has(CALQUE_KIKU_DECIDE) && !techHere()) continue;
    if (name === 'に響く') {
      if (literalHere()) continue;
      if (startsWithAny(m[0], CALQUE_HIBIKU_COST) && !techHere()) continue;
    }
    if (name === '機械どうし' && !has(CALQUE_MACHINE_TALK)) continue;
    if (name === '大きな絵' && (lastArt ??= findAll(BIG_PICTURE_ART, sentence).at(-1)?.index ?? -1) >= end) continue;
    if (name === '書き込みが通る' && m[0].startsWith('アクセス') && !techHere()) continue;
    const verb = CALQUE_PHRASE_VERB[name];
    if (verb && type1().includes(verb)) continue;
    if (name === 'ターン' && (!has(CALQUE_TURN_CONTEXT) || has(CALQUE_TURN_GAME))) continue;
    found.push(name);
    hit = true;
    if (name === 'に響く') hibiku = true;
  }
  if (isDocTech && !hibiku && sentence.includes('全')) {
    let literalSubject: number | null = null;
    for (const m of findAll(CALQUE_HIBIKU_ALL, sentence)) {
      const end = m.index + m[0].length;
      if (search(CALQUE_HIBIKU_LISTED, sentence, m.index, end) || m[0].startsWith('全身')) continue;
      if (literalHere() || !(techHere() || CALQUE_HIBIKU_MACHINE.test(sentence))) break;
      const after = end + (sentence.startsWith('た', end) ? 1 : 0);
      if (matchAt(CALQUE_HIBIKU_ALL_NOUN, sentence, after) || startsWithAny(sentence, ['渡', 'わた', 'ほど', 'よう'], after)
        || startsWithAny(sentence, ['渡', 'わた'], end)) continue;
      if (literalSubject === null) {
        const first = search(CALQUE_HIBIKU_ALL_LITERAL, sentence);
        literalSubject = first ? first.index + first[0].length : -1;
      }
      if (literalSubject >= 0 && literalSubject <= m.index) continue;
      if (type1().includes('響く')) break;
      found.push('に響く');
      hit = true;
      break;
    }
  }
  return hit;
}

function calqueType4(sentence: string, found: string[], skipVersion: boolean): boolean {
  const checks: [string, () => boolean][] = [
    ['版', () => !skipVersion && sentence.includes('版') && !CALQUE_VERSION_PUB.test(sentence) && CALQUE_VERSION.some((re) => re.test(sentence))],
    ['印', () => sentence.includes('印') && CALQUE_MARK.test(sentence) && CALQUE_MARK_CONTEXT.test(sentence)],
    ['頭', () => sentence.includes('頭') && CALQUE_HEAD.test(sentence)],
    ['枝', () => sentence.includes('枝') && CALQUE_BRANCH.test(sentence) && CALQUE_BRANCH_CONTEXT.test(sentence)],
    ['題', () => sentence.includes('の題') && CALQUE_TITLE.test(sentence)],
    ['罫', () => sentence.includes('罫') && CALQUE_RULE.test(sentence) && CALQUE_STYLE_CONTEXT.test(sentence)],
    ['段', () => sentence.includes('段') && !CALQUE_STAGE_RANK.test(sentence)
      && (CALQUE_STAGE_LABEL.test(sentence) || (CALQUE_STAGE.test(sentence) && CALQUE_STAGE_CONTEXT.test(sentence)))],
    ['門', () => sentence.includes('門') && CALQUE_GATE.test(sentence) && CALQUE_GATE_CONTEXT.test(sentence)],
  ];
  let hit = false;
  for (const [word, check] of checks) {
    if (check()) {
      found.push(word);
      hit = true;
    }
  }
  return hit;
}

function calqueType5(sentence: string, found: string[]): boolean {
  let hit = false;
  for (const { head, re, before, context } of CALQUE_TERMS) {
    if (!sentence.includes(head) || (context && !context.test(sentence))) continue;
    for (const m of findAll(re, sentence)) {
      if (!before || search(before, sentence, Math.max(0, m.index - CALQUE_BEFORE_WINDOW), m.index)) {
        found.push(m[0]);
        hit = true;
        break;
      }
    }
  }
  return hit;
}

function labelIsPhrase(label: string): boolean {
  if ([...label].some((c) => LABEL_ANYWHERE.includes(c)) || label.includes('から') || label.includes('まで') || label.includes('より')) return true;
  if (label.endsWith('か')) return true;
  const length = label.length;
  for (let i = 1; i < length; i++) {
    const c = label[i];
    const before = label[i - 1];
    if (LABEL_AFTER_NOUN.includes(c) && (isKanji(before) || isKatakana(before))) return true;
    if (LABEL_BETWEEN.includes(c) && i + 1 < length && isWordChar(label[i + 1])) return true;
    if (isHiragana(c) && !isHiragana(before) && (isKanji(before) || isKatakana(before))) {
      let end = i;
      while (end < length && isHiragana(label[end])) end++;
      if (end < length && isWordChar(label[end]) && LABEL_ATTRIBUTIVE.includes(label[end - 1])) return true;
    }
  }
  if (LABEL_VERB_END.includes(label[length - 1])) {
    let i = length - 2;
    while (i >= 0 && isHiragana(label[i])) i--;
    if (i >= 0 && isKanji(label[i])) return true;
  }
  return length > 2 && label.endsWith('こと') && LABEL_VERB_END.includes(label[length - 3]);
}

type ScriptRun = [kind: 'kanji' | 'katakana', run: string];

function kanjiRuns(text: string): ScriptRun[] {
  const runs: ScriptRun[] = [];
  let current = '';
  let kind: ScriptRun[0] | null = null;
  for (const c of `${text} `) {
    const now = isKanji(c) ? 'kanji' : isKatakana(c) ? 'katakana' : null;
    if (now === kind && now !== null) {
      current += c;
      continue;
    }
    if (kind !== null && current.length >= 2) runs.push([kind, current]);
    [current, kind] = now !== null ? [c, now] : ['', null];
  }
  return runs;
}

function labelShape(label: string): boolean {
  if (!label || label.length < 2 || label.length > LABEL_MAX || LABEL_COMMON.has(label)) return false;
  if ([...label].some(isAlnum) || endsWithAny(label, LABEL_NOT_ENDINGS)) return false;
  let run = 0;
  let longest = 0;
  for (const c of label) {
    run = isHiragana(c) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  if (longest >= 4 || ![...label].some(isWordChar)) return false;
  if (endsWithAny(label, LABEL_ENDINGS)) return true;
  if (endsWithAny(label, LABEL_ABSTRACT_ENDINGS) || (label.endsWith('方') && label.length > 1 && isHiragana(label[label.length - 2]))) return false;
  return !labelIsPhrase(label);
}

function labelMayFit(row: ProseRow): boolean {
  const quick = row.raw.replace(LABEL_NOT_JAPANESE, '');
  if (quick.length < 2 || quick.length > LABEL_MAX || LABEL_MARKS.some((m) => row.raw.includes(m))) return false;
  return labelShape(quick);
}

const stripHeading = (s: string): string => stripChar(s.trim(), '#').trim();
const nonSpaceLength = (s: string): number => [...s.replace(/\s+/g, '')].length;

function metaphorLabel(row: ProseRow, scan: string, docText: string): string | null {
  if (row.kind !== 'heading' && row.kind !== 'paragraph') return null;
  if (row.kind !== 'heading' && endsWithAny(scan.trimEnd(), ['。', '．', '！', '？', '!', '?'])) return null;
  if (LABEL_MARKS.some((m) => row.raw.includes(m))) return null;
  const content = stripHeading(scan).replace(LABEL_NUMBERING, '').trim();
  if (LABEL_SEPARATED.test(content)) return null;
  if (LABEL_ASCII.test(stripHeading(row.raw).replace(LABEL_NUMBERING, ''))) return null;
  if (nonSpaceLength(docText) - nonSpaceLength(row.raw) < LABEL_MIN_BODY) return null;
  let text = scan.trim();
  if (row.kind === 'heading') text = stripChar(text, '#').trim();
  const label = [...text.replace(LABEL_NUMBERING, '').trim()].filter((c) => isKanji(c) || isKatakana(c) || isHiragana(c) || isAlnum(c)).join('');
  if (!labelShape(label)) return null;
  const raw = row.raw;
  const pieces = [label];
  let stem = label;
  const ending = LABEL_ENDINGS.find((e) => stem.endsWith(e));
  if (ending) stem = stem.slice(0, -ending.length);
  for (const [kind, run] of kanjiRuns(stem)) {
    if (kind === 'katakana') pieces.push(run);
    else for (let i = 0; i < run.length - 1; i++) pieces.push(run.slice(i, i + 2));
  }
  if (unique(pieces).some((piece) => countOf(docText, piece) > countOf(raw, piece))) return null;
  if (!endsWithAny(label, LABEL_ENDINGS)) {
    const kanji = [...label].filter(isKanji);
    if (kanji.length >= 2 && kanji.every((c) => countOf(docText, c) > countOf(raw, c))) return null;
  }
  return label;
}

const STATUS_NO = /^(no|✗|✘)(\s|$)/;
const skipped = (row: ProseRow): boolean => row.kind === 'table'
  && row.raw.trim().replace(/^\||\|$/g, '').split('|').some((cell) => STATUS_NO.test(cell.trim()));

/** calque, metaphor-label, katakana-term, and thin-evaluation (yomiyasu's _v220_word_findings). */
export function wordFindings(rows: readonly ProseRow[], found: readonly LintWarning[]): LintWarning[] {
  if (!rows.length) return [];
  const candidates = new Set(rows.filter((row) => TRIGGER.test(row.raw)).map((row) => row.line));
  const labels = new Set(rows.filter((row) => row.kind === 'heading' && labelMayFit(row)).map((row) => row.line));
  if (labelMayFit(rows[0])) labels.add(rows[0].line);
  if (!candidates.size && !labels.size) return [];
  const blockedAll = new Set<number>();
  const blockedType3 = new Set<number>();
  const blockedVersion = new Set<number>();
  for (const w of found) {
    if (w.rule === 'metaphor-verb') blockedAll.add(w.line);
    else if (w.rule === 'translated-term') {
      blockedType3.add(w.line);
      if (w.words?.some((word) => word.includes('版'))) blockedVersion.add(w.line);
    }
  }
  const docText = rows.map((row) => row.raw).join('\n');
  let isDocTech: boolean | null = null;
  const tech = () => (isDocTech ??= docTech(docText));
  const out: LintWarning[] = [];
  for (const row of rows) {
    const line = row.line;
    if (!candidates.has(line) && !labels.has(line)) continue;
    if (skipped(row)) continue;
    const scan = scanText(row);
    if (!scan.trim()) continue;
    const label = labels.has(line) ? metaphorLabel(row, scan, docText) : null;
    if (label !== null) out.push(info(line, 'metaphor-label', `見出しか1行目の比喩のラベル「${label}」`, [label]));
    if (!candidates.has(line)) continue;
    const finders: [number, (sentence: string, words: string[]) => boolean][] = [];
    if (!blockedAll.has(line)) {
      if (hasVerbStem(scan) && CALQUE_SUBJECT_WORD.test(scan)) finders.push([1, calqueType1]);
      if (label === null && CALQUE_PLACE_HEAD.test(scan)) {
        const t = tech();
        finders.push([2, (s, w) => calqueType2(s, w, t)]);
      }
      if (!blockedType3.has(line) && CALQUE_PHRASE_HEAD.test(scan)) {
        const t = tech();
        finders.push([3, (s, w) => calqueType3(s, w, t)]);
      }
      if (CALQUE_KANJI1_CHARS.some((c) => scan.includes(c))) {
        const skip = blockedVersion.has(line);
        finders.push([4, (s, w) => calqueType4(s, w, skip)]);
      }
      if (CALQUE_TERM_HEAD.test(scan)) finders.push([5, calqueType5]);
    }
    const thinPossible = THIN_NOUN_RE.test(scan);
    const sentences = finders.length || thinPossible ? (scan.match(V220_SENTENCE) ?? []).map((s) => s.trim()).filter(Boolean) : [];
    const types: number[] = [];
    const calqueWords: string[] = [];
    for (const [type, finder] of finders) {
      // Every sentence runs, as in yomiyasu (a list, not a short-circuit).
      if (sentences.map((s) => finder(s, calqueWords)).some(Boolean)) types.push(type);
    }
    if (types.length) {
      const hit = unique(calqueWords);
      const message = `直訳語の候補（${types.map((t) => CALQUE_TYPE_NAMES[t]).join('。')}）：${quoted(hit)}`;
      out.push(info(line, 'calque', message, hit));
    }
    const katakana = unique(scan.match(KATAKANA_RE) ?? []);
    if (katakana.length) out.push(info(line, 'katakana-term', `意味の薄くなりやすいカタカナ語：${quoted(katakana)}`, katakana));
    if (thinPossible) {
      const thin: string[] = [];
      for (const s of sentences) {
        const body = THIN_RE.exec(s)?.groups?.body;
        if (body !== undefined) thin.push(THIN_NOUNS.find((noun) => body.startsWith(noun)) ?? body);
      }
      if (thin.length) out.push(info(line, 'thin-evaluation', `中身の薄い評価の文：${quoted(unique(thin))}`, unique(thin)));
    }
  }
  return out;
}
