/** The plugin market rows follow the environment override, enabled by default. */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished, vi } from 'vitest'

const fixturePlugin = { apply(): void {} }

it.each([
  { disabledByEnv: false },
  { disabledByEnv: true },
])('gates plugin market rows by environment override ($disabledByEnv)', async ({ disabledByEnv }) => {
  const rows = loadOverlayPatches('plugin-market', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? []).filter(row => row.id === 'plugin-market' || row.id === 'ui-plugin-market')
  expect(rows.map(row => [row.id, row.name])).toEqual([
    ['plugin-market', '@deepseek-ai/dsh-plugin-market'],
    ['ui-plugin-market', '@deepseek-ai/dsh-client-ui-plugin-market'],
  ])
  expect(rows).toHaveLength(2)

  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  if (disabledByEnv) vi.stubEnv('DSH_PLUGIN_MARKET_DISABLED', 'true')
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  ctx.loader.builtins.market = fixturePlugin
  ctx.loader.builtins.uiMarket = fixturePlugin
  await ctx.loader.root.update(rows.map(row => ({
    ...row,
    name: row.id === 'plugin-market' ? 'cordis:market' : 'cordis:uiMarket',
  })))
  await ctx.loader.await()
  expect(ctx.loader.resolve('plugin-market').disabled).toBe(disabledByEnv)
  expect(ctx.loader.resolve('ui-plugin-market').disabled).toBe(disabledByEnv)
  expect(ctx.loader.resolve('plugin-market').fiber !== undefined).toBe(!disabledByEnv)
  expect(ctx.loader.resolve('ui-plugin-market').fiber !== undefined).toBe(!disabledByEnv)
})
