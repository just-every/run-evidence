import type { AgentArtifactMap } from '../../modules/agent-door/index.ts'

// Evidence erases standalone and classified exhibits. MCP projects control
// and proposal status; exhibit bytes and fields stay in native custody.
export const agentArtifacts: AgentArtifactMap = { artifacts: [
 { table: 'agent_door_state', columns: ['id','envelope','local_document','local_revision','local_paused','decision_lock','decision_until'],
  unrelated: 'Installation policy and admission leases.' },
 { table: 'agent_door_agents', columns: ['id','name','specialist','sponsor','sponsor_name','revoked','window','requests','tombstone'],
  unrelated: 'Agent identities and their native owner sponsors.' },
 { table: 'agent_door_audit', columns: ['sequence','id','at','agent','classes','row','evidence'],
  unrelated: 'Decisions over controls and proposal IDs, with no exhibit payloads.' },
 { table: 'agent_door_calls', columns: ['agent','key','digest','decision_id','created_at','state','outcome','expires_at'],
  unrelated: 'Replay of proposal status, with no exhibit payloads.' },
 { table: 'agent_door_approvals', columns: ['id','state','saved','approvals','result','version'],
  unrelated: 'Approval of proposal preparation, with no exhibit payloads.' },
 { table: 'agent_door_reviews', columns: ['id','state','saved','marked_by','marked_at'],
  unrelated: 'Review of proposal preparation, with no exhibit payloads.' },
 { table: 'agent_door_events', columns: ['sequence','id','uri','event'],
  unrelated: 'Door lifecycle facts, with no exhibit payloads.' },
 { table: 'agent_door_usage', columns: ['decision_id','at','seed','specialist','agent','classes'],
  unrelated: 'Policy class counters.' },
 { table: 'agent_door_relay', columns: ['sequence','decision_id','business'],
  unrelated: 'Decision IDs and the Business ID for the owner-only feed.' },
 { table: 'agent_door_retired_refs', columns: ['digest','marker'],
  unrelated: 'Value-free policy retirement digests and markers.' },
 { table: 'agent_door_replay_aliases', columns: ['agent','alias','call_id','tombstone'],
  unrelated: 'Installation-private, value-free replay aliases.' },
 ] }

// Pairing, policy and replay belong to this installation. Native proposals,
// decisions and original evidence use the existing portable record format.
export const agentInstallationTables = {
 ...Object.fromEntries(agentArtifacts.artifacts.map(({ table, columns }) => [table, columns])),
 bs_settings: ['singleton','rev','document','applied_at','stopped','token','owner_id'],
 bs_overrides: ['field','value','actor','changed_at'],
 bs_logo: ['singleton','sha256','type','bytes'],
 bs_team: ['email','operator_id','invite','state','business_id','business_role'],
 bs_audit: ['id','actor','action','field','changed_at'],
 bs_assert: ['value'],
 bs_retired: ['digest','invite','erasure_id'],
} as const
