/** Official and 盅友 browser brand occupants for the generic browser-brand slots. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PixelWhale } from './home-whale/PixelWhale.tsx'
import {
  GovBrandMark, GovBrandName, OfficialBrandMark, OfficialBrandName, 盅友BrandMark, 盅友BrandName,
} from './Brand.tsx'

/** Required service: the UI slot registry. */
export const inject = ['slots']

/**
 * Fill the sidebar brand slots and the hero mark for the selected build profile.
 * The government profile skips the click-triggered whale and the fish fallbacks.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  const profile = process.env.DSH_CLIENT_BUILD_PROFILE
  if (profile !== 'gov') {
    ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({ name: 'conversation.hero.frame', id: 'pixel-whale' }, PixelWhale))
  }
  if (profile !== 'official' && profile !== '盅友' && profile !== 'gov') return
  const mark = profile === 'gov' ? GovBrandMark : profile === '盅友' ? 盅友BrandMark : OfficialBrandMark
  const name = profile === 'gov' ? GovBrandName : profile === '盅友' ? 盅友BrandName : OfficialBrandName
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.inject('sidebar.brand.name', function* () {
      yield ctx.slots.register({ name: 'sidebar.brand.mark' }, mark)
      yield ctx.slots.register({ name: 'sidebar.brand.name' }, name)
    }))
  if (profile === '盅友' || profile === 'gov') {
    ctx.slots.inject('conversation.hero.brand.mark', function* () {
      yield ctx.slots.register({ name: 'conversation.hero.brand.mark' }, mark)
    })
  }
}
