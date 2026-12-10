import { describe, expect, it } from 'vitest'
import { newRouteRanges, routesFileProblems, unexplainedAddedLines, type CodeRange } from '../../src/classify/routes-file.js'
import { reactRouterAdapter } from '../../src/routes/react-router/index.js'
import type { RouteEntry, RouteTable } from '../../src/routes/types.js'

const route = (key: string, entry: string | null, layouts: string[] = []): RouteEntry => ({ key, path: `/${key}`, index: false, entry, modules: entry ? [entry] : [], layouts })

describe('routes rule: added lines', () => {
  /** Lines of `code`, numbered from 1. */
  const lines = (code: string): number[] => code.split('\n').slice(0, -1).map((_, i) => i + 1)
  const lineOf = (code: string, text: string): number => code.slice(0, code.indexOf(text)).split('\n').length
  const rangeOf = (code: string, text: string): CodeRange => ({ start: code.indexOf(text), end: code.indexOf(text) + text.length })
  const added = (base: string, head: string, routes: CodeRange[] = [], isNewModule?: (specifier: string) => boolean): number[] => unexplainedAddedLines('r.tsx', base, head, lines(head), routes, isNewModule)
  const allNew = (): boolean => true

  it('explains imports with bindings, blank lines, comments and new routes; not other code', () => {
    const head = [
      "import { a } from './a'",
      'import {',
      '  b,',
      "} from './b'",
      "import type { T } from './t'",
      '',
      '// a comment',
      '/**',
      ' * JSDoc',
      ' */',
      'export const router = make([',
      '  { path: "/a" },',
      '], {',
      "  basename: '/app', /* note */",
      '  /* block',
      '     comment */',
      '  x: `one',
      '',
      'two`,',
      '})',
    ].join('\n') + '\n'
    const code = (text: string): number => lineOf(head, text)
    expect(added('', head, [rangeOf(head, '{ path: "/a" }')], allNew)).toEqual([code('export const router'), code('], {'), code('basename'), code('x: `one'), code('x: `one') + 1, code('two`'), code('})')])
  })

  it('does not explain a side-effect import: it runs the module for every page', () => {
    expect(added('', "import './global.css'\nimport 'core-js/stable'\n")).toEqual([1, 2])
  })

  it('does not explain an import of a name the base uses without importing it', () => {
    const base = "export const r = [{ loader: () => fetch('/x') }]\n"
    expect(added(base, "import { fetch } from './mock'\n")).toEqual([1])
    // A binding the base already imported from the same module (a widened import) is not new.
    expect(added("import { a } from './m'\nexport const r = a\n", "import { a, b } from './m'\n")).toEqual([])
  })

  it('does not explain a value import of a module the base does not run and the PR does not add: its code now runs for every page', () => {
    const head = "import { tracker } from './analytics'\nimport Page from './pages/New'\n"
    expect(unexplainedAddedLines('r.tsx', '', head, [1, 2], [], (specifier) => specifier === './pages/New')).toEqual([1])
    // A new binding of a module the base already runs runs nothing new.
    expect(added("import { a } from './analytics'\nexport const r = a\n", "import { a, tracker } from './analytics'\n")).toEqual([])
    // A module the base imports only for types does not run in the base.
    expect(added("import type { T } from './analytics'\n", "import { tracker } from './analytics'\n")).toEqual([1])
    expect(added("import { type T } from './analytics'\n", "import { tracker } from './analytics'\n")).toEqual([1])
    // The build drops a base import whose names are used only as types, as a property name or in a type query.
    const typeUseOnly = "import { T } from './analytics'\nexport type A = T | typeof T\nexport const o = { T: 1 }, p = o.T\n"
    expect(added(typeUseOnly, "import { tracker } from './analytics'\n")).toEqual([1])
    // A use as a value in JSX or a call keeps the base import.
    expect(added("import { Page } from './analytics'\nexport const e = <Page />\n", "import { tracker } from './analytics'\n")).toEqual([])
  })

  it('explains new top-level declarations that run no code when the module loads', () => {
    const head = [
      "export const lazyPage = () => import('./Page')",
      'export function helper(n: number) {',
      '  return n * 2',
      '}',
      "const LABEL = 'x' as const",
      'let count = -1, other = `t`',
      'const handler = function () { return 1 }',
      'export type Crumb = { label: string }',
      'interface Props { id: string }',
    ].join('\n') + '\n'
    expect(added('', head)).toEqual([])
  })

  it('does not explain declarations that run code, are not const or let, or reuse a name of the base', () => {
    const base = "export const r = [{ loader: () => fetch('/x') }]\nvar basename = '/app'\n"
    const head = [
      'const setup = init()',
      'const opts = { a: 1 }',
      'const copy = other.value',
      'export class Box {}',
      "var basename = '/evil'",
      'function fetch() { return 1 }',
      'const { length } = LABEL',
      'enum Mode { A }',
    ].join('\n') + '\n'
    expect(added(base, head)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('does not explain a declaration that is only partly added', () => {
    const head = 'export const after = () =>\n  2\n'
    expect(unexplainedAddedLines('r.tsx', '', head, [1], [])).toEqual([1])
  })

  it('checks every statement of a line, not only the first', () => {
    const head = [
      "const LABEL = 'x'; setup()",
      'function f() {} f()',
      "import { x } from './x'; configure()",
      "export const more = [{ path: '/more' }]; flag = 1",
    ].join('\n') + '\n'
    expect(added('', head, [rangeOf(head, "{ path: '/more' }")])).toEqual([1, 2, 3, 4])
  })

  it('does not explain a new route whose code runs when the module loads', () => {
    const head = [
      'export const r = [',
      "  { path: '/a', loader: makeLoader(client) },",
      "  { path: '/b', handle: (flag = true) },",
      "  { path: '/c', lazy: () => import('./C'), element: <Page />, loader: async () => load() },",
      ']',
    ].join('\n') + '\n'
    const routes = [rangeOf(head, "{ path: '/a'"), rangeOf(head, "{ path: '/b'"), rangeOf(head, "{ path: '/c'")].map((r) => ({ start: r.start, end: head.indexOf('}', r.start) + 1 }))
    expect(unexplainedAddedLines('r.tsx', '', head, [2, 3, 4], routes)).toEqual([2, 3])
  })

  it('treats every added line as unexplained when the base or the head does not parse', () => {
    expect(unexplainedAddedLines('r.tsx', '', 'const = (', [1], [])).toEqual([1])
    expect(unexplainedAddedLines('r.tsx', 'const = (', "import { a } from './a'\n", [1], [])).toEqual([1])
  })

  it('takes the code ranges of head routes whose key the base does not have, in the given file only', () => {
    const table = (keys: string[], spans: RouteTable['spans']): RouteTable => ({ routes: keys.map((k) => route(k, null)), dynamic: [], sources: [], spans })
    const headTable = table(['a', 'b', 'c'], [
      { key: 'a', file: 'r.tsx', start: 2, end: 3 },
      { key: 'b', file: 'r.tsx', start: 5, end: 6 },
      { key: 'c', file: 'other.tsx', start: 1, end: 1 },
    ])
    expect(newRouteRanges('r.tsx', table(['a'], []), headTable)).toEqual([{ start: 5, end: 6 }])
    expect(newRouteRanges('r.tsx', table([], []), headTable)).toEqual([{ start: 2, end: 3 }, { start: 5, end: 6 }])
  })

  it('does not take the code range of a route object that an existing route also uses', () => {
    // `shared` is a child of the existing route `a` and of the new route `b`: code added to it runs for `a > s` too.
    const table = (keys: string[], spans: RouteTable['spans']): RouteTable => ({ routes: keys.map((k) => route(k, null)), dynamic: [], sources: [], spans })
    const headTable = table(['a', 'a > s', 'b', 'b > s'], [
      { key: 'a', file: 'r.tsx', start: 20, end: 30 },
      { key: 'a > s', file: 'r.tsx', start: 2, end: 10 },
      { key: 'b', file: 'r.tsx', start: 40, end: 50 },
      { key: 'b > s', file: 'r.tsx', start: 2, end: 10 },
    ])
    expect(newRouteRanges('r.tsx', table(['a', 'a > s'], []), headTable)).toEqual([{ start: 40, end: 50 }])
  })

  it('does not explain a separator alone: it can join or split the code around it', () => {
    const base = "import { make } from './m'\nexport const router = make\n(opts)\n"
    expect(unexplainedAddedLines('r.tsx', base, "import { make } from './m'\nexport const router = make\n;\n(opts)\n", [3], [])).toEqual([3])
    expect(unexplainedAddedLines('r.tsx', base, "import { make } from './m'\nexport const router = make\n,\n(opts)\n", [3], [])).toEqual([3])
  })

  it('explains the comma after a new route, not a comma after an existing one', () => {
    const head = "export const r = [\n  { path: '/a' }\n  ,\n  { path: '/b' },\n]\n"
    expect(unexplainedAddedLines('r.tsx', '', head, [3, 4], [rangeOf(head, "{ path: '/b' }")])).toEqual([3])
  })

  it('does not explain a new route with a getter or a computed name: they run when the module loads', () => {
    const head = [
      'export const r = [',
      "  { path: '/a', handle: { [setup()]() {} } },",
      "  { path: '/b', handle: { get [setup()]() { return 1 } } },",
      "  { path: '/c', get loader() { return setup() } },",
      "  { path: '/d', handle: { m() { return setup() }, set v(x) {} } },",
      ']',
    ].join('\n') + '\n'
    const routes = ["{ path: '/a'", "{ path: '/b'", "{ path: '/c'", "{ path: '/d'"].map((t) => {
      const start = head.indexOf(t)
      return { start, end: head.indexOf('\n', start) - 1 }
    })
    expect(unexplainedAddedLines('r.tsx', '', head, [2, 3, 4, 5], routes)).toEqual([2, 3, 4])
  })

  it('does not explain an import that binds no value: its module may still run', () => {
    expect(added('', "import {} from './polyfill'\nimport { type T } from './types'\nimport { type U, Page } from './page'\n", [], allNew)).toEqual([1, 2])
  })

  it('does not explain await using: it adds a top-level await', () => {
    expect(added('', 'await using z = () => 1\n')).toEqual([1])
  })

  it('does not explain an added comment that changes the build', () => {
    const head = [
      '/** @jsxImportSource @emotion/react */',
      '// plain note',
      "export const r = [{ lazy: () => import(/* webpackMode: \"eager\" */ './A') }]",
      "const load = () => import(/* @vite-ignore */ path)",
    ].join('\n') + '\n'
    expect(unexplainedAddedLines('r.tsx', '', head, [1, 2], [])).toEqual([1])
    expect(added('', head).filter((l) => l !== 3)).toEqual([1, 4])
  })

  it('does not explain an added pure annotation: the bundler can drop the call or the calls it marks', () => {
    const head = "/* @__PURE__ */\ninit()\n/* #__NO_SIDE_EFFECTS__ */\nfunction setup() {}\n// #__PURE__\n"
    expect(unexplainedAddedLines('r.tsx', '', head, [1, 3, 5], [])).toEqual([1, 3, 5])
  })

  it('names the problems of a routes file, and says when its head does not parse', () => {
    const base = "export const r = make([\n  { path: '/a' },\n])\n"
    const head = "export const r = make([\n  { path: '/a' },\n  { path: '/b' },\n])\n"
    const headTable: RouteTable = { routes: [route('a', null), route('b', null)], dynamic: [], sources: [], spans: [{ key: 'b', file: 'r.tsx', ...rangeOf(head, "{ path: '/b' }") }] }
    const file = { path: 'r.tsx', added: [3], removed: [] }
    expect(routesFileProblems({ file, baseCode: base, headCode: head, baseTable: { ...headTable, routes: [route('a', null)] }, headTable })).toEqual([])
    // The same head with no new key in the base table: line 3 is not a new route.
    expect(routesFileProblems({ file, baseCode: base, headCode: head, baseTable: headTable, headTable })).toEqual(['1 added line(s) of code are not part of a new route, an inert import or a new declaration (line 3)'])
    expect(routesFileProblems({ file: { path: 'r.tsx', added: [1], removed: [] }, baseCode: base, headCode: 'const = (', baseTable: headTable, headTable })).toEqual(['the head of the file does not parse: no added line can be checked'])
    expect(routesFileProblems({ file: { path: 'r.tsx', added: [3], removed: [] }, baseCode: 'const = (', headCode: head, baseTable: headTable, headTable })).toEqual(['the base of the file does not parse: no added line can be checked'])
  })

  it('says a route object shared with an existing route is not new, read by the React Router adapter', () => {
    const extract = (code: string): RouteTable => reactRouterAdapter.extract({ file: 'r.tsx', code, files: [], resolve: (specifier) => ({ kind: 'external', specifier }), read: () => undefined })
    const lines = (...l: string[]): string => l.join('\n') + '\n'
    const base = lines("import { createBrowserRouter } from 'react-router'", 'const shared = {', "  path: 'orders',", '}', 'export const router = createBrowserRouter([', "  { path: '/', children: [shared] },", '])')
    const head = lines("import { createBrowserRouter } from 'react-router'", 'const shared = {', "  path: 'orders',", "  loader: () => fetch('/x'),", '}', 'export const router = createBrowserRouter([', "  { path: '/', children: [shared] },", "  { path: '/admin', children: [shared] },", '])')
    const problems = routesFileProblems({ file: { path: 'r.tsx', added: [4, 8], removed: [] }, baseCode: base, headCode: head, baseTable: extract(base), headTable: extract(head) })
    expect(problems).toEqual(['1 added line(s) of code are not part of a new route, an inert import or a new declaration (line 4)'])
  })

  it('says when the directives at the top of the file change: an import above them turns them into plain strings', () => {
    const body = "export const r = make([\n  { path: '/a' },\n])\n"
    const base = `'use client'\n${body}`
    const table: RouteTable = { routes: [route('a', null)], dynamic: [], sources: [], spans: [] }
    const change = (headCode: string, added: number[]) => routesFileProblems({ file: { path: 'r.tsx', added, removed: [] }, baseCode: base, headCode, baseTable: table, headTable: table, isNewModule: (s) => s === './a' })
    expect(change(`import { a } from './a'\n'use client'\n${body}`, [1])).toEqual(["the directives at the top of the file changed (base: 'use client'; head: none)"])
    expect(change(`'use client'\nimport { a } from './a'\n${body}`, [2])).toEqual([])
  })
})
