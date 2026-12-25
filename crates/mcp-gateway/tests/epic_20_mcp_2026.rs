// @epic EPIC-20
// @story STORY-20.1, STORY-20.2
// @implements GAP-01..GAP-06 (MCP 2026-07-28 Dual-Stack, server/discover, Notifications, SEP-1865 Apps, Host Health & Claude Desktop/Windsurf)
use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

use mcp_gateway::{
    inspect_host_config_health, is_valid_cowok_cli_binary, list_supported_hosts,
    merge_json_host_config, render_host_config_snippet, ActorKind, HostClientId, JsonRpcRequest,
    McpGatewayEngine, COWOK_BRIEF_UI_URI, MCP_APP_MIME_TYPE, MCP_PROTOCOL_VERSION,
    MCP_UI_EXTENSION_ID, SUPPORTED_PROTOCOL_VERSIONS,
};
use serde_json::json;

fn make_rpc(id: Option<u64>, method: &str, params: Option<serde_json::Value>) -> JsonRpcRequest {
    JsonRpcRequest {
        jsonrpc: "2.0".to_string(),
        id: id.map(|n| json!(n)),
        method: method.to_string(),
        params,
    }
}

#[test]
fn epic20_server_discover_and_dual_stack_negotiation() {
    let engine = McpGatewayEngine::new("proj-epic20");

    let discover = engine.dispatch(
        make_rpc(Some(1), "server/discover", None),
        ActorKind::McpClient,
    );
    assert!(!discover.is_notification);
    let res = discover.response.result.expect("server/discover result");
    assert_eq!(res["protocolVersion"], MCP_PROTOCOL_VERSION);
    assert_eq!(res["protocolVersion"], "2026-07-28");
    let supported: Vec<String> = res["supportedProtocolVersions"]
        .as_array()
        .expect("supported array")
        .iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    assert_eq!(supported, SUPPORTED_PROTOCOL_VERSIONS);
    assert_eq!(
        res["capabilities"]["extensions"][MCP_UI_EXTENSION_ID]["mimeTypes"],
        json!([MCP_APP_MIME_TYPE])
    );

    // Stateless per-request _meta protocol version works without prior initialize
    let stateless = engine.dispatch(
        make_rpc(
            Some(2),
            "server/discover",
            Some(json!({
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2025-11-25"
                }
            })),
        ),
        ActorKind::McpClient,
    );
    assert_eq!(
        stateless.response.result.expect("stateless result")["protocolVersion"],
        "2025-11-25"
    );
}

#[test]
fn epic20_notifications_set_is_notification_when_id_omitted() {
    let engine = McpGatewayEngine::new("proj-epic20");
    for method in [
        "notifications/initialized",
        "notifications/cancelled",
        "notifications/roots/list_changed",
    ] {
        let notif = engine.dispatch(make_rpc(None, method, None), ActorKind::McpClient);
        assert!(
            notif.is_notification,
            "{method} without id must set is_notification=true"
        );

        let with_id = engine.dispatch(make_rpc(Some(9), method, None), ActorKind::McpClient);
        assert!(
            !with_id.is_notification,
            "{method} with id must return normal JSON-RPC response"
        );
    }

    // Any id-less request (even tools/call or unknown methods) MUST set is_notification=true
    let idless_tool = engine.dispatch(
        make_rpc(None, "tools/call", Some(json!({ "name": "get_app_state" }))),
        ActorKind::McpClient,
    );
    assert!(idless_tool.is_notification);
    let idless_unknown =
        engine.dispatch(make_rpc(None, "custom/unknown", None), ActorKind::McpClient);
    assert!(idless_unknown.is_notification);
    let idless_bad_ver = engine.dispatch(
        JsonRpcRequest {
            jsonrpc: "1.0".to_string(),
            id: None,
            method: "ping".to_string(),
            params: None,
        },
        ActorKind::McpClient,
    );
    assert!(idless_bad_ver.is_notification);

    let roots = engine.dispatch(make_rpc(Some(10), "roots/list", None), ActorKind::McpClient);
    assert!(!roots.is_notification);
    assert_eq!(roots.response.result.unwrap()["roots"], json!([]));
}

#[test]
fn epic20_sep_1865_ui_resource_and_tool_meta_binding() {
    let engine = McpGatewayEngine::new("proj-epic20");

    let list_res = engine
        .dispatch(
            make_rpc(Some(1), "resources/list", None),
            ActorKind::McpClient,
        )
        .response
        .result
        .expect("resources/list result");
    let ui_entry = list_res["resources"]
        .as_array()
        .expect("resources array")
        .iter()
        .find(|r| r["uri"] == COWOK_BRIEF_UI_URI)
        .expect("ui resource present");
    assert_eq!(ui_entry["mimeType"], MCP_APP_MIME_TYPE);

    let read_res = engine
        .dispatch(
            make_rpc(
                Some(2),
                "resources/read",
                Some(json!({ "uri": COWOK_BRIEF_UI_URI })),
            ),
            ActorKind::McpClient,
        )
        .response
        .result
        .expect("resources/read result");
    let item = &read_res["contents"][0];
    assert_eq!(item["mimeType"], MCP_APP_MIME_TYPE);
    let html = item["text"].as_str().expect("html string");
    assert!(html.contains("Content-Security-Policy"));
    assert!(html.contains("script-src 'sha256-"));
    assert!(!html.contains("script-src 'unsafe-inline'"));
    assert!(html.contains("ev.source!==window.parent"));
    assert!(html.contains("ev.origin!==hostOrigin"));
    assert!(html.contains("d.result.protocolVersion==='2026-07-28'"));
    assert!(html.contains("ready=true"));
    assert!(html.contains("disabled"));
    assert!(!html.contains("window.location.origin"));
    assert!(html.contains("ui/initialize"));
    assert!(html.contains("postMessage"));

    let tools_res = engine
        .dispatch(make_rpc(Some(3), "tools/list", None), ActorKind::McpClient)
        .response
        .result
        .expect("tools/list result");
    let tools = tools_res["tools"].as_array().expect("tools array");
    let state_tool = tools
        .iter()
        .find(|t| t["name"] == "get_app_state")
        .expect("get_app_state present");
    assert_eq!(state_tool["_meta"]["ui"]["resourceUri"], COWOK_BRIEF_UI_URI);
    let diagram_tool = tools
        .iter()
        .find(|t| t["name"] == "grounded_diagram_elk")
        .expect("grounded_diagram_elk present");
    assert_eq!(
        diagram_tool["_meta"]["ui"]["resourceUri"],
        COWOK_BRIEF_UI_URI
    );
}

#[cfg(unix)]
#[test]
fn epic20_claude_desktop_windsurf_health_and_snippet() {
    let tmp = tempfile::Builder::new()
        .tempdir_in(env!("CARGO_TARGET_TMPDIR"))
        .expect("tempdir");
    assert_eq!(
        HostClientId::parse("claude_desktop").expect("claude_desktop"),
        HostClientId::ClaudeDesktop
    );
    assert_eq!(
        HostClientId::parse("windsurf").expect("windsurf"),
        HostClientId::Windsurf
    );
    let ids: Vec<String> = list_supported_hosts(Some(tmp.path()))
        .into_iter()
        .map(|h| h.host_id)
        .collect();
    assert!(ids.contains(&"claude_desktop".to_string()));
    assert!(ids.contains(&"windsurf".to_string()));

    // Not installed
    let cfg = tmp.path().join("claude_desktop_config.json");
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "not_installed"
    );

    // Points to harness-daemon -> broken_binary
    let fake_daemon = tmp.path().join("harness-daemon");
    fs::write(&fake_daemon, "#!/bin/sh\nexit 0\n").unwrap();
    fs::set_permissions(&fake_daemon, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(!is_valid_cowok_cli_binary(&fake_daemon));

    let bad_json = merge_json_host_config(
        "{}",
        HostClientId::ClaudeDesktop,
        fake_daemon.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
        "",
        "cfg",
    )
    .unwrap();
    fs::write(&cfg, bad_json).unwrap();
    let bad_health = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(bad_health.status, "broken_binary");
    assert_eq!(bad_health.configured_command, None);
    assert_eq!(
        bad_health.detail.as_deref(),
        Some("HOST_CONFIG_POINTS_TO_DAEMON")
    );

    // Valid cowok-design executable -> healthy
    let fake_cli = tmp.path().join("cowok-design");
    fs::write(&fake_cli, "#!/bin/sh\nexit 0\n").unwrap();
    fs::set_permissions(&fake_cli, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(is_valid_cowok_cli_binary(&fake_cli));

    let good_json = merge_json_host_config(
        "{}",
        HostClientId::ClaudeDesktop,
        fake_cli.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
        "",
        "cfg",
    )
    .unwrap();
    fs::write(&cfg, good_json).unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "healthy"
    );

    // Malformed JSON
    fs::write(&cfg, "{not valid json").unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "malformed"
    );

    // Disabled entry -> broken_binary
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": fake_cli.to_str().unwrap(),
                    "args": ["mcp", "serve"],
                    "disabled": true
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "broken_binary"
    );

    // Bare non-absolute command -> broken_binary
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": "cowok-design",
                    "args": ["mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "broken_binary"
    );

    // Symlink named cowok-design pointing to harness-daemon -> rejected by canonical-first check
    let symlink_dir = tmp.path().join("sym");
    fs::create_dir_all(&symlink_dir).unwrap();
    let symlink_bin = symlink_dir.join("cowok-design");
    std::os::unix::fs::symlink(&fake_daemon, &symlink_bin).unwrap();
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": symlink_bin.to_str().unwrap(),
                    "args": ["mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "broken_binary"
    );

    // Deeply nested TOML rejected by MAX_TOML_DEPTH without leaking raw tokens
    let toml_cfg = tmp.path().join("config.toml");
    let deep = format!("a = {}{}", "[".repeat(40), "]".repeat(40));
    fs::write(&toml_cfg, deep).unwrap();
    let deep_health = inspect_host_config_health(HostClientId::Codex, &toml_cfg);
    assert_eq!(deep_health.status, "malformed");
    assert_eq!(
        deep_health.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_TOML")
    );

    // Symlink named cowok-design pointing to /bin/sh rejected by canonical target stem check
    let sh_sym_dir = tmp.path().join("shsym");
    fs::create_dir_all(&sh_sym_dir).unwrap();
    let sh_sym = sh_sym_dir.join("cowok-design");
    std::os::unix::fs::symlink("/bin/sh", &sh_sym).unwrap();
    let sh_canon = fs::canonicalize(&sh_sym).unwrap();
    assert!(!is_valid_cowok_cli_binary(&sh_canon));

    // Wrong-order args ["serve", "mcp"] flagged broken_binary
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": fake_cli.to_str().unwrap(),
                    "args": ["serve", "mcp"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg).status,
        "broken_binary"
    );

    // Array `command` rejected on non-OpenCode JSON hosts
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": [fake_cli.to_str().unwrap(), "mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    let arr_health = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(arr_health.status, "malformed");
    assert_eq!(
        arr_health.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_COMMAND_TYPE")
    );

    // TOML string bool flag rejected as malformed; trailing-comment bool flag respected
    fs::write(
        &toml_cfg,
        format!(
            "[mcp_servers.cowok_design]\ncommand = \"{}\"\nargs = [\"mcp\", \"serve\"]\nenabled = \"false\"\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "malformed"
    );

    fs::write(
        &toml_cfg,
        format!(
            "[mcp_servers.cowok_design]\ncommand = \"{}\"\nargs = [\"mcp\", \"serve\"]\nenabled = false # disabled\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "broken_binary"
    );

    // Non-string TOML args rejected as malformed
    fs::write(
        &toml_cfg,
        format!(
            "[mcp_servers.cowok_design]\ncommand = \"{}\"\nargs = [\"mcp\", 123]\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "malformed"
    );

    // Snippet & CLI command
    let (snippet, cli) = render_host_config_snippet(
        HostClientId::Antigravity,
        fake_cli.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
    );
    assert!(snippet.contains("\"mcpServers\""));
    assert!(cli
        .expect("agy cli")
        .starts_with("agy mcp add cowok-design"));

    // Redaction: raw invalid command with secret token must NOT leak into configured_command or detail
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "command": "SECRET_TOKEN_12345_BINARY",
                    "args": ["mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    let redacted = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(redacted.status, "broken_binary");
    assert_eq!(redacted.configured_command, None);
    assert!(!redacted
        .detail
        .as_deref()
        .unwrap_or("")
        .contains("SECRET_TOKEN_12345"));

    // Host-specific JSON schema: Claude Desktop & Windsurf omit `"type": "stdio"`
    for host in [HostClientId::ClaudeDesktop, HostClientId::Windsurf] {
        let merged = merge_json_host_config(
            "{}",
            host,
            fake_cli.to_str().unwrap(),
            &["mcp".to_string(), "serve".to_string()],
            "",
            "cfg",
        )
        .unwrap();
        let val: serde_json::Value = serde_json::from_str(&merged).unwrap();
        assert!(val["mcpServers"]["cowok-design"].get("type").is_none());
        let (snip, _) = render_host_config_snippet(
            host,
            fake_cli.to_str().unwrap(),
            &["mcp".to_string(), "serve".to_string()],
        );
        let sval: serde_json::Value = serde_json::from_str(&snip).unwrap();
        assert!(sval["mcpServers"]["cowok-design"].get("type").is_none());
    }
    // Wrong transport type rejected for Claude Desktop
    fs::write(
        &cfg,
        serde_json::json!({
            "mcpServers": {
                "cowok-design": {
                    "type": "http",
                    "command": fake_cli.to_str().unwrap(),
                    "args": ["mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    let wrong_type = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(wrong_type.status, "malformed");
    assert_eq!(
        wrong_type.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_TRANSPORT_TYPE")
    );

    // OpenCode requires type="local" and array command
    let opencode_cfg = tmp.path().join("opencode.json");
    fs::write(
        &opencode_cfg,
        serde_json::json!({
            "mcp": {
                "cowok-design": {
                    "type": "local",
                    "command": fake_cli.to_str().unwrap(),
                    "args": ["mcp", "serve"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    let oc_str_cmd = inspect_host_config_health(HostClientId::Opencode, &opencode_cfg);
    assert_eq!(oc_str_cmd.status, "malformed");
    assert_eq!(
        oc_str_cmd.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_COMMAND_TYPE")
    );
    fs::write(
        &opencode_cfg,
        serde_json::json!({
            "mcp": {
                "cowok-design": {
                    "type": "stdio",
                    "command": [fake_cli.to_str().unwrap(), "mcp", "serve"],
                    "enabled": true
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    let oc_bad_type = inspect_host_config_health(HostClientId::Opencode, &opencode_cfg);
    assert_eq!(oc_bad_type.status, "malformed");
    assert_eq!(
        oc_bad_type.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_TRANSPORT_TYPE")
    );
    fs::write(
        &opencode_cfg,
        serde_json::json!({
            "mcp": {
                "cowok-design": {
                    "type": "local",
                    "command": [fake_cli.to_str().unwrap(), "mcp", "serve"],
                    "enabled": true
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Opencode, &opencode_cfg).status,
        "healthy"
    );

    // TOML multiline string containing fake [mcp_servers.cowok_design] must report not_installed
    fs::write(
        &toml_cfg,
        format!(
            "notes = \"\"\"\n[mcp_servers.cowok_design]\ncommand = \"{}\"\nargs = [\"mcp\", \"serve\"]\n\"\"\"\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "not_installed"
    );

    // TOML args containing comma and multiline commented array must report healthy
    fs::write(
        &toml_cfg,
        format!(
            "[mcp_servers.cowok_design]\ncommand = \"{}\"\nargs = [\n  \"mcp\", # subcommand\n  \"serve\",\n  \"--workspace\",\n  \"/tmp/ws,alpha\",\n]\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "healthy"
    );

    // Non-object JSON root & container reported as malformed (not not_installed)
    fs::write(&cfg, "[]").unwrap();
    let bad_root = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(bad_root.status, "malformed");
    assert_eq!(bad_root.detail.as_deref(), Some("HOST_CONFIG_INVALID_ROOT"));

    fs::write(&cfg, r#"{"mcpServers": []}"#).unwrap();
    let bad_container = inspect_host_config_health(HostClientId::ClaudeDesktop, &cfg);
    assert_eq!(bad_container.status, "malformed");
    assert_eq!(
        bad_container.detail.as_deref(),
        Some("HOST_CONFIG_INVALID_CONTAINER")
    );

    // Repeated key in Codex TOML & array-of-tables rejected as malformed
    fs::write(
        &toml_cfg,
        format!(
            "[mcp_servers.cowok_design]\ncommand = \"{}\"\ncommand = \"{}\"\nargs = [\"mcp\", \"serve\"]\n",
            fake_cli.to_str().unwrap(),
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    assert_eq!(
        inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
        "malformed"
    );

    fs::write(
        &toml_cfg,
        format!(
            "[[mcp_servers.cowok_design]]\ncommand = \"{}\"\nargs = [\"mcp\", \"serve\"]\n",
            fake_cli.to_str().unwrap()
        ),
    )
    .unwrap();
    let aot = inspect_host_config_health(HostClientId::Codex, &toml_cfg);
    assert_eq!(aot.status, "malformed");
    assert_eq!(aot.detail.as_deref(), Some("HOST_CONFIG_INVALID_ENTRY"));

    // merge_codex_toml_config also rejects duplicate keys (incl. sibling/inline) and [[mcp_servers.cowok_design]]
    assert!(mcp_gateway::merge_codex_toml_config(
        "[other]\na = 1\na = 2\n",
        fake_cli.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
        "",
    )
    .is_err());
    assert!(mcp_gateway::merge_codex_toml_config(
        "tbl = { k = 1, k = 2 }\n",
        fake_cli.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
        "",
    )
    .is_err());
    assert!(mcp_gateway::merge_codex_toml_config(
        &format!(
            "[[mcp_servers.cowok_design]]\ncommand = \"{}\"\n",
            fake_cli.to_str().unwrap()
        ),
        fake_cli.to_str().unwrap(),
        &["mcp".to_string(), "serve".to_string()],
        "",
    )
    .is_err());

    // Expired deadline refuses to spawn inside stdio_stateless_discover_path_until
    let err = mcp_gateway::stdio_stateless_discover_path_until(
        &fake_cli,
        &["mcp".to_string(), "serve".to_string()],
        &[],
        std::time::Instant::now() - std::time::Duration::from_millis(10),
    )
    .expect_err("expired deadline must fail without spawning");
    assert_eq!(err.code, "STDIO_TIMEOUT");

    // TOML inline-table vs [table] conflict rejected in both orders & both APIs
    let inline_then_table =
        "[mcp_servers]\ncowok_design = { command = \"old\", args = [] }\n\n[mcp_servers.cowok_design]\ncommand = \"new\"\n";
    let table_then_inline =
        "[mcp_servers.cowok_design]\ncommand = \"a\"\n\n[mcp_servers]\ncowok_design = { command = \"b\" }\n";
    for bad_toml in [inline_then_table, table_then_inline] {
        assert!(mcp_gateway::merge_codex_toml_config(
            bad_toml,
            fake_cli.to_str().unwrap(),
            &["mcp".to_string(), "serve".to_string()],
            "",
        )
        .is_err());
        fs::write(&toml_cfg, bad_toml).unwrap();
        assert_eq!(
            inspect_host_config_health(HostClientId::Codex, &toml_cfg).status,
            "malformed"
        );
    }
}

#[cfg(unix)]
#[test]
fn epic20_stable_symlink_alias_preserved_and_daemon_symlink_rejected() {
    let tmp = tempfile::Builder::new()
        .tempdir_in(env!("CARGO_TARGET_TMPDIR"))
        .expect("tempdir in target");
    let cellar_dir = tmp.path().join("Cellar/1.0.0");
    let bin_dir = tmp.path().join("bin");
    fs::create_dir_all(&cellar_dir).expect("cellar dir");
    fs::create_dir_all(&bin_dir).expect("bin dir");

    let real_cli = cellar_dir.join("cowok-design");
    fs::write(&real_cli, "#!/bin/sh\necho ok\n").expect("write real cli");
    fs::set_permissions(&real_cli, fs::Permissions::from_mode(0o755)).expect("chmod cli");

    let stable_symlink = bin_dir.join("cowok-design");
    std::os::unix::fs::symlink(&real_cli, &stable_symlink).expect("symlink cli");

    // 1. Stable symlink pointing to a real cowok-design binary is preserved (not expanded to Cellar/1.0.0)
    let resolved = mcp_gateway::resolve_stable_cli_command_path(&stable_symlink);
    assert_eq!(resolved, Some(stable_symlink.clone()));

    // Health check accepts the stable symlink as healthy
    let cfg_path = tmp.path().join("antigravity.json");
    fs::write(
        &cfg_path,
        json!({
            "mcpServers": {
                "cowok-design": {
                    "command": stable_symlink.to_string_lossy(),
                    "args": ["mcp", "serve"],
                    "disabled": false
                }
            }
        })
        .to_string(),
    )
    .expect("write cfg");
    assert_eq!(
        inspect_host_config_health(HostClientId::Antigravity, &cfg_path).status,
        "healthy"
    );

    // 2. Symlink named cowok-design pointing to harness-daemon is rejected (fail-closed)
    let fake_daemon = cellar_dir.join("harness-daemon");
    fs::write(&fake_daemon, "#!/bin/sh\necho daemon\n").expect("write daemon");
    fs::set_permissions(&fake_daemon, fs::Permissions::from_mode(0o755)).expect("chmod daemon");

    let bad_dir = tmp.path().join("bad-bin");
    fs::create_dir_all(&bad_dir).expect("bad bin dir");
    let bad_symlink = bad_dir.join("cowok-design");
    std::os::unix::fs::symlink(&fake_daemon, &bad_symlink).expect("symlink daemon");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&bad_symlink),
        None
    );

    // 3. Regular non-symlink cowok-design binary resolves to its canonical path
    let canonical_real = real_cli.canonicalize().expect("canonical real cli");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&real_cli),
        Some(canonical_real.clone())
    );

    // 4. World-writable directory symlink is REJECTED (never falls back to untrusted target)
    let ww_dir = tmp.path().join("ww-bin");
    fs::create_dir_all(&ww_dir).expect("ww bin dir");
    fs::set_permissions(&ww_dir, fs::Permissions::from_mode(0o777)).expect("chmod ww dir");
    let ww_symlink = ww_dir.join("cowok-design");
    std::os::unix::fs::symlink(&real_cli, &ww_symlink).expect("symlink in ww dir");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&ww_symlink),
        None
    );
    fs::write(
        &cfg_path,
        json!({
            "mcpServers": {
                "cowok-design": {
                    "command": ww_symlink.to_string_lossy(),
                    "args": ["mcp", "serve"],
                    "disabled": false
                }
            }
        })
        .to_string(),
    )
    .expect("write ww cfg");
    let ww_health = inspect_host_config_health(HostClientId::Antigravity, &cfg_path);
    assert_eq!(ww_health.status, "broken_binary");
    assert_eq!(
        ww_health.detail.as_deref(),
        Some("HOST_CONFIG_UNTRUSTED_BINARY")
    );

    // 5. Symlinked ancestor directory is REJECTED
    let sym_ancestor = tmp.path().join("sym-bin");
    std::os::unix::fs::symlink(&bin_dir, &sym_ancestor).expect("symlink ancestor dir");
    let ancestor_symlink_cli = sym_ancestor.join("cowok-design");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&ancestor_symlink_cli),
        None
    );

    // 6. Intermediate symlink hop inside a world-writable directory is REJECTED
    let ww_hop_dir = tmp.path().join("ww-hop");
    fs::create_dir_all(&ww_hop_dir).expect("ww hop dir");
    fs::set_permissions(&ww_hop_dir, fs::Permissions::from_mode(0o777)).expect("chmod ww hop dir");
    let ww_hop = ww_hop_dir.join("cowok-design");
    std::os::unix::fs::symlink(&real_cli, &ww_hop).expect("ww hop symlink");
    let chained_dir = tmp.path().join("chained-bin");
    fs::create_dir_all(&chained_dir).expect("chained dir");
    let chained_symlink = chained_dir.join("cowok-design");
    std::os::unix::fs::symlink(&ww_hop, &chained_symlink).expect("chained symlink");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&chained_symlink),
        None
    );

    // 7. World-writable binary (0o777) is REJECTED by both resolver and health check
    let bad_mode_cli = cellar_dir.join("cowok_design");
    fs::write(&bad_mode_cli, "#!/bin/sh\necho ok\n").expect("write bad mode cli");
    fs::set_permissions(&bad_mode_cli, fs::Permissions::from_mode(0o777)).expect("chmod 777");
    assert_eq!(
        mcp_gateway::resolve_stable_cli_command_path(&bad_mode_cli),
        None
    );
    fs::write(
        &cfg_path,
        json!({
            "mcpServers": {
                "cowok-design": {
                    "command": bad_mode_cli.to_string_lossy(),
                    "args": ["mcp", "serve"],
                    "disabled": false
                }
            }
        })
        .to_string(),
    )
    .expect("write bad mode cfg");
    let bad_mode_health = inspect_host_config_health(HostClientId::Antigravity, &cfg_path);
    assert_eq!(bad_mode_health.status, "broken_binary");
    assert_eq!(
        bad_mode_health.detail.as_deref(),
        Some("HOST_CONFIG_UNTRUSTED_BINARY")
    );

    // 8. Daemon self-verification never returns a symlink alias when a binary is resolved
    if let Ok(p) = mcp_gateway::resolve_trusted_daemon_cli_binary() {
        assert!(
            !fs::symlink_metadata(&p)
                .expect("daemon cli symlink_metadata")
                .file_type()
                .is_symlink(),
            "resolve_trusted_daemon_cli_binary must return canonical non-symlink path"
        );
    }
    let _ = canonical_real;
}

#[cfg(unix)]
#[test]
fn epic20_sole_member_group_table_policy() {
    use mcp_gateway::host_installer::is_sole_member_group_in_tables;

    let passwd = "\
root:x:0:0:root:/root:/bin/bash
runner:x:1001:127:GitHub Runner:/home/runner:/bin/bash
alice:x:1000:1000:Alice:/home/alice:/bin/bash
bob:x:1002:100:Bob:/home/bob:/bin/bash
carol:x:1003:100:Carol:/home/carol:/bin/bash
";
    let groups = "\
root:x:0:
docker:x:127:runner
alice:x:1000:
dev:x:500:alice,bob
users:x:100:
";

    // Single-user GitHub Actions / Ubuntu UPG (supplementary & primary) -> true
    assert!(is_sole_member_group_in_tables(127, 1001, passwd, groups));
    assert!(is_sole_member_group_in_tables(1000, 1000, passwd, groups));

    // Shared supplementary group -> false
    assert!(!is_sole_member_group_in_tables(500, 1000, passwd, groups));

    // Shared primary group -> false
    assert!(!is_sole_member_group_in_tables(100, 1002, passwd, groups));

    // Missing user or missing group entry -> false (fail-closed)
    assert!(!is_sole_member_group_in_tables(1000, 9999, passwd, groups));
    assert!(!is_sole_member_group_in_tables(9999, 1000, passwd, groups));
}

#[test]
fn epic20_exe_sibling_cli_candidates_supports_cargo_build_layout_only() {
    use mcp_gateway::host_installer::exe_sibling_cli_candidates;
    use std::path::Path;

    let build_layout = Path::new(
        "/home/runner/work/cowok-design/cowok-design/target/debug/build/harness-daemon/1f10ae1a9e0f9631/out/epic_20_mcp_2026-1f10ae1a9e0f9631",
    );
    let build_cands = exe_sibling_cli_candidates(build_layout, "cowok-design");
    assert!(build_cands.contains(&std::path::PathBuf::from(
        "/home/runner/work/cowok-design/cowok-design/target/debug/cowok-design"
    )));

    let deps_layout = Path::new("/repo/target/debug/deps/epic_20_mcp_2026-abc123");
    let deps_cands = exe_sibling_cli_candidates(deps_layout, "cowok-design");
    assert!(deps_cands.contains(&std::path::PathBuf::from("/repo/target/debug/cowok-design")));

    let arbitrary_nested = Path::new("/opt/a/b/c/d/bin");
    let arbitrary_cands = exe_sibling_cli_candidates(arbitrary_nested, "cowok-design");
    assert!(!arbitrary_cands.contains(&std::path::PathBuf::from("/opt/cowok-design")));
}
