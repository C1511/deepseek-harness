/** Panel identities shared by the sidebar entries, the cards, and the `main` registrations. */
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** The Workbench overview page. */
export const WORKBENCH_PANEL = 'workbench' as MainPanelId
/** The MCP server page. */
export const MCP_PANEL = 'mcp-center' as MainPanelId
/** The Session skill catalog page. */
export const SKILLS_PANEL = 'skills-center' as MainPanelId
/** The agent preset roster page. */
export const AGENTS_PANEL = 'agents-center' as MainPanelId
/** The police knowledge-base entry page. */
export const KNOWLEDGE_PANEL = 'police-knowledge' as MainPanelId
/** The simulated legal-report agent workbench. */
export const LEGAL_REPORT_PANEL = 'legal-report-agent' as MainPanelId
