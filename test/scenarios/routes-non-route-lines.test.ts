import { afterAll, describe, expect, it } from 'vitest'
import type { Output } from '../../src/output/schema.js'
import { analyzeVariant, edit, type Change } from '../helpers/variant.js'

const cleanups: (() => void)[] = []
afterAll(() => {
  for (const c of cleanups) c()
})

const ROUTES = 'src/routes.tsx'
const codes = (o: Output): string[] => o.reasons.map((r) => r.code)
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
    expect(o.classification).not.toBe('isolated')
    expect(codes(o)).not.toContain('routes-additive')
    expect(o.reasons).toContainEqual(expect.objectContaining({ code: 'routes-not-additive', file: ROUTES }))
  })

  it('is not additive when it adds a prop to a provider around <Routes>', async () => {
    const o = await app((repo) => { edit(repo, ROUTES, '      mode="lax"\n', '      mode="lax"\n      strict\n') }, withJsxRoutes)
    expect(o.classification).not.toBe('isolated')
    expect(codes(o)).not.toContain('routes-additive')
    expect(o.reasons).toContainEqual(expect.objectContaining({ code: 'routes-not-additive', file: ROUTES }))
  })

  it('stays additive when the added lines are a new route and its import', async () => {
    const o = await app((repo) => {
      edit(repo, ROUTES, "import { AboutPage } from '@/pages/AboutPage'\n", "import { AboutPage } from '@/pages/AboutPage'\nimport { ProductsPage } from './pages/ProductsPage'\n")
      edit(repo, ROUTES, '        <Route path="/about" element={<AboutPage />} />\n', '        <Route path="/about" element={<AboutPage />} />\n        <Route path="/products" element={<ProductsPage />} />\n')
    }, withJsxRoutes)
    expect(codes(o)).toContain('routes-additive')
    expect(codes(o)).not.toContain('routes-not-additive')
  })
})
