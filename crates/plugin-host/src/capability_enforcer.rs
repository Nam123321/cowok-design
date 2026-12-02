//! 4-Gate `CapabilityEnforcer` (`Story 17.1`, `AC-04`, `AC-05`):
//! Enforces `NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease` across
//! plugins, skills, slash commands, MCP tools, ephemeral tools, and external CLI peers
//! (`rea-upstream`, `hyperframes-peer`).

// @story 17.1
// @implements AC-04, AC-05

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use thiserror::Error;

/// Canonical lowercase 40-character Git commit SHA validation (`^[0-9a-f]{40}$`).
/// Explicitly rejects semver tags (`v1.0.0`), branch names (`main`), and uppercase hex.
pub fn is_valid_lowercase_git_sha40(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.len() == 40
        && trimmed
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum LicenseTier {
    Free = 0,
    Pro = 1,
    Team = 2,
    Enterprise = 3,
}

impl LicenseTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Free => "FREE",
            Self::Pro => "PRO",
            Self::Team => "TEAM",
            Self::Enterprise => "ENTERPRISE",
        }
    }

    pub fn parse_strict(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_uppercase().as_str() {
            "FREE" => Some(Self::Free),
            "PRO" => Some(Self::Pro),
            "TEAM" => Some(Self::Team),
            "ENTERPRISE" => Some(Self::Enterprise),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum WorkspaceRole {
    Viewer = 0,
    Editor = 1,
    DesignLead = 2,
    Owner = 3,
}

impl WorkspaceRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Viewer => "VIEWER",
            Self::Editor => "EDITOR",
            Self::DesignLead => "DESIGN_LEAD",
            Self::Owner => "OWNER",
        }
    }

    pub fn parse_strict(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_uppercase().as_str() {
            "VIEWER" => Some(Self::Viewer),
            "EDITOR" => Some(Self::Editor),
            "DESIGN_LEAD" | "DESIGNLEAD" => Some(Self::DesignLead),
            "OWNER" => Some(Self::Owner),
            _ => None,
        }
    }

    pub fn can_manage_rbac_policy(self) -> bool {
        matches!(self, Self::DesignLead | Self::Owner)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CapabilityGate {
    Quarantine,
    LicenseTier,
    WorkspaceRbac,
    CapabilityLease,
}

impl CapabilityGate {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Quarantine => "QUARANTINE",
            Self::LicenseTier => "LICENSE_TIER",
            Self::WorkspaceRbac => "WORKSPACE_RBAC",
            Self::CapabilityLease => "CAPABILITY_LEASE",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityContext {
    pub tenant_id: String,
    pub workspace_id: String,
    pub license_tier: LicenseTier,
    pub workspace_role: WorkspaceRole,
    #[serde(default)]
    pub active_lease_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requested_command: Option<String>,
}

impl CapabilityContext {
    pub fn new(
        tenant_id: impl Into<String>,
        workspace_id: impl Into<String>,
        license_tier: LicenseTier,
        workspace_role: WorkspaceRole,
        active_lease_ids: Vec<String>,
    ) -> Self {
        Self {
            tenant_id: tenant_id.into(),
            workspace_id: workspace_id.into(),
            license_tier,
            workspace_role,
            active_lease_ids,
            requested_command: None,
        }
    }

    pub fn with_command(mut self, command: impl Into<String>) -> Self {
        self.requested_command = Some(command.into());
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectivePluginPolicy {
    pub plugin_id: String,
    pub source_kind: String,
    pub enabled: bool,
    pub quarantined: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quarantine_reason: Option<String>,
    pub min_license_tier: LicenseTier,
    pub min_workspace_role: WorkspaceRole,
    #[serde(default)]
    pub allowed_commands: Vec<String>,
    #[serde(default)]
    pub requires_lease: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinned_commit_sha: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityGrant {
    pub capability_id: String,
    pub tenant_id: String,
    pub workspace_id: String,
    pub license_tier: LicenseTier,
    pub workspace_role: WorkspaceRole,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_lease_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Error, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[error(
    "CAPABILITY_FORBIDDEN [{gate:?}] for '{capability_id}': required {required}, actual {actual}"
)]
pub struct CapabilityDenied {
    pub gate: CapabilityGate,
    pub capability_id: String,
    pub required: String,
    pub actual: String,
    pub code: String,
}

impl CapabilityDenied {
    pub fn new(
        gate: CapabilityGate,
        capability_id: impl Into<String>,
        required: impl Into<String>,
        actual: impl Into<String>,
    ) -> Self {
        Self {
            gate,
            capability_id: capability_id.into(),
            required: required.into(),
            actual: actual.into(),
            code: "CAPABILITY_FORBIDDEN".to_string(),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct CapabilityEnforcer {
    policies: BTreeMap<String, EffectivePluginPolicy>,
}

impl CapabilityEnforcer {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_policies(policies: impl IntoIterator<Item = EffectivePluginPolicy>) -> Self {
        let mut map = BTreeMap::new();
        for p in policies {
            map.insert(p.plugin_id.clone(), p);
        }
        Self { policies: map }
    }

    pub fn upsert_policy(&mut self, policy: EffectivePluginPolicy) {
        self.policies.insert(policy.plugin_id.clone(), policy);
    }

    /// Loads `V41` `effective_plugin_states` rows for `(tenant_id, workspace_id)` from SQLite.
    pub fn load_from_sqlite(
        conn: &Connection,
        tenant_id: &str,
        workspace_id: &str,
    ) -> Result<Self, rusqlite::Error> {
        let mut stmt = conn.prepare(
            "SELECT plugin_id, source_kind, enabled, quarantined, quarantine_reason,
                    min_license_tier, min_workspace_role, allowed_commands_json, pinned_commit_sha
             FROM effective_plugin_states
             WHERE tenant_id = ?1 AND workspace_id = ?2
             ORDER BY plugin_id ASC",
        )?;
        let mut policies = BTreeMap::new();
        let rows = stmt.query_map(params![tenant_id, workspace_id], |r| {
            let plugin_id: String = r.get(0)?;
            let source_kind: String = r.get(1)?;
            let enabled: i64 = r.get(2)?;
            let quarantined: i64 = r.get(3)?;
            let quarantine_reason: Option<String> = r.get(4)?;
            let min_tier_raw: String = r.get(5)?;
            let min_role_raw: String = r.get(6)?;
            let allowed_cmds_json: String = r.get(7)?;
            let pinned_commit_sha: Option<String> = r.get(8)?;
            let allowed_commands: Vec<String> =
                serde_json::from_str(&allowed_cmds_json).unwrap_or_default();
            // Fail-closed defaults if DB contains unexpected string
            let min_license_tier =
                LicenseTier::parse_strict(&min_tier_raw).unwrap_or(LicenseTier::Enterprise);
            let min_workspace_role =
                WorkspaceRole::parse_strict(&min_role_raw).unwrap_or(WorkspaceRole::Owner);
            let requires_lease = Self::capability_requires_lease(&plugin_id, &source_kind);
            Ok(EffectivePluginPolicy {
                plugin_id,
                source_kind,
                enabled: enabled != 0,
                quarantined: quarantined != 0,
                quarantine_reason,
                min_license_tier,
                min_workspace_role,
                allowed_commands,
                requires_lease,
                pinned_commit_sha,
            })
        })?;
        for row in rows {
            let policy = row?;
            policies.insert(policy.plugin_id.clone(), policy);
        }
        Ok(Self { policies })
    }

    /// Loads `V41` `effective_plugin_states` for `workspace_id`, falling back to `"default"`
    /// workspace rows for any plugin not explicitly overridden in `workspace_id` (so
    /// workspace-wide quarantines on `"default"` also block project-scoped executions).
    pub fn load_with_default_fallback(
        conn: &Connection,
        tenant_id: &str,
        workspace_id: &str,
    ) -> Result<Self, rusqlite::Error> {
        let mut base = Self::load_from_sqlite(conn, tenant_id, "default")?;
        let trimmed_ws = workspace_id.trim();
        if !trimmed_ws.is_empty() && trimmed_ws != "default" {
            let scoped = Self::load_from_sqlite(conn, tenant_id, trimmed_ws)?;
            for (plugin_id, policy) in scoped.policies {
                base.policies.insert(plugin_id, policy);
            }
        }
        Ok(base)
    }

    /// Issues a deterministic tenant- and workspace-scoped capability lease token.
    pub fn issue_scoped_lease(tenant_id: &str, workspace_id: &str, capability_id: &str) -> String {
        format!(
            "cap-lease:{}:{}:{}",
            tenant_id.trim(),
            workspace_id.trim(),
            capability_id.trim()
        )
    }

    /// Loads a single `effective_plugin_states` row if present.
    pub fn load_policy_row(
        conn: &Connection,
        tenant_id: &str,
        workspace_id: &str,
        plugin_id: &str,
    ) -> Result<Option<EffectivePluginPolicy>, rusqlite::Error> {
        conn.query_row(
            "SELECT plugin_id, source_kind, enabled, quarantined, quarantine_reason,
                    min_license_tier, min_workspace_role, allowed_commands_json, pinned_commit_sha
             FROM effective_plugin_states
             WHERE tenant_id = ?1 AND workspace_id = ?2 AND plugin_id = ?3",
            params![tenant_id, workspace_id, plugin_id],
            |r| {
                let pid: String = r.get(0)?;
                let source_kind: String = r.get(1)?;
                let enabled: i64 = r.get(2)?;
                let quarantined: i64 = r.get(3)?;
                let quarantine_reason: Option<String> = r.get(4)?;
                let min_tier_raw: String = r.get(5)?;
                let min_role_raw: String = r.get(6)?;
                let allowed_cmds_json: String = r.get(7)?;
                let pinned_commit_sha: Option<String> = r.get(8)?;
                let allowed_commands: Vec<String> =
                    serde_json::from_str(&allowed_cmds_json).unwrap_or_default();
                let min_license_tier =
                    LicenseTier::parse_strict(&min_tier_raw).unwrap_or(LicenseTier::Enterprise);
                let min_workspace_role =
                    WorkspaceRole::parse_strict(&min_role_raw).unwrap_or(WorkspaceRole::Owner);
                let requires_lease = Self::capability_requires_lease(&pid, &source_kind);
                Ok(EffectivePluginPolicy {
                    plugin_id: pid,
                    source_kind,
                    enabled: enabled != 0,
                    quarantined: quarantined != 0,
                    quarantine_reason,
                    min_license_tier,
                    min_workspace_role,
                    allowed_commands,
                    requires_lease,
                    pinned_commit_sha,
                })
            },
        )
        .optional()
    }

    pub fn capability_requires_lease(capability_id: &str, source_kind: &str) -> bool {
        matches!(
            capability_id.trim(),
            "ephemeral-tool-jail" | "ephemeral_tool_forge"
        ) || matches!(source_kind, "EXTERNAL_CLI_PEER" | "UPSTREAM_MCP")
    }

    /// Default fail-closed baseline policy when no explicit row exists in `effective_plugin_states`.
    /// High-privilege peers (`rea-upstream`, `hyperframes-peer`) strictly require `PRO` + `EDITOR`.
    pub fn default_policy_for(capability_id: &str) -> EffectivePluginPolicy {
        let trimmed = capability_id.trim();
        match trimmed {
            "rea-upstream" => EffectivePluginPolicy {
                plugin_id: trimmed.to_string(),
                source_kind: "UPSTREAM_MCP".to_string(),
                enabled: true,
                quarantined: false,
                quarantine_reason: None,
                min_license_tier: LicenseTier::Pro,
                min_workspace_role: WorkspaceRole::Editor,
                allowed_commands: Vec::new(),
                requires_lease: true,
                pinned_commit_sha: None,
            },
            "hyperframes-peer" => EffectivePluginPolicy {
                plugin_id: trimmed.to_string(),
                source_kind: "EXTERNAL_CLI_PEER".to_string(),
                enabled: true,
                quarantined: false,
                quarantine_reason: None,
                min_license_tier: LicenseTier::Pro,
                min_workspace_role: WorkspaceRole::Editor,
                allowed_commands: Vec::new(),
                requires_lease: true,
                pinned_commit_sha: None,
            },
            "ephemeral-tool-jail" | "ephemeral_tool_forge" => EffectivePluginPolicy {
                plugin_id: trimmed.to_string(),
                source_kind: "DEFAULT_BUILTIN".to_string(),
                enabled: true,
                quarantined: false,
                quarantine_reason: None,
                min_license_tier: LicenseTier::Free,
                min_workspace_role: WorkspaceRole::Editor,
                allowed_commands: Vec::new(),
                requires_lease: true,
                pinned_commit_sha: None,
            },
            "cowok_discover" | "cowok_project_context" | "cowok_qc_audit" => {
                EffectivePluginPolicy {
                    plugin_id: trimmed.to_string(),
                    source_kind: "DEFAULT_BUILTIN".to_string(),
                    enabled: true,
                    quarantined: false,
                    quarantine_reason: None,
                    min_license_tier: LicenseTier::Free,
                    min_workspace_role: WorkspaceRole::Viewer,
                    allowed_commands: Vec::new(),
                    requires_lease: false,
                    pinned_commit_sha: None,
                }
            }
            _ => EffectivePluginPolicy {
                plugin_id: trimmed.to_string(),
                source_kind: "DEFAULT_BUILTIN".to_string(),
                enabled: true,
                quarantined: false,
                quarantine_reason: None,
                min_license_tier: LicenseTier::Free,
                min_workspace_role: WorkspaceRole::Editor,
                allowed_commands: Vec::new(),
                requires_lease: false,
                pinned_commit_sha: None,
            },
        }
    }

    pub fn effective_policy(&self, capability_id: &str) -> EffectivePluginPolicy {
        self.policies
            .get(capability_id.trim())
            .cloned()
            .unwrap_or_else(|| Self::default_policy_for(capability_id))
    }

    /// Evaluates the 4-Gate authorization formula:
    /// `NotQuarantined ∩ LicenseTier ∩ WorkspaceRBAC ∩ CapabilityLease`.
    pub fn authorize(
        &self,
        ctx: &CapabilityContext,
        capability_id: &str,
    ) -> Result<CapabilityGrant, CapabilityDenied> {
        let policy = self.effective_policy(capability_id);
        Self::authorize_with_policy(ctx, &policy)
    }

    pub fn authorize_with_policy(
        ctx: &CapabilityContext,
        policy: &EffectivePluginPolicy,
    ) -> Result<CapabilityGrant, CapabilityDenied> {
        // Gate 1: NotQuarantined & Enabled (and valid lowercase 40-char SHA for RECOMMENDED_GITHUB)
        if policy.quarantined {
            return Err(CapabilityDenied::new(
                CapabilityGate::Quarantine,
                &policy.plugin_id,
                "quarantined=false",
                policy
                    .quarantine_reason
                    .clone()
                    .unwrap_or_else(|| "quarantined=true".to_string()),
            ));
        }
        if !policy.enabled {
            return Err(CapabilityDenied::new(
                CapabilityGate::Quarantine,
                &policy.plugin_id,
                "enabled=true",
                "enabled=false",
            ));
        }
        if policy.source_kind == "RECOMMENDED_GITHUB" {
            let valid_sha = policy
                .pinned_commit_sha
                .as_deref()
                .is_some_and(is_valid_lowercase_git_sha40);
            if !valid_sha {
                return Err(CapabilityDenied::new(
                    CapabilityGate::Quarantine,
                    &policy.plugin_id,
                    "pinned_commit_sha matches ^[0-9a-f]{40}$",
                    policy
                        .pinned_commit_sha
                        .clone()
                        .unwrap_or_else(|| "<missing>".to_string()),
                ));
            }
        }

        // Gate 2: LicenseTier
        if ctx.license_tier < policy.min_license_tier {
            return Err(CapabilityDenied::new(
                CapabilityGate::LicenseTier,
                &policy.plugin_id,
                policy.min_license_tier.as_str(),
                ctx.license_tier.as_str(),
            ));
        }

        // Gate 3: WorkspaceRBAC
        if ctx.workspace_role < policy.min_workspace_role {
            return Err(CapabilityDenied::new(
                CapabilityGate::WorkspaceRbac,
                &policy.plugin_id,
                policy.min_workspace_role.as_str(),
                ctx.workspace_role.as_str(),
            ));
        }

        // Gate 4: CapabilityLease & Command Allowlist
        if let Some(ref requested_cmd) = ctx.requested_command {
            if !policy.allowed_commands.is_empty()
                && !policy
                    .allowed_commands
                    .iter()
                    .any(|allowed| allowed == requested_cmd || allowed == "*")
            {
                return Err(CapabilityDenied::new(
                    CapabilityGate::CapabilityLease,
                    &policy.plugin_id,
                    format!("allowed_commands contains '{requested_cmd}'"),
                    requested_cmd.clone(),
                ));
            }
        }

        let exact_lease =
            Self::issue_scoped_lease(&ctx.tenant_id, &ctx.workspace_id, &policy.plugin_id);
        let tenant_wild_ws_lease = Self::issue_scoped_lease(&ctx.tenant_id, "*", &policy.plugin_id);
        let matched_lease_id = ctx
            .active_lease_ids
            .iter()
            .find(|lease| {
                let t = lease.trim();
                !t.is_empty() && (t == exact_lease || t == tenant_wild_ws_lease)
            })
            .cloned();

        if policy.requires_lease && matched_lease_id.is_none() {
            return Err(CapabilityDenied::new(
                CapabilityGate::CapabilityLease,
                &policy.plugin_id,
                format!("active lease for '{}'", policy.plugin_id),
                "none",
            ));
        }

        Ok(CapabilityGrant {
            capability_id: policy.plugin_id.clone(),
            tenant_id: ctx.tenant_id.clone(),
            workspace_id: ctx.workspace_id.clone(),
            license_tier: ctx.license_tier,
            workspace_role: ctx.workspace_role,
            matched_lease_id,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_all_four_gates_and_fails_closed_for_viewer_and_free() {
        let enforcer = CapabilityEnforcer::new();

        // Gate 2: FREE invoking rea-upstream -> denied LicenseTier
        let free_editor = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Free,
            WorkspaceRole::Editor,
            vec!["lease-1".into()],
        );
        let err = enforcer
            .authorize(&free_editor, "rea-upstream")
            .unwrap_err();
        assert_eq!(err.gate, CapabilityGate::LicenseTier);
        assert_eq!(err.code, "CAPABILITY_FORBIDDEN");
        assert_eq!(err.required, "PRO");
        assert_eq!(err.actual, "FREE");

        // Gate 3: PRO VIEWER invoking hyperframes-peer -> denied WorkspaceRbac
        let pro_viewer = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Pro,
            WorkspaceRole::Viewer,
            vec!["lease-1".into()],
        );
        let err = enforcer
            .authorize(&pro_viewer, "hyperframes-peer")
            .unwrap_err();
        assert_eq!(err.gate, CapabilityGate::WorkspaceRbac);
        assert_eq!(err.required, "EDITOR");
        assert_eq!(err.actual, "VIEWER");

        // Gate 1: Quarantined plugin -> denied Quarantine even for Enterprise Owner
        let mut custom = CapabilityEnforcer::new();
        custom.upsert_policy(EffectivePluginPolicy {
            plugin_id: "malicious-pack".into(),
            source_kind: "LOCAL_JIT_PACK".into(),
            enabled: true,
            quarantined: true,
            quarantine_reason: Some("CVE-2026-0001".into()),
            min_license_tier: LicenseTier::Free,
            min_workspace_role: WorkspaceRole::Viewer,
            allowed_commands: vec![],
            requires_lease: false,
            pinned_commit_sha: None,
        });
        let ent_owner = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Enterprise,
            WorkspaceRole::Owner,
            vec!["*".into()],
        );
        let err = custom.authorize(&ent_owner, "malicious-pack").unwrap_err();
        assert_eq!(err.gate, CapabilityGate::Quarantine);

        // Gate 4: CapabilityLease missing for ephemeral-tool-jail -> denied CapabilityLease
        let pro_editor_no_lease =
            CapabilityContext::new("t1", "ws1", LicenseTier::Pro, WorkspaceRole::Editor, vec![]);
        let err = enforcer
            .authorize(&pro_editor_no_lease, "ephemeral-tool-jail")
            .unwrap_err();
        assert_eq!(err.gate, CapabilityGate::CapabilityLease);

        // Gate 4: Forged wildcard "*" and "lease-forged" MUST be rejected with CapabilityLease
        let pro_editor_forged = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Pro,
            WorkspaceRole::Editor,
            vec!["*".into(), "lease-forged".into()],
        );
        for cap_id in ["ephemeral-tool-jail", "rea-upstream", "hyperframes-peer"] {
            let err = enforcer.authorize(&pro_editor_forged, cap_id).unwrap_err();
            assert_eq!(
                err.gate,
                CapabilityGate::CapabilityLease,
                "forged leases must be rejected for {cap_id}"
            );
        }

        // Gate 4: Cross-tenant or cross-workspace scoped leases MUST be rejected
        let cross_scope_lease = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Pro,
            WorkspaceRole::Editor,
            vec![
                CapabilityEnforcer::issue_scoped_lease("t2", "ws1", "rea-upstream"),
                CapabilityEnforcer::issue_scoped_lease("t1", "ws2", "rea-upstream"),
            ],
        );
        let err = enforcer
            .authorize(&cross_scope_lease, "rea-upstream")
            .unwrap_err();
        assert_eq!(err.gate, CapabilityGate::CapabilityLease);

        // Passing all 4 gates with exact scoped lease succeeds
        let scoped_lease = CapabilityEnforcer::issue_scoped_lease("t1", "ws1", "rea-upstream");
        let pro_editor_leased = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Pro,
            WorkspaceRole::Editor,
            vec![scoped_lease.clone()],
        );
        let grant = enforcer
            .authorize(&pro_editor_leased, "rea-upstream")
            .expect("pro editor with exact scoped lease granted");
        assert_eq!(grant.capability_id, "rea-upstream");
        assert_eq!(
            grant.matched_lease_id.as_deref(),
            Some(scoped_lease.as_str())
        );

        // Passing all 4 gates with tenant-scoped wildcard workspace lease succeeds
        let tenant_ws_wild = CapabilityEnforcer::issue_scoped_lease("t1", "*", "hyperframes-peer");
        let pro_editor_wild_ws = CapabilityContext::new(
            "t1",
            "ws1",
            LicenseTier::Pro,
            WorkspaceRole::Editor,
            vec![tenant_ws_wild.clone()],
        );
        let grant_hf = enforcer
            .authorize(&pro_editor_wild_ws, "hyperframes-peer")
            .expect("pro editor with tenant wildcard-workspace lease granted");
        assert_eq!(grant_hf.capability_id, "hyperframes-peer");
        assert_eq!(
            grant_hf.matched_lease_id.as_deref(),
            Some(tenant_ws_wild.as_str())
        );
    }

    #[test]
    fn validates_strict_lowercase_40_char_git_sha() {
        assert!(is_valid_lowercase_git_sha40(
            "a31edee26ceec7c935169185c9785c0b10412468"
        ));
        assert!(!is_valid_lowercase_git_sha40("v1.0.0"));
        assert!(!is_valid_lowercase_git_sha40(
            "A31EDEE26CEEC7C935169185C9785C0B10412468"
        ));
        assert!(!is_valid_lowercase_git_sha40("main"));
    }
}
