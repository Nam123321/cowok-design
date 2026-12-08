// @story 17.8
// @implements AC-04, AC-05, AC-06 (WebGL Policy, PA 1 Live Preview Reverse Proxy, SSRF/Port Guard, React Fiber Bridge & Verify-Live)

use std::net::SocketAddr;
use std::sync::Arc;

use axum::{
    body::Body,
    extract::Request,
    http::{header, HeaderValue, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::Utc;
use harness_daemon::daemon_auth::FlowPrincipal;
use harness_daemon::port_binder::bind_zero_collision_listener;
use harness_daemon::routes::live_preview_proxy::{
    inject_inspector_into_html, verify_live_with_chromium_bin, LIVE_PREVIEW_IDLE_TTL_MS,
    PROHIBITED_LIVE_PREVIEW_PORTS,
};
use harness_daemon::{build_router, DaemonAppState};
use html_forge::visual_qc::discover_local_chromium_binary;
use http_body_util::BodyExt;
use plugin_host::creative_3d_sprite_qc::{
    validate_3d_shader_source, MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES,
    WORKBENCH_PANE_WEBGL_REFERENCE_BUDGET,
};
use serde_json::{json, Value};
use spec_registry::{SpecRegistry, SqlitePool, SqliteWalConfig};
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

fn setup_daemon(tmp: &TempDir) -> (Arc<DaemonAppState>, Router, String, String) {
    let db_path = tmp
        .path()
        .join(".cowok-design/story_17_8_live_preview.sqlite3");
    let pool =
        SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("open sqlite");
    let reg = Arc::new(SpecRegistry::new(pool));
    let state = Arc::new(DaemonAppState::new(reg, "127.0.0.1".into(), 4170));
    let editor_tok = format!("sess-178-ed-{}", Uuid::new_v4());
    let viewer_tok = format!("sess-178-vw-{}", Uuid::new_v4());
    state.auth.insert_session(
        editor_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-178".into(),
            user_id: "editor-178".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    state.auth.insert_session(
        viewer_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-178".into(),
            user_id: "viewer-178".into(),
            role: "viewer".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let router = build_router((*state).clone());
    (state, router, editor_tok, viewer_tok)
}

async fn send_json(
    router: &Router,
    method: &str,
    uri: &str,
    tok: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let raw = body
        .map(|v| serde_json::to_vec(&v).unwrap())
        .unwrap_or_default();
    let mut b = Request::builder()
        .method(method)
        .uri(uri)
        .header("host", "127.0.0.1:4170");
    if let Some(t) = tok {
        b = b.header("x-cowok-session-token", t);
    }
    if !raw.is_empty() {
        b = b.header("content-type", "application/json");
    }
    let resp = router
        .clone()
        .oneshot(b.body(Body::from(raw)).unwrap())
        .await
        .unwrap();
    let st = resp.status();
    let out = resp.into_body().collect().await.unwrap().to_bytes();
    (st, serde_json::from_slice(&out).unwrap_or(Value::Null))
}

async fn send_get_raw(router: &Router, uri: &str) -> (StatusCode, axum::http::HeaderMap, String) {
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .header("host", "127.0.0.1:4170")
        .body(Body::empty())
        .unwrap();
    let resp = router.clone().oneshot(req).await.unwrap();
    let st = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    (st, headers, text)
}

async fn create_project(router: &Router, tok: &str, tmp: &TempDir) -> (String, std::path::PathBuf) {
    let (st, proj) = send_json(
        router,
        "POST",
        "/api/v1/projects",
        Some(tok),
        Some(json!({
            "slug": format!("proj-178-{}", Uuid::new_v4().simple()),
            "name": "Story 17.8 Live Preview Project",
            "product_brief": "Interactive WebGL + Live Proxy Verification",
            "workspace_root": tmp.path().to_string_lossy().to_string()
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "project create failed: {proj}");
    let id = proj["id"].as_str().unwrap().to_string();
    let ws = proj["workspace_root"]
        .as_str()
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| tmp.path().to_path_buf());
    (id, ws)
}

#[test]
fn creative_3d_qc_distinguishes_workbench_reference_and_recognizes_shared_context_or_virtualization(
) {
    assert_eq!(WORKBENCH_PANE_WEBGL_REFERENCE_BUDGET, 2);
    assert_eq!(
        MAX_CONCURRENT_TOURNAMENT_WEBGL_CANVASES,
        WORKBENCH_PANE_WEBGL_REFERENCE_BUDGET
    );

    let preamble = r#"
    const LazyStage = React.lazy(() => import('./Stage'));
    const hasGl = typeof window !== 'undefined' && typeof WebGLRenderingContext !== 'undefined';
    useEffect(() => {
      canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
      return () => {
        geometry.dispose();
        material.dispose();
        texture.dispose();
        renderer.dispose();
      };
    }, []);
    const css = `@media print { canvas { display: none; } .poster-fallback { display: block; } }`;
    "#;

    let shared_view = format!(
        r#"
        {preamble}
        export const MultiView = () => (
          <Suspense fallback={{<div/>}}>
            <Canvas dpr={{[1, 2]}}>
              <View /><View /><View /><View.Port />
            </Canvas>
            <Canvas dpr={{[1, 2]}} />
            <Canvas dpr={{[1, 2]}} />
          </Suspense>
        );
        "#
    );
    let rep_shared = validate_3d_shader_source(&shared_view);
    assert!(rep_shared.passed, "violations={:?}", rep_shared.violations);
    assert!(rep_shared.uses_single_shared_context);

    let virtualized = format!(
        r#"
        {preamble}
        const obs = new IntersectionObserver(() => {{}});
        export const Cards = () => (
          <Suspense fallback={{<div/>}}>
            <Canvas dpr={{[1, 2]}} />
            <Canvas dpr={{[1, 2]}} />
            <Canvas dpr={{[1, 2]}} />
          </Suspense>
        );
        "#
    );
    let rep_virt = validate_3d_shader_source(&virtualized);
    assert!(rep_virt.passed, "violations={:?}", rep_virt.violations);
    assert!(rep_virt.uses_viewport_virtualization);

    let unvirtualized = format!(
        r#"
        {preamble}
        export const TooMany = () => (
          <Suspense fallback={{<div/>}}>
            <Canvas dpr={{[1, 2]}} />
            <Canvas dpr={{[1, 2]}} />
            <Canvas dpr={{[1, 2]}} />
          </Suspense>
        );
        "#
    );
    let rep_fail = validate_3d_shader_source(&unvirtualized);
    assert!(!rep_fail.passed);
    assert!(rep_fail
        .violations
        .iter()
        .any(|v| v.code == "WEBGL_CONCURRENT_CANVAS_CAP_EXCEEDED"));
}

#[tokio::test]
async fn detect_3d_classifies_2d_webgl_inline_and_3d_http_preview_deterministically() {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, ed_tok, _vw_tok) = setup_daemon(&tmp);
    let (project_id, _) = create_project(&router, &ed_tok, &tmp).await;

    let (st_2d, body_2d) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-2d/detect-3d"),
        Some(&ed_tok),
        Some(json!({ "html": "<main><h1>Static Form</h1><button>Submit</button></main>" })),
    )
    .await;
    assert_eq!(st_2d, StatusCode::OK, "body={body_2d}");
    assert_eq!(body_2d["has3dFx"], json!(false));
    assert_eq!(body_2d["requiresLocalHttp"], json!(false));
    assert_eq!(body_2d["modeHint"], json!("inline-2d"));

    let (st_inline, body_inline) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-gl/detect-3d"),
        Some(&ed_tok),
        Some(json!({
            "html": "<canvas id='c'></canvas><script>const gl = c.getContext('webgl2'); const f = 'void main(){ gl_FragColor = vec4(1.0); }';</script>"
        })),
    )
    .await;
    assert_eq!(st_inline, StatusCode::OK, "body={body_inline}");
    assert_eq!(body_inline["has3dFx"], json!(true));
    assert_eq!(body_inline["requiresLocalHttp"], json!(false));
    assert_eq!(body_inline["modeHint"], json!("webgl-inline"));

    let (st_http, body_http) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-3d/detect-3d"),
        Some(&ed_tok),
        Some(json!({
            "html": "<script type='module'>import * as THREE from 'three'; fetch('./scene.json');</script>",
            "files": ["public/hero.glb", "wasm/physics.wasm"]
        })),
    )
    .await;
    assert_eq!(st_http, StatusCode::OK, "body={body_http}");
    assert_eq!(body_http["has3dFx"], json!(true));
    assert_eq!(body_http["requiresLocalHttp"], json!(true));
    assert_eq!(body_http["modeHint"], json!("3d-http-preview"));
}

#[tokio::test]
async fn live_preview_enforces_auth_ssrf_and_prohibited_ports_and_supports_reuse_and_ttl() {
    let tmp = TempDir::new().expect("tempdir");
    let (state, router, ed_tok, vw_tok) = setup_daemon(&tmp);
    let (project_id, _) = create_project(&router, &ed_tok, &tmp).await;

    // 1. Auth & RBAC enforcement
    let (st_unauth, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        None,
        Some(json!({ "html": "<main>Hi</main>" })),
    )
    .await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    let (st_viewer, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        Some(&vw_tok),
        Some(json!({ "html": "<main>Hi</main>" })),
    )
    .await;
    assert_eq!(st_viewer, StatusCode::FORBIDDEN);

    // 2. Missing both html and externalTargetUrl -> 400
    let (st_missing, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        Some(&ed_tok),
        Some(json!({})),
    )
    .await;
    assert_eq!(st_missing, StatusCode::BAD_REQUEST);

    // 3. SSRF targets & all prohibited ports rejected
    for bad_url in [
        "https://example.com:443/app",
        "http://169.254.169.254:80/latest/meta-data",
        "http://192.168.1.10:5173",
        "http://[::1]:5173",
        "http://user:pass@127.0.0.1:5173",
        "file:///etc/passwd",
        "http://localhost",
        "http://127.0.0.1:4170", // daemon self-port
    ] {
        let (st_ssrf, body_ssrf) = send_json(
            &router,
            "POST",
            &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
            Some(&ed_tok),
            Some(json!({ "externalTargetUrl": bad_url })),
        )
        .await;
        assert_eq!(
            st_ssrf,
            StatusCode::BAD_REQUEST,
            "expected 400 for SSRF '{bad_url}', got {body_ssrf}"
        );
    }

    for &port in PROHIBITED_LIVE_PREVIEW_PORTS {
        let (st_port, body_port) = send_json(
            &router,
            "POST",
            &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
            Some(&ed_tok),
            Some(json!({ "externalTargetUrl": format!("http://127.0.0.1:{port}/") })),
        )
        .await;
        assert_eq!(
            st_port,
            StatusCode::BAD_REQUEST,
            "expected 400 for prohibited port {port}, got {body_port}"
        );
    }

    // 4. Inline HTML start + session reuse + Fiber inspector injection + stop + 30-min TTL cleanup
    let (st_start1, start1) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        Some(&ed_tok),
        Some(json!({
            "html": "<!doctype html><html><body><canvas id='gl'></canvas><script>gl.getContext('webgl2');</script></body></html>"
        })),
    )
    .await;
    assert_eq!(st_start1, StatusCode::OK, "start1={start1}");
    let sid1 = start1["sessionId"].as_str().unwrap().to_string();
    let sec1 = start1["bridgeSecret"].as_str().unwrap().to_string();
    assert_eq!(sid1.len(), 32);
    assert_eq!(sec1.len(), 32);
    assert_eq!(
        start1["previewUrl"],
        json!(format!("/api/v1/live-preview/{sid1}/"))
    );
    assert_eq!(start1["has3dFx"], json!(true));

    // Reuse same (project_id, screen_id)
    let (st_start2, start2) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        Some(&ed_tok),
        Some(json!({
            "html": "<!doctype html><html><head><title>Stage</title></head><body><div id='updated'>Updated Stage</div></body></html>"
        })),
    )
    .await;
    assert_eq!(st_start2, StatusCode::OK);
    assert_eq!(start2["sessionId"], json!(sid1));
    assert_eq!(start2["bridgeSecret"], json!(sec1));
    assert_eq!(
        start2["previewUrl"],
        json!(format!("/api/v1/live-preview/{sid1}/"))
    );

    // Serve HTML with injected Fiber inspector, <base href>, strict postMessage origin & loopback CSP
    let (st_get, hdrs_get, body_get) =
        send_get_raw(&router, &format!("/api/v1/live-preview/{sid1}/")).await;
    assert_eq!(st_get, StatusCode::OK);
    assert!(hdrs_get.get("x-frame-options").is_none());
    let csp = hdrs_get
        .get("content-security-policy")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(csp.contains("frame-ancestors 'self' http://127.0.0.1:* http://localhost:*"));
    assert!(body_get.contains("Updated Stage"));
    assert!(body_get.contains(&format!("<base href=\"/api/v1/live-preview/{sid1}/\">")));
    assert!(body_get.contains("COWOK_REACT_FIBER_SELECT"));
    assert!(body_get.contains(&sec1));
    assert!(!body_get.contains("postMessage(msg,'*')"));
    assert!(!body_get.contains("postMessage(msg, '*')"));

    // 30-min idle TTL purges expired sessions
    let future_ms = Utc::now().timestamp_millis() + LIVE_PREVIEW_IDLE_TTL_MS + 10_000;
    let purged = state
        .live_preview_sessions
        .purge_expired_at(future_ms)
        .await;
    assert_eq!(purged, 1);

    let (st_expired, _, _) = send_get_raw(&router, &format!("/api/v1/live-preview/{sid1}")).await;
    assert_eq!(st_expired, StatusCode::NOT_FOUND);

    // Re-start and stop cleanly
    let (st_start3, start3) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/start"),
        Some(&ed_tok),
        Some(json!({ "html": "<main>Restarted</main>" })),
    )
    .await;
    assert_eq!(st_start3, StatusCode::OK);
    let sid3 = start3["sessionId"].as_str().unwrap().to_string();

    let (st_stop, stop_body) = send_json(
        &router,
        "DELETE",
        &format!("/api/v1/projects/{project_id}/screens/scr-1/live-preview/stop"),
        Some(&ed_tok),
        None,
    )
    .await;
    assert_eq!(st_stop, StatusCode::OK);
    assert_eq!(stop_body["stopped"], json!(true));
    assert_eq!(stop_body["sessionId"], json!(sid3));

    let (st_after_stop, _, _) =
        send_get_raw(&router, &format!("/api/v1/live-preview/{sid3}")).await;
    assert_eq!(st_after_stop, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn live_preview_reverse_proxies_design_loop_target_strips_xfo_and_blocks_traversal() {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, ed_tok, _vw_tok) = setup_daemon(&tmp);
    let (project_id, project_ws) = create_project(&router, &ed_tok, &tmp).await;

    // Spin up a mock localhost dev server on an ephemeral non-prohibited loopback port
    let bound = loop {
        let candidate = bind_zero_collision_listener(None).expect("bind mock target");
        if !PROHIBITED_LIVE_PREVIEW_PORTS.contains(&candidate.port()) && candidate.port() != 4170 {
            break candidate;
        }
    };
    let target_port = bound.port();
    let target_addr = SocketAddr::from(([127, 0, 0, 1], target_port));
    let tokio_listener = bound.into_tokio_listener().expect("tokio listener");

    let upstream_app = Router::new()
        .route(
            "/",
            get(|| async {
                let mut resp = (
                    StatusCode::OK,
                    "<!doctype html><html><body><div id='hero'>Proxied 3D</div></body></html>",
                )
                    .into_response();
                resp.headers_mut().insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("text/html; charset=utf-8"),
                );
                resp.headers_mut()
                    .insert("x-frame-options", HeaderValue::from_static("DENY"));
                resp.headers_mut().insert(
                    "content-security-policy",
                    HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'"),
                );
                resp
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                let mut resp = (StatusCode::OK, "export const scene = 'ready';").into_response();
                resp.headers_mut().insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/javascript; charset=utf-8"),
                );
                resp
            }),
        );

    let (tx_down, rx_down) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(tokio_listener, upstream_app)
            .with_graceful_shutdown(async {
                let _ = rx_down.await;
            })
            .await;
    });

    // Write optional .design-loop.json inside project workspace_root
    std::fs::create_dir_all(&project_ws).expect("ensure project_ws");
    std::fs::write(
        project_ws.join(".design-loop.json"),
        serde_json::to_string(&json!({
            "externalTargetUrl": format!("http://{target_addr}"),
            "entryPath": "/"
        }))
        .unwrap(),
    )
    .expect("write .design-loop.json");

    // Start without explicit html/externalTargetUrl -> picks up .design-loop.json
    let (st_start, start_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-proxy/live-preview/start"),
        Some(&ed_tok),
        Some(json!({})),
    )
    .await;
    assert_eq!(st_start, StatusCode::OK, "start_body={start_body}");
    let sid = start_body["sessionId"].as_str().unwrap().to_string();
    let bridge_secret = start_body["bridgeSecret"].as_str().unwrap().to_string();
    assert_eq!(
        start_body["previewUrl"],
        json!(format!("/api/v1/live-preview/{sid}/"))
    );

    // GET proxied HTML root (with trailing slash): X-Frame-Options stripped, CSP frame-ancestors relaxed, <base> + inspector injected
    let (st_root, hdrs_root, html_root) =
        send_get_raw(&router, &format!("/api/v1/live-preview/{sid}/")).await;
    assert_eq!(st_root, StatusCode::OK);
    assert!(hdrs_root.get("x-frame-options").is_none());
    let csp = hdrs_root
        .get("content-security-policy")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(csp.contains("default-src 'self'"));
    assert!(csp.contains("frame-ancestors 'self' http://127.0.0.1:* http://localhost:*"));
    assert!(!csp.contains("frame-ancestors 'none'"));
    assert!(html_root.contains("Proxied 3D"));
    assert!(html_root.contains(&format!("<base href=\"/api/v1/live-preview/{sid}/\">")));
    assert!(html_root.contains("COWOK_REACT_FIBER_SELECT"));
    assert!(html_root.contains(&bridge_secret));
    assert!(!html_root.contains("postMessage(msg,'*')"));
    assert!(!html_root.contains("postMessage(msg, '*')"));

    // GET non-HTML asset subpath: served intact without script injection
    let (st_js, _hdrs_js, js_body) =
        send_get_raw(&router, &format!("/api/v1/live-preview/{sid}/app.js")).await;
    assert_eq!(st_js, StatusCode::OK);
    assert_eq!(js_body, "export const scene = 'ready';");

    // Path traversal blocked
    let (st_trav, _, _) = send_get_raw(
        &router,
        &format!("/api/v1/live-preview/{sid}/..%2fetc/passwd"),
    )
    .await;
    assert_eq!(st_trav, StatusCode::BAD_REQUEST);

    let _ = tx_down.send(());
}

#[tokio::test]
async fn verify_live_handles_missing_browser_cleanly_and_blocks_ssrf_urls() {
    // 1. Direct helper test when Chromium binary is missing: never panics, returns BROWSER_BINARY_MISSING
    let missing_res = verify_live_with_chromium_bin(
        None,
        4170,
        "http://127.0.0.1:4170/api/v1/live-preview/demo".to_string(),
        Some("<main><h1>Hello</h1></main>".to_string()),
        false,
        1280,
        720,
    )
    .await;
    assert_eq!(missing_res.status, "BROWSER_BINARY_MISSING");
    assert_eq!(missing_res.console_error_count, 0);
    assert!(missing_res.poster_png_data_url.is_none());

    // 2. Endpoint SSRF validation on previewUrl (including bypass attempts)
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, ed_tok, _vw_tok) = setup_daemon(&tmp);
    let (project_id, _) = create_project(&router, &ed_tok, &tmp).await;

    for ssrf_url in [
        "http://169.254.169.254:80/latest/meta-data",
        "http://127.0.0.1:pass@169.254.169.254/api/v1/live-preview/x",
        "http://127.0.0.1:6379/?q=/api/v1/live-preview/",
    ] {
        let (st_ssrf, body_ssrf) = send_json(
            &router,
            "POST",
            &format!("/api/v1/projects/{project_id}/screens/scr-verify/verify-live"),
            Some(&ed_tok),
            Some(json!({ "previewUrl": ssrf_url })),
        )
        .await;
        assert_eq!(
            st_ssrf,
            StatusCode::BAD_REQUEST,
            "expected 400 SSRF_TARGET_REJECTED for '{ssrf_url}', got {body_ssrf}"
        );
        assert_eq!(
            body_ssrf["error"]["code"],
            json!("SSRF_TARGET_REJECTED"),
            "unexpected error code for '{ssrf_url}': {body_ssrf}"
        );
    }

    // 3. Full endpoint invocation with inline HTML (returns PASS/FAIL if Chrome installed, or BROWSER_BINARY_MISSING otherwise)
    let (st_verify, verify_body) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-verify/verify-live"),
        Some(&ed_tok),
        Some(json!({
            "html": "<!doctype html><html><body style='margin:0;padding:24px;background:#0f172a;color:#f8fafc;'><h1>Live Stage</h1><p>Verified surface</p></body></html>",
            "viewportWidth": 1280,
            "viewportHeight": 720
        })),
    )
    .await;
    assert_eq!(st_verify, StatusCode::OK, "verify_body={verify_body}");
    if discover_local_chromium_binary().is_some() {
        assert_eq!(verify_body["status"], json!("PASS"), "body={verify_body}");
        assert!(verify_body["shannonEntropy"].as_f64().unwrap_or(0.0) > 0.0);
        assert!(verify_body["posterPngDataUrl"]
            .as_str()
            .is_some_and(|s| s.starts_with("data:image/png;base64,")));
    } else {
        assert_eq!(verify_body["status"], json!("BROWSER_BINARY_MISSING"));
    }
}

#[tokio::test]
async fn verify_live_accepts_own_live_preview_sessions_without_self_port_collision_and_injects_base_href(
) {
    let tmp = TempDir::new().expect("tempdir");
    let (_state, router, ed_tok, _vw_tok) = setup_daemon(&tmp);
    let (project_id, _) = create_project(&router, &ed_tok, &tmp).await;

    // 1. Verify inject_inspector_into_html injects <base href> and zero wildcard postMessage
    let sid_sample = "0123456789abcdef0123456789abcdef";
    let injected = inject_inspector_into_html(
        "<!doctype html><html><head><title>3D</title></head><body><main>Scene</main></body></html>",
        sid_sample,
        "abcdef0123456789abcdef0123456789",
    );
    assert!(injected.contains(&format!(
        "<base href=\"/api/v1/live-preview/{sid_sample}/\">"
    )));
    assert!(!injected.contains("postMessage(msg,'*')"));
    assert!(!injected.contains("postMessage(msg, '*')"));

    // 2. Own live-preview session with inline HTML verified via relative & absolute daemon previewUrl
    let (st_start_inline, start_inline) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-own-inline/live-preview/start"),
        Some(&ed_tok),
        Some(json!({
            "html": "<!doctype html><html><head><title>Inline</title></head><body style='margin:0;padding:24px;background:#0f172a;color:#f8fafc;'><h1>Inline Preview</h1></body></html>"
        })),
    )
    .await;
    assert_eq!(st_start_inline, StatusCode::OK);
    let inline_sid = start_inline["sessionId"].as_str().unwrap().to_string();
    let inline_preview_url = start_inline["previewUrl"].as_str().unwrap().to_string();
    assert_eq!(
        inline_preview_url,
        format!("/api/v1/live-preview/{inline_sid}/")
    );

    let (st_v_inline, body_v_inline) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-own-inline/verify-live"),
        Some(&ed_tok),
        Some(json!({ "previewUrl": inline_preview_url })),
    )
    .await;
    assert_eq!(st_v_inline, StatusCode::OK, "body={body_v_inline}");
    assert_eq!(body_v_inline["previewUrl"], json!(inline_preview_url));
    if discover_local_chromium_binary().is_some() {
        assert_eq!(
            body_v_inline["status"],
            json!("PASS"),
            "body={body_v_inline}"
        );
    } else {
        assert_eq!(body_v_inline["status"], json!("BROWSER_BINARY_MISSING"));
    }

    // Absolute own-daemon previewUrl also passes without self-port rejection
    let abs_own_url = format!("http://127.0.0.1:4170/api/v1/live-preview/{inline_sid}/");
    let (st_v_abs, body_v_abs) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-own-inline/verify-live"),
        Some(&ed_tok),
        Some(json!({ "previewUrl": abs_own_url })),
    )
    .await;
    assert_eq!(st_v_abs, StatusCode::OK, "body={body_v_abs}");
    assert_eq!(body_v_abs["previewUrl"], json!(abs_own_url));

    // 3. Own live-preview session backed by externalTargetUrl verifies cleanly without self-port collision
    let bound = loop {
        let candidate = bind_zero_collision_listener(None).expect("bind mock target");
        if !PROHIBITED_LIVE_PREVIEW_PORTS.contains(&candidate.port()) && candidate.port() != 4170 {
            break candidate;
        }
    };
    let target_addr = SocketAddr::from(([127, 0, 0, 1], bound.port()));
    let tokio_listener = bound.into_tokio_listener().expect("tokio listener");
    let upstream_app = Router::new().route(
        "/",
        get(|| async {
            let mut resp = (
                StatusCode::OK,
                "<!doctype html><html><body style='margin:0;padding:24px;background:#111827;color:#f9fafb;'><h1>External Loopback Stage</h1></body></html>",
            )
                .into_response();
            resp.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            );
            resp
        }),
    );
    let (tx_down, rx_down) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(tokio_listener, upstream_app)
            .with_graceful_shutdown(async {
                let _ = rx_down.await;
            })
            .await;
    });

    let (st_start_ext, start_ext) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-own-ext/live-preview/start"),
        Some(&ed_tok),
        Some(json!({ "externalTargetUrl": format!("http://{target_addr}/") })),
    )
    .await;
    assert_eq!(st_start_ext, StatusCode::OK, "start_ext={start_ext}");
    let ext_preview_url = start_ext["previewUrl"].as_str().unwrap().to_string();

    let (st_v_ext, body_v_ext) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-own-ext/verify-live"),
        Some(&ed_tok),
        Some(json!({ "previewUrl": ext_preview_url, "html": "<div>Stale 2D Editor Buffer</div>" })),
    )
    .await;
    assert_eq!(st_v_ext, StatusCode::OK, "body={body_v_ext}");
    assert_eq!(body_v_ext["previewUrl"], json!(ext_preview_url));
    assert_eq!(
        body_v_ext["has3dFx"],
        json!(true),
        "stale 2D html must not override externalTargetUrl has3dFx"
    );
    if discover_local_chromium_binary().is_some() {
        assert_eq!(body_v_ext["status"], json!("PASS"), "body={body_v_ext}");
    } else {
        assert_eq!(body_v_ext["status"], json!("BROWSER_BINARY_MISSING"));
    }

    let _ = tx_down.send(());
}

#[tokio::test]
async fn p1_a10_verify_live_422_missing_target_and_port_zero_self_url_guard() {
    let tmp = TempDir::new().expect("tmp");
    let db_path = tmp.path().join(".cowok-design/p1-a10.sqlite3");
    let pool = SqlitePool::open_wal(SqliteWalConfig::new(&db_path, tmp.path())).expect("wal");
    let reg = Arc::new(SpecRegistry::new(pool));
    // Intentionally construct DaemonAppState with port = 0 to test effective_daemon_port fallback!
    let state = Arc::new(DaemonAppState::new(reg.clone(), "127.0.0.1".into(), 0));
    let ed_tok = format!("sess-p1a10-{}", Uuid::new_v4());
    state.auth.insert_session(
        ed_tok.clone(),
        FlowPrincipal {
            tenant_id: "tenant-p1a10".into(),
            user_id: "editor-p1a10".into(),
            role: "editor".into(),
        },
        Utc::now().timestamp() + 3600,
    );
    let project_id = Uuid::new_v4().to_string();
    let now_ms = Utc::now().timestamp_millis();
    {
        let conn = reg.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-p1a10', 'proj-p1a10', 'P1-A10', ?2, '', 'ACTIVE', ?3, ?3)",
            rusqlite::params![project_id, tmp.path().to_string_lossy().as_ref(), now_ms],
        )
        .unwrap();
    }
    let router = build_router((*state).clone());

    // 1. Missing both html and previewUrl returns 422 Unprocessable Entity
    let (st_empty, _) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-empty/verify-live"),
        Some(&ed_tok),
        Some(json!({})),
    )
    .await;
    assert_eq!(st_empty, StatusCode::UNPROCESSABLE_ENTITY);

    // 2. Self-URL targeting daemon port from Host header (4170) is blocked even when state.port == 0
    let (st_self, body_self) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-loop/live-preview/start"),
        Some(&ed_tok),
        Some(json!({ "externalTargetUrl": "http://127.0.0.1:4170/api/v1/live-preview/0123456789abcdef0123456789abcdef/" })),
    )
    .await;
    assert_eq!(
        st_self,
        StatusCode::BAD_REQUEST,
        "self-URL loop must be rejected: {body_self}"
    );
    assert_eq!(body_self["error"]["code"], json!("SSRF_TARGET_REJECTED"));
}

#[tokio::test]
async fn r3_live_preview_null_origin_cors_allows_null_and_blocks_evil_origin() {
    let tmp = TempDir::new().expect("tmp");
    let (state, router, ed_tok, _) = setup_daemon(&tmp);
    let project_id = Uuid::new_v4().to_string();
    {
        let conn = state.registry.pool().connection().unwrap();
        conn.execute(
            "INSERT INTO projects (id, tenant_id, slug, name, workspace_root, product_brief, status, created_at, updated_at)
             VALUES (?1, 'tenant-178', 'proj-null-cors', 'Null CORS', ?2, '', 'ACTIVE', ?3, ?3)",
            rusqlite::params![project_id, tmp.path().to_string_lossy().as_ref(), Utc::now().timestamp_millis()],
        )
        .unwrap();
    }

    // 1. Inline HTML live preview session
    let (st_inline, start_inline) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-inline/live-preview/start"),
        Some(&ed_tok),
        Some(json!({ "html": "<!DOCTYPE html><html><body><script type=\"module\">console.log(1)</script></body></html>" })),
    )
    .await;
    assert_eq!(st_inline, StatusCode::OK, "start_inline={start_inline}");
    let inline_url = start_inline["previewUrl"].as_str().unwrap();
    let inline_path = inline_url
        .strip_prefix("http://127.0.0.1:4170")
        .unwrap_or(inline_url);

    // 2. Upstream proxy live preview session (with upstream sending wildcard ACAO to verify stripping!)
    let bound = loop {
        let candidate = bind_zero_collision_listener(None).expect("bind mock target");
        if !PROHIBITED_LIVE_PREVIEW_PORTS.contains(&candidate.port()) && candidate.port() != 4170 {
            break candidate;
        }
    };
    let addr = SocketAddr::from(([127, 0, 0, 1], bound.port()));
    let listener = bound.into_tokio_listener().expect("tokio listener");
    let upstream = Router::new().route(
        "/",
        get(|| async {
            (
                StatusCode::OK,
                [
                    (
                        header::CONTENT_TYPE,
                        HeaderValue::from_static("text/html; charset=utf-8"),
                    ),
                    (
                        header::ACCESS_CONTROL_ALLOW_ORIGIN,
                        HeaderValue::from_static("*"),
                    ),
                ],
                "<!DOCTYPE html><html><body><canvas id=\"c\"></canvas></body></html>",
            )
        }),
    );
    let (tx_down, rx_down) = tokio::sync::oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, upstream)
            .with_graceful_shutdown(async move {
                let _ = rx_down.await;
            })
            .await;
    });

    let (st_ext, start_ext) = send_json(
        &router,
        "POST",
        &format!("/api/v1/projects/{project_id}/screens/scr-ext/live-preview/start"),
        Some(&ed_tok),
        Some(json!({ "externalTargetUrl": format!("http://{addr}/") })),
    )
    .await;
    assert_eq!(st_ext, StatusCode::OK, "start_ext={start_ext}");
    let ext_url = start_ext["previewUrl"].as_str().unwrap();
    let ext_path = ext_url
        .strip_prefix("http://127.0.0.1:4170")
        .unwrap_or(ext_url);

    for path in [inline_path, ext_path] {
        // Origin: null -> Access-Control-Allow-Origin: null + Vary: Origin (never credentials or *)
        let req_null = Request::builder()
            .method("GET")
            .uri(path)
            .header("host", "127.0.0.1:4170")
            .header("origin", "null")
            .body(Body::empty())
            .unwrap();
        let resp_null = router.clone().oneshot(req_null).await.unwrap();
        assert_eq!(resp_null.status(), StatusCode::OK);
        assert_eq!(
            resp_null
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|v| v.to_str().ok()),
            Some("null"),
            "Origin: null must get ACAO: null on {path}"
        );
        assert_eq!(
            resp_null
                .headers()
                .get(header::VARY)
                .and_then(|v| v.to_str().ok()),
            Some("Origin"),
            "Origin: null must set Vary: Origin on {path}"
        );
        assert!(resp_null
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
            .is_none());

        // Origin: https://evil.example -> must be rejected and NOT receive Access-Control-Allow-Origin
        let req_evil = Request::builder()
            .method("GET")
            .uri(path)
            .header("host", "127.0.0.1:4170")
            .header("origin", "https://evil.example")
            .body(Body::empty())
            .unwrap();
        let resp_evil = router.clone().oneshot(req_evil).await.unwrap();
        assert_eq!(resp_evil.status(), StatusCode::FORBIDDEN);
        assert!(
            resp_evil
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_none(),
            "evil origin must NOT receive ACAO on {path}"
        );
    }

    // Origin: null on non-preview API routes must still be rejected with 403
    let req_api_null = Request::builder()
        .method("GET")
        .uri("/api/v1/support/tickets")
        .header("host", "127.0.0.1:4170")
        .header("origin", "null")
        .body(Body::empty())
        .unwrap();
    let resp_api_null = router.clone().oneshot(req_api_null).await.unwrap();
    assert_eq!(resp_api_null.status(), StatusCode::FORBIDDEN);

    let _ = tx_down.send(());
}
