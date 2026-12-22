use axum::{
    extract::{Extension, State},
    http::StatusCode,
    response::Response,
    Json,
};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use spec_registry::{map_sqlite_error, retry_on_busy};
use uuid::Uuid;

use crate::daemon_auth::FlowPrincipal;
use crate::routes::legacy_workbench_v6::{epoch_ms_to_iso, json_err, map_harness_resp, run_db};
use crate::routes::DaemonAppState;

const MAX_EMAIL_LEN: usize = 160;
const MAX_DISPLAY_NAME_LEN: usize = 120;
const MAX_SALUTATION_LEN: usize = 40;
const MAX_ROLE_LEN: usize = 64;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAccountDto {
    pub id: String,
    pub tenant_id: String,
    pub email: String,
    pub display_name: String,
    pub salutation: String,
    pub workspace_role: String,
    pub auth_provider: String,
    pub signed_in: bool,
    pub last_signed_in_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSessionStateResponse {
    pub signed_in: bool,
    pub has_registered_account: bool,
    pub account: Option<LocalAccountDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSignInRequest {
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub salutation: Option<String>,
    #[serde(default)]
    pub workspace_role: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountUpdateProfileRequest {
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub salutation: Option<String>,
    #[serde(default)]
    pub workspace_role: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountAutoDetectRequest {
    #[serde(default)]
    pub force: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalOsIdentity {
    pub display_name: String,
    pub email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteAccountResponse {
    pub deleted: bool,
    pub signed_in: bool,
    pub has_registered_account: bool,
    pub account: Option<LocalAccountDto>,
}

fn validate_email(raw: &str) -> Result<String, Response> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed.len() > MAX_EMAIL_LEN || trimmed.chars().any(char::is_control)
    {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Invalid email format",
        ));
    }
    if trimmed.chars().any(char::is_whitespace) {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Email cannot contain whitespace",
        ));
    }
    let Some((local, domain)) = trimmed.split_once('@') else {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Valid email address is required",
        ));
    };
    if local.is_empty()
        || domain.is_empty()
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
    {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Valid email domain is required",
        ));
    }
    Ok(trimmed)
}

fn sanitize_display_name(raw: &str, email: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_DISPLAY_NAME_LEN)
        .collect();
    if !clean.is_empty() {
        return clean;
    }
    let fallback: String = email
        .split('@')
        .next()
        .unwrap_or("User")
        .chars()
        .take(MAX_DISPLAY_NAME_LEN)
        .collect();
    if fallback.is_empty() {
        "User".to_string()
    } else {
        fallback
    }
}

fn sanitize_salutation(raw: Option<&str>) -> String {
    raw.unwrap_or("")
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SALUTATION_LEN)
        .collect()
}

fn sanitize_workspace_role(raw: Option<&str>) -> String {
    let clean: String = raw
        .unwrap_or("owner")
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_ROLE_LEN)
        .collect();
    if clean.is_empty() {
        "owner".to_string()
    } else {
        clean
    }
}

fn map_account_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<LocalAccountDto> {
    let signed_in_int: i64 = r.get(6)?;
    let last_signed_in_ms: Option<i64> = r.get(8)?;
    Ok(LocalAccountDto {
        id: r.get(0)?,
        tenant_id: r.get(1)?,
        email: r.get(2)?,
        display_name: r.get(3)?,
        salutation: r.get(4)?,
        workspace_role: r.get(5)?,
        signed_in: signed_in_int != 0,
        auth_provider: r.get(7)?,
        last_signed_in_at: last_signed_in_ms.map(epoch_ms_to_iso),
        created_at: epoch_ms_to_iso(r.get(9)?),
        updated_at: epoch_ms_to_iso(r.get(10)?),
    })
}

fn query_account_state(
    conn: &rusqlite::Connection,
    tenant_id: &str,
) -> Result<AccountSessionStateResponse, rusqlite::Error> {
    let total_rows: i64 = conn.query_row(
        "SELECT COUNT(*) FROM local_account_profiles WHERE tenant_id = ?1",
        params![tenant_id],
        |r| r.get(0),
    )?;
    let active = conn
        .query_row(
            "SELECT id, tenant_id, email, display_name, salutation, workspace_role, signed_in, auth_provider, last_signed_in_at, created_at, updated_at
             FROM local_account_profiles
             WHERE tenant_id = ?1 AND signed_in = 1
             ORDER BY updated_at DESC LIMIT 1",
            params![tenant_id],
            map_account_row,
        )
        .optional()?;
    Ok(AccountSessionStateResponse {
        signed_in: active.is_some(),
        has_registered_account: total_rows > 0,
        account: active,
    })
}

pub async fn handle_get_account_me(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
) -> Result<Json<AccountSessionStateResponse>, Response> {
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();
    let res = run_db(move || {
        let conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        query_account_state(&conn, &tid)
            .map_err(|e| map_harness_resp(map_sqlite_error(e, "get_account_me"), "account"))
    })
    .await?;
    Ok(Json(res))
}

pub async fn handle_account_sign_in(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Json(req): Json<AccountSignInRequest>,
) -> Result<Json<AccountSessionStateResponse>, Response> {
    let raw_email = req.email.as_deref().map(str::trim).unwrap_or("");
    let email = if raw_email.is_empty() {
        String::new()
    } else {
        validate_email(raw_email)?
    };
    let clean_name: String = req
        .display_name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_DISPLAY_NAME_LEN)
        .collect();
    if clean_name.is_empty() && email.is_empty() {
        return Err(json_err(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Display name or email is required",
        ));
    }
    let display_name = sanitize_display_name(&clean_name, &email);
    let salutation = sanitize_salutation(req.salutation.as_deref());
    let workspace_role = sanitize_workspace_role(req.workspace_role.as_deref());
    let auth_provider = if email.is_empty() {
        "local_profile"
    } else {
        "local_email"
    };
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();

    let state_out = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        let new_id = format!("acct-{}", Uuid::new_v4());
        retry_on_busy("account_sign_in", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let existing_id: Option<String> = tx
                .query_row(
                    "SELECT id FROM local_account_profiles WHERE tenant_id = ?1 ORDER BY updated_at DESC LIMIT 1",
                    params![tid],
                    |r| r.get(0),
                )
                .optional()?;
            tx.execute(
                "UPDATE local_account_profiles SET signed_in = 0, updated_at = ?2 WHERE tenant_id = ?1",
                params![tid, now_ms],
            )?;
            if let Some(acct_id) = existing_id {
                tx.execute(
                    "UPDATE local_account_profiles
                     SET email = ?1, display_name = ?2, salutation = ?3, workspace_role = ?4, signed_in = 1, auth_provider = ?5, last_signed_in_at = ?6, updated_at = ?6
                     WHERE id = ?7 AND tenant_id = ?8",
                    params![email, display_name, salutation, workspace_role, auth_provider, now_ms, acct_id, tid],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO local_account_profiles (
                        id, tenant_id, email, display_name, salutation, workspace_role, signed_in, auth_provider, last_signed_in_at, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?8, ?8)",
                    params![new_id, tid, email, display_name, salutation, workspace_role, auth_provider, now_ms],
                )?;
            }
            let out = query_account_state(&tx, &tid)?;
            tx.commit()?;
            Ok::<AccountSessionStateResponse, rusqlite::Error>(out)
        })
        .map_err(|e| map_harness_resp(e, "account_sign_in"))
    })
    .await?;

    Ok(Json(state_out))
}

pub async fn handle_update_account_me(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    Json(req): Json<AccountUpdateProfileRequest>,
) -> Result<Json<AccountSessionStateResponse>, Response> {
    let next_email: Option<String> = match req.email.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                Some(String::new())
            } else {
                Some(validate_email(trimmed)?)
            }
        }
        None => None,
    };
    let next_role = req
        .workspace_role
        .as_deref()
        .map(|r| sanitize_workspace_role(Some(r)));
    let next_salutation = req
        .salutation
        .as_deref()
        .map(|s| sanitize_salutation(Some(s)));
    let next_name_raw = req.display_name;
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();

    let updated = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        retry_on_busy("update_account_me", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let cur = tx
                .query_row(
                    "SELECT id, email, display_name, salutation, workspace_role
                     FROM local_account_profiles
                     WHERE tenant_id = ?1 AND signed_in = 1
                     ORDER BY updated_at DESC LIMIT 1",
                    params![tid],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)),
                )
                .optional()?;
            let Some((acct_id, cur_email, cur_name, cur_salutation, cur_role)) = cur else {
                return Ok::<Option<AccountSessionStateResponse>, rusqlite::Error>(None);
            };
            let final_email = next_email.clone().unwrap_or(cur_email);
            let final_name = match next_name_raw.as_deref() {
                Some(raw) if !raw.trim().is_empty() => sanitize_display_name(raw, &final_email),
                _ => cur_name,
            };
            let final_salutation = next_salutation.clone().unwrap_or(cur_salutation);
            let final_role = next_role.clone().unwrap_or(cur_role);
            let final_provider = if final_email.is_empty() { "local_profile" } else { "local_email" };
            tx.execute(
                "UPDATE local_account_profiles
                 SET email = ?1, display_name = ?2, salutation = ?3, workspace_role = ?4, auth_provider = ?5, updated_at = ?6
                 WHERE id = ?7 AND tenant_id = ?8",
                params![final_email, final_name, final_salutation, final_role, final_provider, now_ms, acct_id, tid],
            )?;
            let out = query_account_state(&tx, &tid)?;
            tx.commit()?;
            Ok(Some(out))
        })
        .map_err(|e| map_harness_resp(e, "update_account_me"))
    })
    .await?;

    let Some(res) = updated else {
        return Err(json_err(
            StatusCode::NOT_FOUND,
            "ACCOUNT_NOT_SIGNED_IN",
            "No signed-in account found",
        ));
    };
    Ok(Json(res))
}

fn sanitize_os_name(raw: Option<&str>) -> Option<String> {
    let clean: String = raw?
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_DISPLAY_NAME_LEN)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() || trimmed.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "root" | "nobody" | "daemon" | "www-data" | "system" | "guest" | "administrator" | "user"
    ) || lower.starts_with('_')
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn sanitize_optional_email(raw: Option<&str>) -> String {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return String::new();
    };
    validate_email(trimmed).unwrap_or_default()
}

pub fn detect_local_os_identity_from(
    full_name: Option<&str>,
    git_name: Option<&str>,
    git_email: Option<&str>,
    env_user: Option<&str>,
) -> Option<LocalOsIdentity> {
    let email = sanitize_optional_email(git_email);
    let display_name = sanitize_os_name(full_name)
        .or_else(|| sanitize_os_name(git_name))
        .or_else(|| sanitize_os_name(env_user))
        .or_else(|| {
            email
                .split('@')
                .next()
                .and_then(|local| sanitize_os_name(Some(local)))
        })?;
    Some(LocalOsIdentity {
        display_name,
        email,
    })
}

fn read_cmd_stdout(program: &str, args: &[&str]) -> Option<String> {
    let output = std::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub fn detect_local_os_identity() -> Option<LocalOsIdentity> {
    let full_name = if cfg!(unix) {
        read_cmd_stdout("id", &["-F"])
    } else {
        None
    };
    let git_name = read_cmd_stdout("git", &["config", "--global", "--get", "user.name"]);
    let git_email = read_cmd_stdout("git", &["config", "--global", "--get", "user.email"]);
    let env_user = std::env::var("USER")
        .or_else(|_| std::env::var("LOGNAME"))
        .or_else(|_| std::env::var("USERNAME"))
        .ok();
    detect_local_os_identity_from(
        full_name.as_deref(),
        git_name.as_deref(),
        git_email.as_deref(),
        env_user.as_deref(),
    )
}

pub async fn handle_auto_detect_account(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
    body_opt: Option<Json<AccountAutoDetectRequest>>,
) -> Result<Json<AccountSessionStateResponse>, Response> {
    let force = body_opt.map(|Json(v)| v.force).unwrap_or(false);
    let detected = tokio::task::spawn_blocking(detect_local_os_identity)
        .await
        .ok()
        .flatten();
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();

    let state_out = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        let new_id = format!("acct-{}", Uuid::new_v4());
        retry_on_busy("account_auto_detect", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let current = query_account_state(&tx, &tid)?;
            if !force && (current.signed_in || current.has_registered_account) {
                tx.commit()?;
                return Ok::<AccountSessionStateResponse, rusqlite::Error>(current);
            }
            let Some(ref ident) = detected else {
                tx.commit()?;
                return Ok::<AccountSessionStateResponse, rusqlite::Error>(current);
            };
            let auth_provider = if ident.email.is_empty() {
                "local_os"
            } else {
                "local_os_email"
            };
            let existing: Option<(String, String)> = tx
                .query_row(
                    "SELECT id, salutation FROM local_account_profiles WHERE tenant_id = ?1 ORDER BY updated_at DESC LIMIT 1",
                    params![tid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            tx.execute(
                "UPDATE local_account_profiles SET signed_in = 0, updated_at = ?2 WHERE tenant_id = ?1",
                params![tid, now_ms],
            )?;
            if let Some((acct_id, existing_salutation)) = existing {
                tx.execute(
                    "UPDATE local_account_profiles
                     SET email = ?1, display_name = ?2, salutation = ?3, signed_in = 1, auth_provider = ?4, last_signed_in_at = ?5, updated_at = ?5
                     WHERE id = ?6 AND tenant_id = ?7",
                    params![ident.email, ident.display_name, existing_salutation, auth_provider, now_ms, acct_id, tid],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO local_account_profiles (
                        id, tenant_id, email, display_name, salutation, workspace_role, signed_in, auth_provider, last_signed_in_at, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, '', 'owner', 1, ?5, ?6, ?6, ?6)",
                    params![new_id, tid, ident.email, ident.display_name, auth_provider, now_ms],
                )?;
            }
            let out = query_account_state(&tx, &tid)?;
            tx.commit()?;
            Ok::<AccountSessionStateResponse, rusqlite::Error>(out)
        })
        .map_err(|e| map_harness_resp(e, "account_auto_detect"))
    })
    .await?;

    Ok(Json(state_out))
}

pub async fn handle_account_sign_out(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
) -> Result<Json<AccountSessionStateResponse>, Response> {
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();
    let state_out = run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        let now_ms = Utc::now().timestamp_millis();
        retry_on_busy("account_sign_out", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            tx.execute(
                "UPDATE local_account_profiles SET signed_in = 0, updated_at = ?2 WHERE tenant_id = ?1",
                params![tid, now_ms],
            )?;
            let out = query_account_state(&tx, &tid)?;
            tx.commit()?;
            Ok::<AccountSessionStateResponse, rusqlite::Error>(out)
        })
        .map_err(|e| map_harness_resp(e, "account_sign_out"))
    })
    .await?;
    Ok(Json(state_out))
}

pub async fn handle_delete_account_me(
    State(state): State<DaemonAppState>,
    Extension(principal): Extension<FlowPrincipal>,
) -> Result<Json<DeleteAccountResponse>, Response> {
    let pool = state.registry.pool().clone();
    let tid = principal.tenant_id.clone();
    run_db(move || {
        let mut conn = pool.connection().map_err(|e| map_harness_resp(e, "conn"))?;
        retry_on_busy("delete_account_me", || {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            tx.execute(
                "DELETE FROM local_account_profiles WHERE tenant_id = ?1",
                params![tid],
            )?;
            tx.commit()?;
            Ok::<(), rusqlite::Error>(())
        })
        .map_err(|e| map_harness_resp(e, "delete_account_me"))
    })
    .await?;
    Ok(Json(DeleteAccountResponse {
        deleted: true,
        signed_in: false,
        has_registered_account: false,
        account: None,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
    use std::sync::Arc;

    fn setup_account_test_state() -> (tempfile::TempDir, DaemonAppState, FlowPrincipal) {
        let tmp = tempfile::tempdir().expect("tempdir");
        let db_path = tmp.path().join("account-test.sqlite");
        let pool =
            SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open wal");
        let reg = Arc::new(SpecRegistry::new(pool));
        let state = DaemonAppState::new(reg, "127.0.0.1".to_string(), 0);
        let principal = FlowPrincipal {
            tenant_id: "tenant-account-test".to_string(),
            user_id: "local-operator".to_string(),
            role: "editor".to_string(),
        };
        (tmp, state, principal)
    }

    #[tokio::test]
    async fn ut_account_profile_saves_name_and_salutation_without_email() {
        let (_tmp, state, principal) = setup_account_test_state();

        let Json(initial) =
            handle_get_account_me(State(state.clone()), Extension(principal.clone()))
                .await
                .expect("get initial");
        assert!(!initial.signed_in);
        assert!(initial.account.is_none());

        let Json(saved) = handle_account_sign_in(
            State(state.clone()),
            Extension(principal.clone()),
            Json(AccountSignInRequest {
                email: None,
                display_name: "Minh".to_string(),
                salutation: Some("Anh".to_string()),
                workspace_role: Some("designer".to_string()),
            }),
        )
        .await
        .expect("save profile without email");

        assert!(saved.signed_in);
        assert!(saved.has_registered_account);
        let acct = saved.account.expect("account created");
        assert_eq!(acct.display_name, "Minh");
        assert_eq!(acct.salutation, "Anh");
        assert_eq!(acct.email, "");
        assert_eq!(acct.auth_provider, "local_profile");
        assert_eq!(acct.workspace_role, "designer");

        // Saving again with optional email updates the same profile in place without UNIQUE conflicts.
        let Json(with_email) = handle_account_sign_in(
            State(state),
            Extension(principal),
            Json(AccountSignInRequest {
                email: Some("minh@cowok.design".to_string()),
                display_name: "Minh Nguyen".to_string(),
                salutation: Some("Anh".to_string()),
                workspace_role: Some("owner".to_string()),
            }),
        )
        .await
        .expect("upgrade profile with optional email");
        let acct2 = with_email.account.expect("account updated");
        assert_eq!(acct2.id, acct.id);
        assert_eq!(acct2.display_name, "Minh Nguyen");
        assert_eq!(acct2.email, "minh@cowok.design");
        assert_eq!(acct2.auth_provider, "local_email");
    }

    #[tokio::test]
    async fn ut_account_profile_updates_salutation_and_deletes_without_dummy_fallback() {
        let (_tmp, state, principal) = setup_account_test_state();

        let _ = handle_account_sign_in(
            State(state.clone()),
            Extension(principal.clone()),
            Json(AccountSignInRequest {
                email: Some("lan@cowok.design".to_string()),
                display_name: "Lan".to_string(),
                salutation: Some("Chị".to_string()),
                workspace_role: None,
            }),
        )
        .await
        .expect("create profile");

        let Json(updated) = handle_update_account_me(
            State(state.clone()),
            Extension(principal.clone()),
            Json(AccountUpdateProfileRequest {
                email: Some("".to_string()),
                display_name: Some("Lan Anh".to_string()),
                salutation: Some("Bạn".to_string()),
                workspace_role: Some("product".to_string()),
            }),
        )
        .await
        .expect("update salutation and clear email");

        let acct = updated.account.expect("updated account");
        assert_eq!(acct.display_name, "Lan Anh");
        assert_eq!(acct.salutation, "Bạn");
        assert_eq!(acct.email, "");
        assert_eq!(acct.auth_provider, "local_profile");
        assert_eq!(acct.workspace_role, "product");

        let Json(deleted) =
            handle_delete_account_me(State(state.clone()), Extension(principal.clone()))
                .await
                .expect("delete profile");
        assert!(deleted.deleted);
        assert!(!deleted.signed_in);
        assert!(!deleted.has_registered_account);
        assert!(deleted.account.is_none());

        let Json(after_delete) = handle_get_account_me(State(state), Extension(principal))
            .await
            .expect("get after delete");
        assert!(!after_delete.signed_in);
        assert!(after_delete.account.is_none());
    }

    #[test]
    fn ut_detect_local_os_identity_prioritizes_full_name_sanitizes_and_rejects_system_users() {
        assert_eq!(
            detect_local_os_identity_from(
                Some("  Nam Nguyen\n"),
                Some("Nam123321"),
                Some("Nam@Example.COM"),
                Some("hatrang"),
            ),
            Some(LocalOsIdentity {
                display_name: "Nam Nguyen".to_string(),
                email: "nam@example.com".to_string(),
            })
        );
        assert_eq!(
            detect_local_os_identity_from(
                Some("root"),
                Some("   "),
                Some("not-an-email"),
                Some("devuser")
            ),
            Some(LocalOsIdentity {
                display_name: "devuser".to_string(),
                email: String::new(),
            })
        );
        assert_eq!(
            detect_local_os_identity_from(
                Some("nobody"),
                Some("_daemon"),
                Some("bad email"),
                Some("root")
            ),
            None
        );
    }

    #[tokio::test]
    async fn ut_account_auto_detect_respects_existing_and_signed_out_profiles_unless_forced() {
        let (_tmp, state, principal) = setup_account_test_state();
        let Json(manual) = handle_account_sign_in(
            State(state.clone()),
            Extension(principal.clone()),
            Json(AccountSignInRequest {
                email: Some("manual@cowok.design".to_string()),
                display_name: "Manual User".to_string(),
                salutation: Some("Anh".to_string()),
                workspace_role: Some("owner".to_string()),
            }),
        )
        .await
        .expect("manual sign in");
        assert_eq!(manual.account.as_ref().unwrap().display_name, "Manual User");

        let Json(after_out) =
            handle_account_sign_out(State(state.clone()), Extension(principal.clone()))
                .await
                .expect("sign out");
        assert!(!after_out.signed_in);
        assert!(after_out.has_registered_account);

        let Json(auto_skipped) = handle_auto_detect_account(
            State(state),
            Extension(principal),
            Some(Json(AccountAutoDetectRequest { force: false })),
        )
        .await
        .expect("auto detect skipped when signed out");
        assert!(!auto_skipped.signed_in);
        assert!(auto_skipped.has_registered_account);
    }
}
