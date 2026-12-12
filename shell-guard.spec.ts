import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every page of this module titles itself through docTitle ("<Page> · <Section> · eigenEnterprise"),
 * as every shell page does (plan/phase-module-releases.md §9). Moved here from the core's
 * src/routes/shell-guard.spec.ts, which read modules/<id>/routes/ while the module lived in the core.
 */

const routesDir = path.join(import.meta.dirname, 'routes')

function pageRoutes(dir: string, rel = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) out.push(...pageRoutes(abs, rel ? `${rel}/${name}` : name))
    else if (name === '+page.svelte') out.push(rel)
  }
  return out
}

describe('shell guard: module pages', () => {
  const routes = existsSync(routesDir) ? pageRoutes(routesDir) : []

  it('finds the pages (the walk itself works)', () => {
    expect(routes).toContain('calls')
  })

  it("every page titles itself through docTitle", () => {
    const untitled = routes.filter((r) => !/<title>\{docTitle\(/.test(readFileSync(path.join(routesDir, r, '+page.svelte'), 'utf8')))
    expect(untitled).toEqual([])
  })
})
