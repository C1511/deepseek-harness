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
 * @returns the platform mark.
 */
export function GovBrandMark({ size, className }: SidebarBrandMarkOwnerProps & { className?: string | undefined }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      <rect x="1" y="1" width="30" height="30" rx="6" fill="currentColor" opacity="0.12" />
      <path d="M8 9h7v7H8zM17 9h7v7h-7zM8 18h7v7H8z" fill="currentColor" opacity="0.9" />
      <circle cx="23.5" cy="22.5" r="4.5" fill="currentColor" opacity="0.65" />
      <path d="M15 12.5h2M12.5 17v2M12.5 21h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.55" />
    </svg>
  )
}

/**
 * Render the 智能体平台 name beside its mark.
 * @returns the platform name.
 */
export function GovBrandName() {
  return <span aria-hidden="true">{process.env.DSH_CLIENT_TITLE ?? '警务智能体平台'}</span>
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
