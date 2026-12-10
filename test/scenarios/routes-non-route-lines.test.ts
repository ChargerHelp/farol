import { afterAll, describe, expect, it } from 'vitest'
import type { Output } from '../../src/output/schema.js'
import { analyzeVariant, edit, type Change } from '../helpers/variant.js'

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

const ROUTES = 'src/routes.tsx'
const codes = (o: Output): string[] => o.reasons.map((r) => r.code)
const notAdditive = (o: Output): string[] => o.reasons.filter((r) => r.code === 'routes-not-additive' && r.file === ROUTES).map((r) => r.detail)
const app = (change: Change, setup: Change): Promise<Output> => analyzeVariant('17-test-only', cleanups, change, setup)

/** The base router also takes an options object: code in the routes file that is not a route. */
const withRouterOptions: Change = (repo) => {
  edit(repo, ROUTES, '    ]\n  }\n])\n', "    ]\n  }\n], {\n  basename: '/app',\n})\n")
}

/** A `<Routes>` tree inside a provider element: the provider's props apply to every page. */
const JSX_ROUTES = `import { Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import HomePage from './pages/HomePage'
import { AboutPage } from '@/pages/AboutPage'

function Guard({ children }: { children: ReactNode; mode?: string; strict?: boolean }) {
  return <>{children}</>
}

export function AppRoutes() {
  return (
    <Guard
      mode="lax"
    >
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/about" element={<AboutPage />} />
      </Routes>
    </Guard>
  )
}
`
const withJsxRoutes: Change = (repo) => {
  repo.write(ROUTES, JSX_ROUTES)
  repo.write('src/App.tsx', "import { BrowserRouter } from 'react-router-dom'\nimport { AppRoutes } from './routes'\n\nexport function App() {\n  return <BrowserRouter><AppRoutes /></BrowserRouter>\n}\n")
}

describe('an added line in the routes file that is not a route', () => {
  it('is not additive when it adds a router option', async () => {
    const o = await app((repo) => { edit(repo, ROUTES, "  basename: '/app',\n", "  basename: '/app',\n  future: { v7_relativeSplatPath: true },\n") }, withRouterOptions)
    expect(o.classification).toBe('touches-existing')
    expect(codes(o)).not.toContain('routes-additive')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 20)')])
  })

  it('is not additive when it adds a prop to a provider around <Routes>', async () => {
    const o = await app((repo) => { edit(repo, ROUTES, '      mode="lax"\n', '      mode="lax"\n      strict\n') }, withJsxRoutes)
    expect(o.classification).toBe('touches-existing')
    expect(codes(o)).not.toContain('routes-additive')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 14)')])
  })

  it('is not additive when it adds a side-effect import', async () => {
    const o = await app((repo) => { edit(repo, ROUTES, "import HomePage from './pages/HomePage'\n", "import HomePage from './pages/HomePage'\nimport './styles/global.css'\n") }, withRouterOptions)
    expect(o.classification).toBe('touches-existing')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 4)')])
  })

  it('is not additive when a new route shares its line with other code', async () => {
    const o = await app((repo) => { repo.write(ROUTES, `${repo.read(ROUTES)}export const more = [{ path: '/more', element: <AboutPage /> }]; void setup()\n`) }, withRouterOptions)
    expect(o.classification).toBe('touches-existing')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 21)')])
  })

  it('stays additive when the added lines are a new route and the import of its new page', async () => {
    const o = await app((repo) => {
      repo.write('src/pages/FaqPage.tsx', 'export function FaqPage() {\n  return <h1>FAQ</h1>\n}\n')
      edit(repo, ROUTES, "import { AboutPage } from '@/pages/AboutPage'\n", "import { AboutPage } from '@/pages/AboutPage'\nimport { FaqPage } from './pages/FaqPage'\n")
      edit(repo, ROUTES, '        <Route path="/about" element={<AboutPage />} />\n', '        <Route path="/about" element={<AboutPage />} />\n        <Route path="/faq" element={<FaqPage />} />\n')
    }, withJsxRoutes)
    expect(codes(o)).toContain('routes-additive')
    expect(codes(o)).not.toContain('routes-not-additive')
  })

  it('is not additive when it imports a new style sheet: the bundler adds its rules to every page', async () => {
    const o = await app((repo) => {
      repo.write('src/styles/theme.css', 'body { color: red; }\n')
      edit(repo, ROUTES, "import { AboutPage } from '@/pages/AboutPage'\n", "import { AboutPage } from '@/pages/AboutPage'\nimport theme from './styles/theme.css'\n")
    }, withJsxRoutes)
    expect(o.classification).toBe('touches-existing')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 5)')])
  })

  it('is not additive when it imports an unchanged module the file did not import: its code now runs on every page', async () => {
    const o = await app((repo) => {
      edit(repo, ROUTES, "import { AboutPage } from '@/pages/AboutPage'\n", "import { AboutPage } from '@/pages/AboutPage'\nimport { ProductsPage } from './pages/ProductsPage'\n")
      edit(repo, ROUTES, '        <Route path="/about" element={<AboutPage />} />\n', '        <Route path="/about" element={<AboutPage />} />\n        <Route path="/products" element={<ProductsPage />} />\n')
    }, withJsxRoutes)
    expect(o.classification).toBe('touches-existing')
    expect(notAdditive(o)).toEqual([expect.stringContaining('(line 5)')])
  })
})
