import ts from 'typescript'
import { isTypeOnlyImport, parseIsolated, unwrap } from '../project/parse.js'
import type { RouteTable } from '../routes/types.js'
import { bindingsOf, importBindings, losesTokens, unexplainedRemovedLines } from './additive.js'

/** Character offsets `[start, end)` in the code of one file. */
export interface CodeRange {
  start: number
  end: number
}

/**
 * Code ranges of the head's routes, in `file`, whose key the base table does not have. A range that an existing
 * route also has is left out: one route object can be a child of an existing route and of a new route, and code
 * added to it runs for both.
 */
export function newRouteRanges(file: string, base: RouteTable, head: RouteTable): CodeRange[] {
  const baseKeys = new Set(base.routes.map((r) => r.key))
  const spans = head.spans.filter((s) => s.file === file)
  const existing = new Set(spans.filter((s) => baseKeys.has(s.key)).map((s) => `${s.start}:${s.end}`))
  return spans.filter((s) => !baseKeys.has(s.key) && !existing.has(`${s.start}:${s.end}`)).map(({ start, end }) => ({ start, end }))
}

const lineOf = (sf: ts.SourceFile, pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1

/** Lines `first..last` that a range of the code covers. */
function linesOf(sf: ts.SourceFile, start: number, end: number): number[] {
  const first = lineOf(sf, start)
  return Array.from({ length: lineOf(sf, Math.max(start, end - 1)) - first + 1 }, (_, i) => first + i)
}

/** Calls each leaf node of the code, the end-of-file token too. JSDoc is skipped: it is a comment. */
function forEachLeaf(sf: ts.SourceFile, visit: (leaf: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    // The JSDoc node kinds form one range of `SyntaxKind`.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    const children = node.getChildren(sf)
    if (children.length === 0) visit(node)
    for (const child of children) walk(child)
  }
  walk(sf)
}

/** A leaf that is code: not the end of the file and not whitespace-only JSX text. */
const isToken = (sf: ts.SourceFile, leaf: ts.Node): boolean => leaf.end > leaf.getStart(sf) && !(ts.isJsxText(leaf) && leaf.containsOnlyTriviaWhiteSpaces)

/**
 * A comment that changes the build output: a JSX pragma, a webpack magic comment, `@vite-ignore`, or a pure annotation
 * (`__PURE__`, `__NO_SIDE_EFFECTS__`) that lets the bundler drop a call whose result is not used.
 */
const BUILD_COMMENT = /@jsx|\bwebpack[A-Z]\w*\s*:|@vite-ignore|[@#]__(?:PURE|NO_SIDE_EFFECTS)__/

/** Ranges of the comments that change the build. */
function buildComments(sf: ts.SourceFile): CodeRange[] {
  const ranges: CodeRange[] = []
  const text = sf.getFullText()
  forEachLeaf(sf, (leaf) => {
    // JSX text is not trivia: a `//` in it is text.
    if (ts.isJsxText(leaf)) return
    // The trivia before a leaf: comments on the line of the token before it, then comments on later lines.
    const comments = [...(ts.getTrailingCommentRanges(text, leaf.pos) ?? []), ...(ts.getLeadingCommentRanges(text, leaf.pos) ?? [])]
    for (const c of comments) if (BUILD_COMMENT.test(text.slice(c.pos, c.end))) ranges.push({ start: c.pos, end: c.end })
  })
  return ranges
}

/** Every name written in a file: declared, imported or used. */
function namesOf(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const walk = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.add(node.text)
    ts.forEachChild(node, walk)
  }
  walk(sf)
  return names
}

/** Code that runs when the module loads: calls, `new`, assignments, updates, `await`, `delete`, classes, spreads. Function bodies do not run. */
function runsCodeOnLoad(node: ts.Node): boolean {
  // React Router copies each route object when the router is made, and the copy calls every getter.
  if (ts.isGetAccessor(node)) return true
  // A computed name runs when the object is made, though the body does not.
  if (ts.isMethodDeclaration(node) || ts.isSetAccessor(node)) return ts.isComputedPropertyName(node.name) && runsCodeOnLoad(node.name.expression)
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) return false
  if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node) || ts.isAwaitExpression(node) || ts.isDeleteExpression(node)) return true
  if (ts.isClassLike(node) || ts.isSpreadElement(node) || ts.isSpreadAssignment(node) || ts.isJsxSpreadAttribute(node)) return true
  if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true
  if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) return true
  return ts.forEachChild(node, runsCodeOnLoad) === true
}

/** A value that runs no code and reads nothing: a function, a literal, a signed number, `as const`. */
function isInertValue(expr: ts.Expression): boolean {
  const e = unwrap(expr)
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true
  if (ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isBigIntLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword) return true
  return ts.isPrefixUnaryExpression(e) && (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.PlusToken) && ts.isNumericLiteral(e.operand)
}

/**
 * A new top-level declaration that changes nothing the base does: a type, or a function declaration or `const`/`let`
 * of inert values whose names the base file never writes (a new `fetch` would replace the global that existing code
 * calls). `var` is out: it can assign a name again. `using` and `await using` are out: they run code.
 */
function isInertDeclaration(statement: ts.Statement, baseNames: ReadonlySet<string>): boolean {
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return true
  if (ts.isFunctionDeclaration(statement)) return statement.name !== undefined && !baseNames.has(statement.name.text)
  if (!ts.isVariableStatement(statement)) return false
  // `AwaitUsing` holds the `Const` bit: compare the whole block-scoped kind.
  const kind: ts.NodeFlags = statement.declarationList.flags & ts.NodeFlags.BlockScoped
  if (kind !== ts.NodeFlags.Const && kind !== ts.NodeFlags.Let) return false
  return statement.declarationList.declarations.every((d) => ts.isIdentifier(d.name) && !baseNames.has(d.name.text) && d.initializer !== undefined && isInertValue(d.initializer))
}

/** An import that binds a value. An import that binds no value may or may not run its module. */
function bindsValue(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause
  return clause !== undefined && !isTypeOnlyImport(clause) && bindingsOf(statement).some((b) => !b.typeOnly)
}

/** Names a file reads as values: not in imports, types, property names or property accesses (`o.name`). */
function valueNamesOf(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    if (ts.isPropertyAccessExpression(node)) {
      walk(node.expression)
    } else if (ts.isPropertyAssignment(node)) {
      if (ts.isComputedPropertyName(node.name)) walk(node.name)
      walk(node.initializer)
    } else {
      if (ts.isIdentifier(node)) names.add(node.text)
      ts.forEachChild(node, walk)
    }
  }
  walk(sf)
  return names
}

/**
 * Specifiers of the modules a file runs: it imports a value from them and reads that value. The build drops an import
 * whose names are only used as types, so the module of such an import does not run.
 */
function runModules(sf: ts.SourceFile): Set<string> {
  const read = valueNamesOf(sf)
  return new Set(sf.statements.flatMap((s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && bindsValue(s) && bindingsOf(s).some((b) => !b.typeOnly && read.has(b.local)) ? [s.moduleSpecifier.text] : []))
}

/**
 * An import that changes nothing the base does: a type-only import, or one that binds a value of a module that the
 * base already runs (`runModules`) or that the PR adds, and whose bindings are each either already imported
 * by the base from the same module or a name the base file never writes. Any other import runs a module for every
 * page that did not run before (`import './x'`, `import {} from './x'`, or a value of an unchanged module the base does
 * not import).
 */
function isInertImport(statement: ts.ImportDeclaration, base: BaseFacts, isNewModule: (specifier: string) => boolean): boolean {
  const clause = statement.importClause
  if (clause === undefined || !ts.isStringLiteral(statement.moduleSpecifier)) return false
  if (isTypeOnlyImport(clause)) return true
  const specifier = statement.moduleSpecifier.text
  if (!bindsValue(statement) || !(base.runs.has(specifier) || isNewModule(specifier))) return false
  const fromBase = base.imports.get(specifier)
  return bindingsOf(statement).every((b) => fromBase?.has(b.key) === true || !base.names.has(b.local))
}

/** What the base file has: the names it writes, the bindings of its imports by module, and the modules it runs. */
interface BaseFacts {
  names: ReadonlySet<string>
  imports: ReadonlyMap<string, ReadonlySet<string>>
  runs: ReadonlySet<string>
}

/** Whether a top-level statement of the head changes nothing the base does. A declaration must be all added lines. */
function isInertStatement(sf: ts.SourceFile, statement: ts.Statement, added: ReadonlySet<number>, base: BaseFacts, isNewModule: (specifier: string) => boolean): boolean {
  if (ts.isImportDeclaration(statement)) return isInertImport(statement, base, isNewModule)
  if (!isInertDeclaration(statement, base.names)) return false
  return linesOf(sf, statement.getStart(sf), statement.end).every((line) => added.has(line))
}

/**
 * Added lines of a routes file that change something other than routes. `isNewModule` says whether an import specifier
 * of the file names a module that the PR adds. A token is explained when it is in an inert import, in a new inert
 * declaration whose lines are all added, or in a new route (`newRoutes`) that runs no code when the module loads. A
 * comma is explained when the token before it is. An added line is unexplained when it holds a token that is not
 * explained, or a comment that changes the build (`@jsx…`, `webpack…:`, `@vite-ignore`, `__PURE__`,
 * `__NO_SIDE_EFFECTS__`). Blank lines and other comments hold no token. When the base or the head does not parse, every added line is
 * unexplained.
 */
export function unexplainedAddedLines(file: string, baseCode: string, headCode: string, added: readonly number[], newRoutes: readonly CodeRange[], isNewModule: (specifier: string) => boolean = () => false): number[] {
  if (added.length === 0) return []
  const base = parseIsolated(file, baseCode)
  const { sourceFile: sf, errors } = parseIsolated(file, headCode)
  if (errors.length > 0 || base.errors.length > 0) return [...added]
  const addedSet = new Set(added)
  const facts: BaseFacts = { names: namesOf(base.sourceFile), imports: importBindings(base.sourceFile), runs: runModules(base.sourceFile) }
  const explained: CodeRange[] = []
  for (const statement of sf.statements) {
    if (isInertStatement(sf, statement, addedSet, facts, isNewModule)) explained.push({ start: statement.getStart(sf), end: statement.end })
  }
  const routeNodes = new Set(newRoutes.map((r) => `${r.start}:${r.end}`))
  const visit = (node: ts.Node): void => {
    if (routeNodes.has(`${node.getStart(sf)}:${node.end}`) && !runsCodeOnLoad(node)) explained.push({ start: node.getStart(sf), end: node.end })
    ts.forEachChild(node, visit)
  }
  visit(sf)
  const isExplained = (leaf: ts.Node): boolean => explained.some((r) => leaf.getStart(sf) >= r.start && leaf.end <= r.end)
  const unexplained = new Set<number>()
  let previous: ts.Node | undefined
  forEachLeaf(sf, (leaf) => {
    if (!isToken(sf, leaf)) return
    // The comma after a new route belongs to the array around it.
    const ok = isExplained(leaf) || (leaf.kind === ts.SyntaxKind.CommaToken && previous !== undefined && isExplained(previous))
    previous = leaf
    if (!ok) for (const line of linesOf(sf, leaf.getStart(sf), leaf.end)) unexplained.add(line)
  })
  for (const c of buildComments(sf)) for (const line of linesOf(sf, c.start, c.end)) unexplained.add(line)
  return added.filter((line) => unexplained.has(line))
}

/** The directives at the top of a file (`'use client'`, `'use strict'`), in order. Below other code they are plain strings. */
function directivesOf(sf: ts.SourceFile): string[] {
  const directives: string[] = []
  for (const statement of sf.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    directives.push(statement.expression.getText(sf))
  }
  return directives
}

export interface RoutesFileChange {
  file: { path: string; added: readonly number[]; removed: readonly number[] }
  baseCode: string
  headCode: string
  /** Route table of the base: the head table when the base table was not read. */
  baseTable: RouteTable
  headTable: RouteTable
  /** Whether an import specifier of the file names a module that the PR adds. */
  isNewModule?: (specifier: string) => boolean
}

/**
 * Why a modified routes file is not only new routes, beyond its route table: removed lines, a file that does not
 * parse, directives at the top that changed, base code that is gone, and added code that is not a new route, an inert
 * import or a new inert declaration. Empty when it only adds routes.
 */
export function routesFileProblems(change: RoutesFileChange): string[] {
  const { file, baseCode, headCode } = change
  const removed = unexplainedRemovedLines(file.path, baseCode, headCode, file.removed)
  if (removed.length > 0) return [`${removed.length} line(s) removed (line ${removed.join(', ')} of the base)`]
  const base = parseIsolated(file.path, baseCode)
  const head = parseIsolated(file.path, headCode)
  if (head.errors.length > 0) return ['the head of the file does not parse: no added line can be checked']
  if (base.errors.length > 0) return ['the base of the file does not parse: no added line can be checked']
  const problems: string[] = []
  const [baseDirectives, headDirectives] = [base, head].map((parsed) => directivesOf(parsed.sourceFile).join(', ') || 'none')
  if (baseDirectives !== headDirectives) problems.push(`the directives at the top of the file changed (base: ${baseDirectives}; head: ${headDirectives})`)
  if (losesTokens(file.path, baseCode, headCode)) problems.push('code of the base is gone though no line was removed (a string, JSX text, or code on an import line)')
  const added = unexplainedAddedLines(file.path, baseCode, headCode, file.added, newRouteRanges(file.path, change.baseTable, change.headTable), change.isNewModule)
  if (added.length > 0) problems.push(`${added.length} added line(s) of code are not part of a new route, an inert import or a new declaration (line ${added.join(', ')})`)
  return problems
}
