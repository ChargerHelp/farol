import { z } from 'zod'
import type { ChangedFile } from '../git/types.js'
import { compareStrings } from '../output/order.js'
import type { LintFinding, LintSignal } from '../output/schema.js'
import { assertSameCheckout, parseJson, ReportError } from './coverage.js'
import { isInProject, reportPathToRepo } from './paths.js'

const MAX_FINDINGS = 50

const EslintReport = z.array(
  z
    .object({
      filePath: z.string(),
      messages: z.array(z.object({ ruleId: z.string().nullable().optional(), fatal: z.boolean().optional(), severity: z.number(), message: z.string(), line: z.number().int().optional() }).loose()),
    })
    .loose(),
)

export interface LintMessage {
  path: string
  line: number | undefined
  rule: string
  severity: 'error' | 'warning'
  message: string
}

type EslintMessage = z.infer<typeof EslintReport>[number]['messages'][number]

/** ESLint's notice for a file it did not lint ("File ignored because outside of base path."): a warning with no rule, no line and no `fatal`. */
function isIgnoreNotice(m: EslintMessage): boolean {
  return m.severity === 1 && m.ruleId == null && m.fatal !== true && m.line === undefined
}

/**
 * Parses `eslint -f json` output; messages with severity 0 (off) are dropped. `named` holds every file the report
 * lists, also files without messages (ESLint names every file it linted), except files outside the project that
 * ESLint ignored (only ignore notices): those are not linted, and their notice is not a finding. A project file ESLint
 * ignored keeps its notice as a warning, so the gap stays visible (only files outside the project are listed as not linted).
 */
export function parseEslintReport(text: string, repoRoot: string, projectPrefix: string, canonical?: (path: string) => string): { messages: LintMessage[]; named: string[] } {
  const raw = parseJson(text, 'ESLint')
  const parsed = EslintReport.safeParse(raw)
  if (!parsed.success) throw new ReportError('the ESLint report is not in the "eslint -f json" format')
  assertSameCheckout('ESLint', parsed.data.map((entry) => entry.filePath), repoRoot, projectPrefix, canonical)
  const messages: LintMessage[] = []
  const named: string[] = []
  for (const entry of parsed.data) {
    const path = reportPathToRepo(entry.filePath, repoRoot, projectPrefix, canonical) ?? entry.filePath.replaceAll('\\', '/')
    if (!isInProject(projectPrefix, path) && entry.messages.length > 0 && entry.messages.every(isIgnoreNotice)) continue
    named.push(path)
    for (const m of entry.messages) {
      if (m.severity !== 1 && m.severity !== 2) continue
      messages.push({ path, line: m.line, rule: m.ruleId ?? '(fatal)', severity: m.severity === 2 ? 'error' : 'warning', message: m.message })
    }
  }
  return { messages, named }
}

/**
 * Changed files with added lines that `importedOutside` accepts and the lint report does not name (`named`: the
 * files the report lists), sorted: the linter did not read them.
 */
export function notLintedFiles(files: readonly ChangedFile[], importedOutside: (path: string) => boolean, named: readonly string[]): string[] {
  const linted = new Set(named)
  return files.filter((f) => f.added.length > 0 && importedOutside(f.path) && !linted.has(f.path)).map((f) => f.path).sort(compareStrings)
}

/** Lint findings on changed lines (they count) versus other lines of the reported files (context only). */
export function lintSignal(messages: readonly LintMessage[], files: readonly ChangedFile[], notLinted: readonly string[]): LintSignal {
  const changedLines = new Map<string, Set<number>>()
  for (const f of files) if (f.status !== 'deleted') changedLines.set(f.path, new Set(f.added.map((l) => l.line)))
  const onChanged: LintFinding[] = []
  const other = { errors: 0, warnings: 0 }
  for (const m of messages) {
    if (m.line !== undefined && changedLines.get(m.path)?.has(m.line)) onChanged.push({ path: m.path, line: m.line, rule: m.rule, severity: m.severity, message: m.message })
    else if (m.severity === 'error') other.errors++
    else other.warnings++
  }
  onChanged.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || compareStrings(a.path, b.path) || a.line - b.line || compareStrings(a.rule, b.rule))
  const errors = onChanged.filter((f) => f.severity === 'error').length
  return {
    status: 'ok',
    changedLines: { errors, warnings: onChanged.length - errors },
    otherLines: other,
    findings: onChanged.slice(0, MAX_FINDINGS),
    omittedFindings: Math.max(0, onChanged.length - MAX_FINDINGS),
    notLinted: [...notLinted],
  }
}
