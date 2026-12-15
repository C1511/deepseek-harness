/** Sidebar glyphs of the platform-hub panels; the sidebar owns the row and label. */
import {
  IconAgentPresetOutlineRegular, IconApiOutlineRegular, IconDatabaseOutlineRegular, IconDeliverDocRegular, IconGaugeOutlineRegular,
  IconSkillOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the Workbench glyph.
 * @param props - the sidebar's icon share.
 * @returns the dashboard icon.
 */
export function WorkbenchIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconGaugeOutlineRegular size={size} />
}

/**
 * Render the MCP center glyph.
 * @param props - the sidebar's icon share.
 * @returns the API icon.
 */
export function McpCenterIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconApiOutlineRegular size={size} />
}

/**
 * Render the Skills center glyph.
 * @param props - the sidebar's icon share.
 * @returns the skill icon.
 */
export function SkillsCenterIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconSkillOutlineRegular size={size} />
}

/**
 * Render the Agent center glyph.
 * @param props - the sidebar's icon share.
 * @returns the agent-preset icon.
 */
export function AgentCenterIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconAgentPresetOutlineRegular size={size} />
}

/**
 * Render the knowledge-base glyph.
 * @param props - the sidebar's icon share.
 * @returns the database icon.
 */
export function KnowledgeBaseIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconDatabaseOutlineRegular size={size} />
}

/**
 * Render the legal-report agent glyph.
 * @param props - the sidebar's icon share.
 * @returns the document icon.
 */
export function LegalReportIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconDeliverDocRegular size={size} />
}
