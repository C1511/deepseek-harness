import { BrandWordmark, FishLogo } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the supplied 盅友 application artwork in a sidebar slot.
 * @param props - Host-supplied mark presentation.
 * @returns the 盅友 application artwork.
 */
export function 盅友BrandMark({ size, className }: SidebarBrandMarkOwnerProps & { className?: string | undefined }) {
  return <img src="/盅友-mark.png" width={size} height={size} className={className} alt="" aria-hidden="true" />
}

/**
 * Render the 盅友 name beside its supplied application artwork.
 * @returns the 盅友 name.
 */
export function 盅友BrandName() {
  return <span aria-hidden="true">{process.env.DSH_CLIENT_TITLE}</span>
}

/**
 * Render the 智能体平台 mark without an external asset, so it also works under
 * the `/u/<user>/` path prefix where an absolute public URL would 404.
 * @param props - Host-supplied mark presentation.
 * @returns the platform mark: a police badge (shield, red field, gold star).
 */
export function GovBrandMark({ size, className }: SidebarBrandMarkOwnerProps & { className?: string | undefined }) {
  return (
    <img
      src={new URL('gov-mark-64.png', document.baseURI).href}
      width={size}
      height={size}
      className={className}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}

/**
 * Render the 智能体平台 name beside its mark.
 * @returns the platform name.
 */
export function GovBrandName() {
  const govBrandName = process.env.DSH_CLIENT_TITLE ?? '警务智能体平台'
  return <span aria-hidden="true">{govBrandName}</span>
}

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the official whale mark.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <FishLogo size={size} />
}

/**
 * Render the official name artwork without its independently slotted mark.
 * @returns the official name wordmark.
 */
export function OfficialBrandName() {
  return <BrandWordmark includeMark={false} />
}
