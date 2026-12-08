import ts from 'typescript'
import { isDeepStrictEqual } from 'node:util'
import { codeTokens, isTypeOnlyImport, keepsInlineTypeStatements, parseIsolated, TS_FILE } from '../project/parse.js'
import type { ChangedFile } from '../git/types.js'
import type { RouteEntry, RouteTable } from '../routes/types.js'

export interface AdditiveResult {
  additive: boolean
  problems: string[]
}

export interface RouteChange {
  key: string
  path: string
  detail: string
}

function sameSignature(a: RouteEntry, b: RouteEntry): boolean {
  return a.entry === b.entry && isDeepStrictEqual(a.layouts, b.layouts) && isDeepStrictEqual(a.modules, b.modules)
}

function describeDifference(base: RouteEntry, head: RouteEntry): string {
  const parts: string[] = []
  if (base.entry !== head.entry) parts.push(`entry ${base.entry ?? 'none'} → ${head.entry ?? 'none'}`)
  if (!isDeepStrictEqual(base.layouts, head.layouts)) parts.push(`layouts [${base.layouts.join(', ')}] → [${head.layouts.join(', ')}]`)
  if (!isDeepStrictEqual(base.modules, head.modules)) parts.push(`modules [${base.modules.join(', ')}] → [${head.modules.join(', ')}]`)
  return parts.join('; ')
}

/** Base routes that disappeared or changed in the head (same key, entry module, layouts and referenced modules). */
export function compareRouteTables(base: RouteTable, head: RouteTable): RouteChange[] {
  const remaining = [...head.routes]
  const changed: RouteChange[] = []
  for (const route of base.routes) {
    const exact = remaining.findIndex((h) => h.key === route.key && sameSignature(route, h))
    if (exact !== -1) {
      remaining.splice(exact, 1)
      continue
    }
    const sameKey = remaining.find((h) => h.key === route.key)
    changed.push({ key: route.key, path: route.path, detail: sameKey ? `route ${route.path} changed: ${describeDifference(route, sameKey)}` : `route ${route.path} (${route.key}) was removed` })
  }
  return changed
}

/** Bindings of the import declarations of a file, per module specifier. */
function importBindings(sf: ts.SourceFile): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const set = result.get(statement.moduleSpecifier.text) ?? new Set<string>()
    result.set(statement.moduleSpecifier.text, set)
    for (const b of declarationBindings(statement)) set.add(b)
  }
  return result
}

function declarationBindings(decl: ts.ImportDeclaration): string[] {
  const clause = decl.importClause
  if (!clause) return []
  const bindings: string[] = []
  if (clause.name) bindings.push(`default as ${clause.name.text}`)
  const named = clause.namedBindings
  if (named && ts.isNamespaceImport(named)) bindings.push(`* as ${named.name.text}`)
  if (named && ts.isNamedImports(named)) for (const el of named.elements) bindings.push(`${(el.propertyName ?? el.name).text} as ${el.name.text}`)
  return bindings
}

/**
 * Removed lines of a routes file that are not explained by a widened import: a base import declaration whose
 * module is still imported in the head with every one of its bindings (adding `b` to `import { a } from "./m"`
 * rewrites the line without changing anything that existed). Any parse problem leaves every line unexplained.
 */
export function unexplainedRemovedLines(file: string, baseCode: string, headCode: string, removed: readonly number[]): number[] {
  if (removed.length === 0) return []
  const base = parseIsolated(file, baseCode)
  const head = parseIsolated(file, headCode)
  if (base.errors.length > 0 || head.errors.length > 0) return [...removed]
  const headImports = importBindings(head.sourceFile)
  const explained = new Set<number>()
  for (const statement of base.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const headSet = headImports.get(statement.moduleSpecifier.text)
    if (!headSet || !declarationBindings(statement).every((b) => headSet.has(b))) continue
    const first = base.sourceFile.getLineAndCharacterOfPosition(statement.getStart(base.sourceFile)).line + 1
    const last = base.sourceFile.getLineAndCharacterOfPosition(statement.end).line + 1
    for (let line = first; line <= last; line++) explained.add(line)
  }
  return removed.filter((line) => !explained.has(line))
}

/** Lines of the head's routes that the base table does not have (by key), in `file`. Empty when the head has no spans. */
export function newRouteLines(file: string, base: RouteTable, head: RouteTable): Set<number> {
  const baseKeys = new Set(base.routes.map((r) => r.key))
  const lines = new Set<number>()
  for (const span of head.spans ?? []) {
    if (span.file !== file || baseKeys.has(span.key)) continue
    for (let line = span.start; line <= span.end; line++) lines.add(line)
  }
  return lines
}

/** Lines that hold code: the lines of every token (comments and blank lines are not tokens). */
function codeLines(sf: ts.SourceFile): Set<number> {
  const lines = new Set<number>()
  const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    const children = node.getChildren(sf)
    if (children.length > 0) {
      for (const child of children) visit(child)
      return
    }
    if (ts.isJsxText(node) && node.containsOnlyTriviaWhiteSpaces) return
    const start = node.getStart(sf)
    if (node.end <= start) return
    for (let line = lineOf(start); line <= lineOf(node.end - 1); line++) lines.add(line)
  }
  visit(sf)
  return lines
}

/**
 * A top-level declaration that runs no code when the module loads: a function declaration, or `const`/`let` whose
 * values are functions or literals. Existing code cannot use a new one without a changed line.
 */
function isInertDeclaration(statement: ts.Statement): boolean {
  if (ts.isFunctionDeclaration(statement)) return true
  if (!ts.isVariableStatement(statement)) return false
  return statement.declarationList.declarations.every((d) => {
    const value = d.initializer
    if (value === undefined) return false
    return ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isStringLiteral(value) || ts.isNumericLiteral(value)
      || ts.isNoSubstitutionTemplateLiteral(value) || value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword || value.kind === ts.SyntaxKind.NullKeyword
  })
}

/**
 * Added lines of a routes file that change something other than routes: lines with code that are not part of an
 * import declaration, of a new inert declaration (all its lines added), or of `newRoutes` (the lines of routes the
 * base did not have). Blank lines and comments change nothing. Any parse problem leaves every line unexplained.
 */
export function unexplainedAddedLines(file: string, headCode: string, added: readonly number[], newRoutes: ReadonlySet<number>): number[] {
  if (added.length === 0) return []
  const { sourceFile: sf, errors } = parseIsolated(file, headCode)
  if (errors.length > 0) return [...added]
  const code = codeLines(sf)
  const addedSet = new Set(added)
  const explained = new Set<number>()
  for (const statement of sf.statements) {
    const first = sf.getLineAndCharacterOfPosition(statement.getStart(sf)).line + 1
    const last = sf.getLineAndCharacterOfPosition(statement.end).line + 1
    const lines = Array.from({ length: last - first + 1 }, (_, i) => first + i)
    const newInert = isInertDeclaration(statement) && lines.every((line) => addedSet.has(line))
    if (ts.isImportDeclaration(statement) || newInert) for (const line of lines) explained.add(line)
  }
  return added.filter((line) => code.has(line) && !explained.has(line) && !newRoutes.has(line))
}

/**
 * Whether the head lost code of the base outside its imports: every token of the base must still be there, in order.
 * A changed token can hide in lines that differ only by spaces, such as a string.
 */
export function losesTokens(file: string, baseCode: string, headCode: string): boolean {
  const tokens = (code: string): string[] => {
    const { sourceFile: sf } = parseIsolated(file, code)
    return sf.statements.filter((s) => !ts.isImportDeclaration(s)).flatMap((s) => codeTokens(s, sf))
  }
  const head = tokens(headCode)
  let at = 0
  for (const token of tokens(baseCode)) {
    while (at < head.length && head[at] !== token) at++
    if (at === head.length) return true
    at++
  }
  return false
}

function normalizedText(node: ts.Node, sf: ts.SourceFile): string {
  return node.getText(sf).replace(/\s+/g, ' ').trim()
}

/**
 * What an export declaration exports, one key per binding: `type? <module>:<name> as <alias>`, `<module>:*` or
 * `<module>:* as <ns>` (`<module>` is empty for local exports).
 */
function exportBindings(statement: ts.ExportDeclaration): string[] {
  const from = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : ''
  const clause = statement.exportClause
  if (!clause) return [`${statement.isTypeOnly ? 'type ' : ''}${from}:*`]
  if (ts.isNamespaceExport(clause)) return [`${statement.isTypeOnly ? 'type ' : ''}${from}:* as ${clause.name.text}`]
  return clause.elements.map((el) => `${statement.isTypeOnly || el.isTypeOnly ? 'type ' : ''}${from}:${(el.propertyName ?? el.name).text} as ${el.name.text}`)
}

/**
 * Barrel rule: the file only contains export declarations and every binding the base exports is exported by the
 * head the same way (same module, name and type-only flag). Adding a name to an existing list is like adding a
 * declaration: nothing that existed changes.
 */
export function checkBarrelAdditive(file: string, baseCode: string, headCode: string): AdditiveResult {
  const base = parseIsolated(file, baseCode)
  const head = parseIsolated(file, headCode)
  const problems: string[] = []
  if (base.errors.length > 0) problems.push(`the base version does not parse: ${base.errors[0]?.message ?? ''}`)
  if (head.errors.length > 0) problems.push(`the head version does not parse: ${head.errors[0]?.message ?? ''}`)
  if (problems.length > 0) return { additive: false, problems }
  const baseOther = base.sourceFile.statements.find((s) => !ts.isExportDeclaration(s))
  const headOther = head.sourceFile.statements.find((s) => !ts.isExportDeclaration(s))
  const versions = baseOther && headOther ? 'the file contains' : baseOther ? 'the base version contains' : 'the head version contains'
  const other = headOther ? normalizedText(headOther, head.sourceFile) : baseOther ? normalizedText(baseOther, base.sourceFile) : undefined
  if (other !== undefined) problems.push(`${versions} a statement that is not an export declaration (not a pure barrel): "${other.slice(0, 80)}"`)
  const headBindings = new Set(head.sourceFile.statements.flatMap((s) => (ts.isExportDeclaration(s) ? exportBindings(s) : [])))
  for (const s of base.sourceFile.statements) {
    if (ts.isExportDeclaration(s) && !exportBindings(s).every((b) => headBindings.has(b))) problems.push(`export removed or changed: "${normalizedText(s, base.sourceFile)}"`)
  }
  return { additive: problems.length === 0, problems }
}

export class JsonParseError extends Error {}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new JsonParseError(`the ${label} version is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareJson(base: unknown, head: unknown, path: string, problems: string[]): void {
  if (isPlainObject(base)) {
    if (!isPlainObject(head)) {
      problems.push(`${path || '(root)'} is no longer an object`)
      return
    }
    for (const key of Object.keys(base)) {
      const child = path === '' ? key : `${path}.${key}`
      if (!Object.hasOwn(head, key)) problems.push(`key ${child} was removed`)
      else compareJson(base[key], head[key], child, problems)
    }
    return
  }
  if (!isDeepStrictEqual(base, head)) problems.push(`value of ${path || '(root)'} changed`)
}

/** i18n rule: every base key exists in the head with the same value (deep comparison). Throws JsonParseError. */
export function checkI18nAdditive(baseText: string, headText: string): AdditiveResult {
  const base = parseJson(baseText, 'base')
  const head = parseJson(headText, 'head')
  const problems: string[] = []
  compareJson(base, head, '', problems)
  return { additive: problems.length === 0, problems }
}

/** `export { type A, type B } from …` */
function namesOnlyInlineTypes(s: ts.ExportDeclaration): boolean {
  return s.exportClause !== undefined && ts.isNamedExports(s.exportClause) && s.exportClause.elements.every((e) => e.isTypeOnly)
}

/**
 * Whether a TS file only declares types (interfaces, type aliases, type-only imports/exports, ambient declarations):
 * emitters erase all of it, so changing it cannot change runtime behavior. Enums and namespaces with values do not count.
 * Under `options` that keep inline type statements, only `import type` and `export type` statements are erased.
 */
export function isTypeOnlyModule(file: string, code: string, options: ts.CompilerOptions): boolean {
  if (!TS_FILE.test(file)) return false
  const { sourceFile: sf, errors } = parseIsolated(file, code)
  if (errors.length > 0) return false
  // A declaration file emits nothing, whatever the options.
  const keeps = keepsInlineTypeStatements(options) && !sf.isDeclarationFile
  return sf.statements.every((s) => {
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) return true
    // Bindings imported into a file that only declares types can only be used in type positions: erased. A side-effect
    // import (`import './x'`) runs code, so it does not count.
    if (ts.isImportDeclaration(s)) return s.importClause !== undefined && (!keeps || isTypeOnlyImport(s.importClause))
    // A local `export { type A }` loads no module, so only a re-export with `from` is kept.
    if (ts.isExportDeclaration(s)) return s.isTypeOnly || ((!keeps || s.moduleSpecifier === undefined) && namesOnlyInlineTypes(s))
    const modifiers = ts.canHaveModifiers(s) ? (ts.getModifiers(s) ?? []) : []
    return modifiers.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword) && !ts.isEnumDeclaration(s) && !ts.isVariableStatement(s)
  })
}

/**
 * Why a modified routes file is not only new routes, beyond its route table: removed lines, base code that is gone,
 * and added code outside new routes and imports. Empty when the file only adds routes. A null `baseRoutes` means
 * the head table is also the base, so no route is new.
 */
export function routesFileProblems(file: ChangedFile, baseCode: string, headCode: string, baseRoutes: RouteTable | null, headRoutes: RouteTable): string[] {
  const removed = unexplainedRemovedLines(file.path, baseCode, headCode, file.removed.map((l) => l.line))
  if (removed.length > 0) return [`${removed.length} line(s) removed (line ${removed.join(', ')} of the base)`]
  const problems: string[] = []
  if (losesTokens(file.path, baseCode, headCode)) problems.push('code of the base is gone though no line was removed (a string, JSX text, or code on an import line)')
  const added = unexplainedAddedLines(file.path, headCode, file.added.map((l) => l.line), newRouteLines(file.path, baseRoutes ?? headRoutes, headRoutes))
  if (added.length > 0) problems.push(`${added.length} added line(s) of code are not part of a new route, an import or a new declaration (line ${added.join(', ')})`)
  return problems
}
