import { cpSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FIXED_DATE, normalizeOutput } from '../helpers/analyze.js'
import { BASE_APP_DIR, createRepo, type TestRepo } from '../helpers/repo.js'
import { loadContext } from '../../src/cli/context.js'
import { runAnalyze } from '../../src/cli/analyze.js'
import { OutputSchema, type Output } from '../../src/output/schema.js'
import { renderReport } from '../../src/report/markdown.js'

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

/** A workspace package that ships only its build output (`dist/`, git-ignored), as tsup or tsc emit it. */
const DIST_ONLY = {
  name: 'lib',
  version: '1.0.0',
  type: 'module',
  exports: {
    '.': { import: './dist/index.mjs', types: './dist/index.d.mts' },
    './node': { import: './dist/node.mjs' },
  },
}

interface WorkspaceShape {
  /** `packages/lib/package.json`. */
  lib?: Record<string, unknown>
  /** Extra workspace dependencies of `apps/a`. */
  extraDependencies?: Record<string, string>
  /** Extra compiler options of `apps/a/tsconfig.json`. */
  compilerOptions?: Record<string, unknown>
  /** Extra imports of the about page (one statement per line). */
  extraImports?: string[]
  /** Import of the settings page. */
  settingsImport?: string
  /** More files of the base commit. */
  setup?: (repo: TestRepo) => void
}

/**
 * A pnpm workspace: app `apps/a` (the base app) depends on `lib` (`packages/lib`) with `workspace:*`. The about page
 * imports `lib`, the settings page imports `lib/node`. Nothing is installed or built: no `node_modules`, no `dist/`.
 */
function workspace(change: (repo: TestRepo) => void, shape: WorkspaceShape = {}): TestRepo {
  const repo = createRepo()
  cleanups.push(() => { repo.cleanup(); })
  cpSync(BASE_APP_DIR, join(repo.dir, 'apps/a'), { recursive: true })
  repo.write('.gitignore', 'node_modules\ndist\n')
  repo.write('pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n  - 'packages/*'\n")
  const app = JSON.parse(repo.read('apps/a/package.json')) as { dependencies: Record<string, string> }
  repo.write('apps/a/package.json', JSON.stringify({ ...app, dependencies: { ...app.dependencies, lib: 'workspace:*', ...shape.extraDependencies } }, null, 2))
  const tsconfig = JSON.parse(repo.read('apps/a/tsconfig.json')) as { compilerOptions: Record<string, unknown> }
  repo.write('apps/a/tsconfig.json', JSON.stringify({ ...tsconfig, compilerOptions: { ...tsconfig.compilerOptions, ...shape.compilerOptions } }, null, 2))
  repo.write('packages/lib/package.json', JSON.stringify(shape.lib ?? DIST_ONLY, null, 2))
  repo.write('packages/lib/src/index.ts', "export { thing } from './thing.js'\n")
  repo.write('packages/lib/src/thing.ts', "export const thing = 'thing'\n")
  repo.write('packages/lib/src/node.ts', "export const node = 'node'\n")
  repo.write(
    'apps/a/src/pages/AboutPage.tsx',
    [
      "import { Button } from '@/components'",
      "import { thing } from 'lib'",
      ...(shape.extraImports ?? []),
      '',
      'export function AboutPage() {',
      '  return (',
      '    <div>',
      '      <p>About us {thing}</p>',
      '      <Button label="Contact" />',
      '    </div>',
      '  )',
      '}',
      '',
    ].join('\n'),
  )
  repo.write(
    'apps/a/src/pages/SettingsPage.tsx',
    [
      "import { Button } from '@/components'",
      shape.settingsImport ?? "import { node } from 'lib/node'",
      '',
      'export function Component() {',
      '  return (',
      '    <div>',
      '      <p>Settings {node}</p>',
      '      <Button label="Save" />',
      '    </div>',
      '  )',
      '}',
      '',
    ].join('\n'),
  )
  shape.setup?.(repo)
  repo.commit('base')
  repo.git('checkout', '-q', '-b', 'feature')
  change(repo)
  repo.commit('feature')
  return repo
}

const changeThing = (r: TestRepo): void => { r.write('packages/lib/src/thing.ts', "export const thing = 'other thing'\n") }
const changeNode = (r: TestRepo): void => { r.write('packages/lib/src/node.ts', "export const node = 'other node'\n") }
const changeAboutPage = (r: TestRepo): void => { r.write('apps/a/src/pages/AboutPage.tsx', r.read('apps/a/src/pages/AboutPage.tsx').replace('About us', 'About')) }

async function analyzeApp(repo: TestRepo): Promise<Output> {
  const ctx = await loadContext({ config: 'farol.config.json', cwd: `${repo.dir}/apps/a`, verbose: false })
  const { output } = await runAnalyze(ctx, { base: 'main', head: 'feature' }, { now: () => FIXED_DATE, clock: () => 0, env: {} })
  OutputSchema.parse(output)
  return output
}

const affectedPaths = (o: Output): string[] => o.routes.affected.map((r) => r.path)
const unresolved = (o: Output): [string | undefined, string][] => o.reasons.filter((r) => r.code === 'unresolved-import').map((r) => [r.file, r.detail])
const PACKAGE_UNRESOLVED: [string, string] = ['packages/lib/src/thing.ts', 'cannot resolve "lib" (workspace package packages/lib), imported at apps/a/src/pages/AboutPage.tsx line 2']

describe('workspace packages that export only their build output', () => {
  it('a change in the package source reaches the pages that import the package', async () => {
    const o = await analyzeApp(workspace(changeThing))
    expect(o.classification).toBe('touches-existing')
    expect(affectedPaths(o)).toEqual(['/about'])
  }, 60_000)

  it('records the project directory, also when the analysis fails', async () => {
    const repo = workspace(changeThing)
    expect((await analyzeApp(repo)).project).toBe('apps/a')
    const ctx = await loadContext({ config: 'farol.config.json', cwd: `${repo.dir}/apps/a`, verbose: false })
    const { output, failed } = await runAnalyze(ctx, { base: 'no-such-branch', head: 'feature' }, { now: () => FIXED_DATE, clock: () => 0, env: {} })
    expect(failed).toBe(true)
    expect(output.project).toBe('apps/a')
  }, 60_000)

  it('reaches the pages through an export that has no types target', async () => {
    const o = await analyzeApp(workspace(changeNode))
    expect(o.classification).toBe('touches-existing')
    expect(affectedPaths(o)).toEqual(['/settings'])
  }, 60_000)

  it('gives the same result whatever is installed, built or edited on the disk', async () => {
    const clean = await analyzeApp(workspace(changeThing))
    const repo = workspace(changeThing)
    mkdirSync(join(repo.dir, 'apps/a/node_modules'), { recursive: true })
    symlinkSync('../../../packages/lib', join(repo.dir, 'apps/a/node_modules/lib'))
    repo.write('packages/lib/dist/index.d.mts', 'export declare const somethingElse: string\n')
    repo.write('packages/lib/dist/index.mjs', "export const somethingElse = 'x'\n")
    repo.write('packages/lib/package.json', JSON.stringify({ ...DIST_ONLY, exports: { '.': { types: './dist/missing.d.mts' } } }, null, 2))
    const dirty = await analyzeApp(repo)
    expect(dirty.classification).toBe('touches-existing')
    expect(affectedPaths(dirty)).toEqual(['/about'])
    expect(normalizeOutput(dirty)).toEqual(normalizeOutput(clean))
  }, 60_000)

  it('reaches the pages through the types field of a package without exports', async () => {
    const lib = { name: 'lib', version: '1.0.0', main: './dist/index.js', types: './dist/index.d.ts' }
    const o = await analyzeApp(workspace(changeThing, { lib, settingsImport: "import { thing as node } from 'lib'" }))
    expect(o.classification).toBe('touches-existing')
    expect(affectedPaths(o)).toEqual(['/about', '/settings'])
  }, 60_000)

  describe('a package whose build output has no source counterpart is unknown', () => {
    const lib = { ...DIST_ONLY, exports: { '.': { import: './build/index.mjs', types: './build/index.d.mts' } } }

    it('when only the package source changes', async () => {
      const o = await analyzeApp(workspace(changeThing, { lib }))
      expect(o.classification).toBe('unknown')
      expect(unresolved(o)).toEqual([PACKAGE_UNRESOLVED])
    }, 60_000)

    it('when the importing page changes', async () => {
      const o = await analyzeApp(workspace(changeAboutPage, { lib }))
      expect(o.classification).toBe('unknown')
      expect(unresolved(o)).toEqual([['apps/a/src/pages/AboutPage.tsx', 'line 2: cannot resolve "lib"']])
    }, 60_000)
  })

  it('a workspace dependency that matches no package of the repository is unknown', async () => {
    const o = await analyzeApp(workspace(changeAboutPage, { extraDependencies: { gone: 'workspace:*' }, extraImports: ["import 'gone'"] }))
    expect(o.classification).toBe('unknown')
    expect(unresolved(o)).toEqual([['apps/a/src/pages/AboutPage.tsx', 'line 3: cannot resolve "gone"']])
  }, 60_000)

  it('a package name two folders share is unknown when one of them changes', async () => {
    const setup = (r: TestRepo): void => { r.write('templates/lib/package.json', JSON.stringify({ name: 'lib', version: '0.0.0' })) }
    const o = await analyzeApp(workspace(changeThing, { setup }))
    expect(o.classification).toBe('unknown')
    expect(unresolved(o)).toEqual([PACKAGE_UNRESOLVED])
  }, 60_000)

  it('an invalid manifest of the app is unknown when the package changes', async () => {
    const setup = (r: TestRepo): void => { r.write('apps/a/package.json', `${r.read('apps/a/package.json')}}`) }
    const o = await analyzeApp(workspace(changeThing, { setup }))
    expect(o.classification).toBe('unknown')
    expect(unresolved(o)).toEqual([PACKAGE_UNRESOLVED])
  }, 60_000)

  it('an invalid manifest of the package is unknown when the package changes', async () => {
    const setup = (r: TestRepo): void => { r.write('packages/lib/package.json', '{ "name": "lib", ') }
    const o = await analyzeApp(workspace(changeThing, { setup }))
    expect(o.classification).toBe('unknown')
    expect(unresolved(o)).toEqual([PACKAGE_UNRESOLVED])
  }, 60_000)

  it('with preserveSymlinks a package source change is unknown, never isolated', async () => {
    const o = await analyzeApp(workspace(changeThing, { compilerOptions: { preserveSymlinks: true } }))
    expect(o.classification).toBe('unknown')
    expect(unresolved(o)).toEqual([PACKAGE_UNRESOLVED])
  }, 60_000)
})

/** A Biome GitLab Code Quality finding (`biome lint --reporter=gitlab`): an error at `line` of `path`, as written. */
const biomeError = (path: string, line: number): Record<string, unknown> => ({ check_name: 'lint/suspicious/noDebugger', description: 'This is an unexpected use of the debugger statement.', fingerprint: `${path}:${line}`, severity: 'critical', location: { path, lines: { begin: line } } })

/** Analyzes `apps/a` with `report` (JSON) as the lint report, written outside the repository's tracked files. */
async function analyzeWithLint(repo: TestRepo, report: unknown): Promise<Output> {
  const file = join(repo.dir, '.git', 'lint-report.json')
  writeFileSync(file, JSON.stringify(report))
  const ctx = await loadContext({ config: 'farol.config.json', cwd: `${repo.dir}/apps/a`, verbose: false })
  const { output } = await runAnalyze(ctx, { base: 'main', head: 'feature', eslint: file }, { now: () => FIXED_DATE, clock: () => 0, env: {} })
  OutputSchema.parse(output)
  return output
}

const roleOf = (o: Output, path: string): string | undefined => o.files.find((f) => f.path === path)?.role
const THING = 'packages/lib/src/thing.ts'
/** Head content of `thing.ts`: line 1 unchanged, line 2 added. */
const changeThingTwoLines = (r: TestRepo): void => { r.write(THING, "export const thing = 'thing'\nexport const more = 'more'\n") }

describe('lint on changed lines of workspace packages', () => {
  it('lists a changed package file the lint report does not name as not linted, also in the PR comment', async () => {
    const o = await analyzeWithLint(workspace(changeThing), [])
    expect(roleOf(o, THING)).toBe('source')
    expect(o.signals.lint.status).toBe('ok')
    expect(o.signals.lint.notLinted).toEqual([THING])
    expect(renderReport(o)).toContain(`- **Lint on changed lines:** 0 errors, 0 warnings (not linted: 1 file outside the project)\n  - \`${THING}\` (not linted)\n`)
  }, 60_000)

  it('counts a finding Biome wrote at the absolute path of the package file, and the file as linted', async () => {
    const repo = workspace(changeThingTwoLines)
    const abs = realpathSync(join(repo.dir, THING))
    const o = await analyzeWithLint(repo, [biomeError(abs, 2), biomeError(abs, 1)])
    expect(roleOf(o, THING)).toBe('source')
    expect(o.signals.lint.status).toBe('ok')
    expect(o.signals.lint.changedLines).toEqual({ errors: 1, warnings: 0 })
    expect(o.signals.lint.otherLines).toEqual({ errors: 1, warnings: 0 })
    expect(o.signals.lint.notLinted).toEqual([])
  }, 60_000)

  it('a Biome report written from the repository root is an error, not context', async () => {
    const o = await analyzeWithLint(workspace(changeThing), [biomeError(THING, 1)])
    expect(roleOf(o, THING)).toBe('source')
    expect(o.signals.lint.status).toBe('error')
    expect(o.signals.lint.message).toBe(`the Biome report path ${THING} is not relative to the project directory: run biome in apps/a`)
  }, 60_000)

  it('lists only imported code files: not manifests, lockfiles or packages the project does not import', async () => {
    const setup = (r: TestRepo): void => {
      r.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n")
      r.write('packages/other/package.json', JSON.stringify({ name: 'other', version: '1.0.0' }))
      r.write('packages/other/src/x.ts', 'export const x = 1\n')
    }
    const change = (r: TestRepo): void => {
      changeThing(r)
      r.write('packages/lib/package.json', JSON.stringify({ ...DIST_ONLY, version: '1.0.1' }, null, 2))
      r.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n# changed\n")
      r.write('packages/other/src/x.ts', 'export const x = 2\n')
    }
    const o = await analyzeWithLint(workspace(change, { setup }), [])
    expect(roleOf(o, THING)).toBe('source')
    expect(roleOf(o, 'packages/other/src/x.ts')).toBe('excluded')
    expect(o.signals.lint.notLinted).toEqual([THING])
  }, 60_000)

  it('lists every changed package file with added lines, sorted, and skips one with only removed lines', async () => {
    const setup = (r: TestRepo): void => { r.write('packages/lib/src/node.ts', "export const node = 'node'\nexport const spare = 'spare'\n") }
    const change = (r: TestRepo): void => {
      changeThing(r)
      r.write('packages/lib/src/index.ts', "// the package entry\nexport { thing } from './thing.js'\n")
      r.write('packages/lib/src/node.ts', "export const node = 'node'\n")
    }
    const o = await analyzeWithLint(workspace(change, { setup }), [])
    for (const path of ['packages/lib/src/index.ts', 'packages/lib/src/node.ts', THING]) expect([path, roleOf(o, path)]).toEqual([path, 'source'])
    expect(o.signals.lint.notLinted).toEqual(['packages/lib/src/index.ts', THING])
    expect(renderReport(o)).toContain('(not linted: 2 files outside the project)')
  }, 60_000)

  it('lists an imported package file that roles.global names', async () => {
    const setup = (r: TestRepo): void => {
      const config = JSON.parse(r.read('apps/a/farol.config.json')) as { roles: { global: string[] } }
      config.roles.global.push(`../../${THING}`)
      r.write('apps/a/farol.config.json', JSON.stringify(config, null, 2))
    }
    const o = await analyzeWithLint(workspace(changeThing, { setup }), [])
    expect(roleOf(o, THING)).toBe('global')
    expect(o.signals.lint.notLinted).toEqual([THING])
  }, 60_000)

  it('an ESLint result for a file ESLint ignored does not count the file as linted', async () => {
    const repo = workspace(changeThing)
    const ignored = { filePath: realpathSync(join(repo.dir, THING)), messages: [{ ruleId: null, fatal: false, severity: 1, message: 'File ignored because outside of base path.' }], errorCount: 0, warningCount: 1 }
    const o = await analyzeWithLint(repo, [ignored])
    expect(roleOf(o, THING)).toBe('source')
    expect(o.signals.lint.notLinted).toEqual([THING])
    expect(o.signals.lint.otherLines).toEqual({ errors: 0, warnings: 0 })
  }, 60_000)

  it('an ESLint report that lists the package file without messages counts it as linted', async () => {
    const repo = workspace(changeThing)
    const o = await analyzeWithLint(repo, [{ filePath: realpathSync(join(repo.dir, THING)), messages: [] }])
    expect(roleOf(o, THING)).toBe('source')
    expect(o.signals.lint.status).toBe('ok')
    expect(o.signals.lint.notLinted).toEqual([])
  }, 60_000)

  it('a change inside the project only lists nothing and keeps the comment line', async () => {
    const o = await analyzeWithLint(workspace(changeAboutPage), [])
    expect(o.signals.lint.notLinted).toEqual([])
    expect(renderReport(o)).toContain('- **Lint on changed lines:** 0 errors, 0 warnings\n')
  }, 60_000)
})
