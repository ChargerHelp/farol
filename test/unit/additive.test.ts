import { describe, expect, it } from 'vitest'
import { checkBarrelAdditive, checkI18nAdditive, compareRouteTables, JsonParseError, newRouteLines, routesFileProblems, unexplainedAddedLines, unexplainedRemovedLines } from '../../src/classify/additive.js'
import type { RouteEntry, RouteTable } from '../../src/routes/types.js'

const route = (key: string, entry: string | null, layouts: string[] = []): RouteEntry => ({ key, path: `/${key}`, index: false, entry, modules: entry ? [entry] : [], layouts })

describe('routes rule', () => {
  const base = { routes: [route('a', 'src/A.tsx'), route('b', 'src/B.tsx', ['src/L.tsx'])], dynamic: [], sources: [] }

  it('accepts new routes when every base route is unchanged', () => {
    const head = { routes: [...base.routes, route('c', 'src/C.tsx')], dynamic: [], sources: [] }
    expect(compareRouteTables(base, head)).toEqual([])
  })

  it('reports removed routes and changed entries or layouts', () => {
    const head = { routes: [route('a', 'src/A2.tsx'), route('b', 'src/B.tsx', [])], dynamic: [], sources: [] }
    expect(compareRouteTables(base, head).map((c) => c.detail)).toEqual([
      'route /a changed: entry src/A.tsx → src/A2.tsx; modules [src/A.tsx] → [src/A2.tsx]',
      'route /b changed: layouts [src/L.tsx] → []',
    ])
    expect(compareRouteTables(base, { routes: [base.routes[0] as RouteEntry], dynamic: [], sources: [] }).map((c) => c.detail)).toEqual(['route /b (b) was removed'])
  })

  it('explains removed lines of widened imports only', () => {
    const before = "import { a } from './m'\nimport {\n  x,\n  y,\n} from './n'\nimport z from './z'\nconst keep = 1\n"
    const after = "import { a, b } from './m'\nimport {\n  x,\n  y,\n  w,\n} from './n'\nimport { z2 } from './z'\nconst keep = 2\n"
    // Line 1 (widened), lines 2-5 (widened multi-line); line 6 lost its default import; line 7 is code.
    expect(unexplainedRemovedLines('r.ts', before, after, [1, 4, 6, 7])).toEqual([6, 7])
    expect(unexplainedRemovedLines('r.ts', before, 'import {', [1])).toEqual([1])
    expect(unexplainedRemovedLines('r.ts', before, after, [])).toEqual([])
  })
})

describe('routes rule: added lines', () => {
  const head = [
    "import { a } from './a'", //                 1
    'import {', //                                2
    '  b,', //                                    3
    "} from './b'", //                            4
    '', //                                        5
    '// a comment', //                            6
    '/**', //                                     7
    ' * JSDoc', //                                8
    ' */', //                                     9
    'export const router = make([', //            10
    '  { path: "/a" },', //                       11
    '], {', //                                    12
    "  basename: '/app', /* note */", //          13
    '  /* block', //                              14
    '     comment */', //                         15
    '  x: `one', //                               16
    '', //                                        17
    'two`,', //                                   18
    '})', //                                      19
  ].join('\n') + '\n'
  const all = Array.from({ length: 19 }, (_, i) => i + 1)

  it('explains imports, blank lines, comments and lines of new routes; not other code', () => {
    expect(unexplainedAddedLines('r.tsx', head, all, new Set([11]))).toEqual([10, 12, 13, 16, 17, 18, 19])
  })

  it('explains new top-level declarations that run no code when the module loads', () => {
    const code = [
      "export const lazyPage = () => import('./Page')", //   1 arrow function
      'export function helper(n: number) {', //               2 function declaration
      '  return n * 2', //                                    3
      '}', //                                                 4
      "const LABEL = 'x'", //                                 5 literal
      'let count = 1, other = `t`', //                        6 literals
      'const handler = function () { return 1 }', //          7 function expression
      'const setup = init()', //                              8 runs code: not explained
      'const opts = { a: 1 }', //                             9 object: not explained
      'export const before = () => 1', //                     10 only partly added below
      'export const after = () =>', //                        11
      '  2', //                                               12
      'export class Box {}', //                               13 class: not explained
    ].join('\n') + '\n'
    const added = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13]
    expect(unexplainedAddedLines('r.tsx', code, added, new Set())).toEqual([8, 9, 11, 13])
  })

  it('treats every added line as unexplained when the head does not parse', () => {
    expect(unexplainedAddedLines('r.tsx', 'const = (', [1], new Set([1]))).toEqual([1])
  })

  it('sees no new route when there is no base table (the head table is the base)', () => {
    const code = (routes: string): string => `export const r = make([\n${routes}])\n`
    const headTable: RouteTable = { routes: [route('a', null), route('b', null)], dynamic: [], sources: [], spans: [{ key: 'a', file: 'r.tsx', start: 2, end: 2 }, { key: 'b', file: 'r.tsx', start: 3, end: 3 }] }
    const file = { path: 'r.tsx', status: 'modified' as const, added: [{ line: 3, text: "  { path: '/b' }," }], removed: [], binary: false }
    const base = code("  { path: '/a' },\n")
    const head = code("  { path: '/a' },\n  { path: '/b' },\n")
    expect(routesFileProblems(file, base, head, null, headTable)).toEqual(['1 added line(s) of code are not part of a new route, an import or a new declaration (line 3)'])
    expect(routesFileProblems(file, base, head, { ...headTable, routes: [route('a', null)] }, headTable)).toEqual([])
  })

  it('takes the lines of head routes whose key the base does not have, in the given file only', () => {
    const table = (keys: string[], spans: RouteTable['spans']): RouteTable => ({ routes: keys.map((k) => route(k, null)), dynamic: [], sources: [], spans })
    const headTable = table(['a', 'b', 'c'], [
      { key: 'a', file: 'r.tsx', start: 2, end: 3 },
      { key: 'b', file: 'r.tsx', start: 5, end: 6 },
      { key: 'c', file: 'other.tsx', start: 1, end: 1 },
    ])
    expect([...newRouteLines('r.tsx', table(['a'], []), headTable)]).toEqual([5, 6])
    expect([...newRouteLines('r.tsx', table([], []), headTable)]).toEqual([2, 3, 5, 6])
    // An adapter that gives no spans explains no line.
    expect([...newRouteLines('r.tsx', table([], []), table(['a'], undefined))]).toEqual([])
  })
})

describe('barrel rule', () => {
  const base = "export { A } from './A'\nexport * from './B'\n"

  it('accepts new export declarations and new names in an existing list (generated clients)', () => {
    expect(checkBarrelAdditive('index.ts', base, `${base}export { C } from './C'\nexport type { T } from './T'\n`)).toEqual({ additive: true, problems: [] })
    expect(checkBarrelAdditive('index.ts', base, "export { A, Z } from './A'\nexport * from './B'\n")).toEqual({ additive: true, problems: [] })
    expect(checkBarrelAdditive('index.ts', "export type { T, U } from './types'\n", "export type { S, T, U } from './types'\n").additive).toBe(true)
  })

  it('rejects removed or edited declarations and non-export statements', () => {
    expect(checkBarrelAdditive('index.ts', base, "export { Z } from './A'\nexport * from './B'\n").problems).toEqual([`export removed or changed: "export { A } from './A'"`])
    expect(checkBarrelAdditive('index.ts', base, "export { A as B } from './A'\nexport * from './B'\n").problems).toEqual([`export removed or changed: "export { A } from './A'"`])
    expect(checkBarrelAdditive('index.ts', base, "export type { A } from './A'\nexport * from './B'\n").problems).toEqual([`export removed or changed: "export { A } from './A'"`])
    expect(checkBarrelAdditive('index.ts', base, "export { A } from './A2'\nexport * from './B'\n").additive).toBe(false)
    expect(checkBarrelAdditive('index.ts', base, `${base}const x = 1\n`).problems).toEqual(['the head version contains a statement that is not an export declaration (not a pure barrel): "const x = 1"'])
    expect(checkBarrelAdditive('index.ts', base, 'export {').additive).toBe(false)
  })

  it('ignores whitespace-only reformatting of a declaration', () => {
    expect(checkBarrelAdditive('index.ts', "export {A} from './A'", "export {A}   from './A'\nexport { B } from './B'").additive).toBe(true)
  })
})

describe('i18n rule', () => {
  it('accepts new keys, nested too', () => {
    expect(checkI18nAdditive('{"a":"1","n":{"x":"2"}}', '{"a":"1","n":{"x":"2","y":"3"},"b":"4"}')).toEqual({ additive: true, problems: [] })
  })

  it('rejects changed values, removed keys and type changes', () => {
    expect(checkI18nAdditive('{"a":"1","n":{"x":"2"},"l":[1]}', '{"a":"2","n":"flat","l":[1,2]}').problems).toEqual(['value of a changed', 'n is no longer an object', 'value of l changed'])
    expect(checkI18nAdditive('{"a":"1","b":"2"}', '{"a":"1"}').problems).toEqual(['key b was removed'])
  })

  it('throws a parse error for invalid JSON', () => {
    expect(() => checkI18nAdditive('{}', '{')).toThrow(JsonParseError)
  })
})
