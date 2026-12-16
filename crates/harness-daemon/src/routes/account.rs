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
}
