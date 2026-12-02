// The yomiyasu rules that look at the whole document after the line checks (yomiyasu's lint_text runs them in this order).
import type { LintWarning } from './yomiyasu.ts';
import { pauseComma } from './yomiyasu-pause.ts';
import { wordFindings } from './yomiyasu-words.ts';
import { renyoNoun, aiPhrase, shapeFindings } from './yomiyasu-phrases.ts';

/** A line of prose the rules look at. */
export interface ProseRow {
  line: number;
  kind: 'heading' | 'paragraph' | 'list' | 'table' | 'quote';
  /** The source line with its markup. Headings that explain parses out (the title and panel titles) get `# ` or `## ` in front. */
  raw: string;
  /** The text explain's line checks see: markers (#, list marks, >) removed, and inline code, links and decoration cleaned. */
  text: string;
  /** Rows of the same paragraph, list, table, or quote share a number. Each heading has its own. */
  block: number;
}

export function extraFindings(rows: readonly ProseRow[], found: readonly LintWarning[]): LintWarning[] {
  const out: LintWarning[] = [...pauseComma(rows)];
  out.push(...wordFindings(rows, [...found, ...out]));
  out.push(...renyoNoun(rows, [...found, ...out]));
  out.push(...aiPhrase(rows, [...found, ...out]));
  out.push(...shapeFindings(rows, [...found, ...out]));
  return out;
}
