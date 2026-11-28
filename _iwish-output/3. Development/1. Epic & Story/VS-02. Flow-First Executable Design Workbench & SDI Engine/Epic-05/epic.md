---
type: I-Wish Epic
id: "Epic-05"
title: "Epic 05: Option 5 2D Storyboard, Cognitive Sketch-to-Polish, Shared lol_html & 3-Tier Auto Flow DAG"
status: completed
track: "Stream-2"
wave: 3
provides: ["Option 5 2D Storyboard", "Entry-First Live HTML Stage", "Per-Node ChangeProposal & cowok-design-diff", "Turn Snapshots & Real GitHub PR Pipeline", "Cognitive Sketch-to-Polish (sketch-paper -> Brand Swap)", "Shared lol_html + reconcile_ff_ids Surgical Editing", "3-Tier Simulate-User & FMEA Auto Flow DAG"]
consumes: ["Epic 02", "Epic 04", "Epic 06", "Epic 09"]
links_to:
  - "file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md"
  - "file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.5.%20architecture.md"
  - "file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.2.%20database-spec.md"
---

# Epic 05: Option 5 2D Storyboard, Entry-First Live HTML, Per-Node Proposals & Real GitHub PR

## 1. Overview / Executive Summary
- **Value Stream:** `VS-02. Flow-First Executable Design Workbench & SDI Engine`
- **Execution Stream:** `Stream-2` (Wave 3)
- **FR Covered:**
  - [FR-04: Natural-Language Change Request & Structured Design Intent (SDI)](file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md)
  - [FR-05: Visual Clarification Variants on High Ambiguity](file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md)
  - [FR-07: Sandboxed ChangeProposal Diff & Automated Validation Gate](file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md)
  - [FR-08: One-Click Apply, Reject & Project Version History / Revert](file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md)
  - [FR-09: Runnable Source Export (Full Repo ZIP & GitHub PR)](file:///Users/hatrang20061988/Desktop/AI%20Project/uxui-os/_iwish-output/2.%20Product%20Planning/2.1.%20product-brief-or-prd.md)
- **Provides:** `DesignIntentV1 Compiler`, `Visual Clarification 2-3 Options`, `ChangeProposal Diff Gate`, `VersionSnapshot Revert & Repo Exporter`
- **Consumes:** `Epic 02` (Multi-Portal Workspace Context Slicer & AST Jail), `Epic 04` (`FlowNode`, `SandboxedLivePreview`, `ElementComment`)

Epic 05 xây dựng hệ thống chuyển hóa ngôn ngữ tự nhiên thành ý định thiết kế có cấu trúc (Structured Design Intent - SDI), cơ chế sinh phương án trực quan làm rõ khi độ mơ hồ cao (`ambiguityScore >= 0.45`), và cổng kiểm duyệt thay đổi mã nguồn an toàn (`ChangeProposal Diff & Validation Gate`). Người dùng có thể xem trước khác biệt trực quan, kiểm tra chất lượng tự động, phê duyệt hoặc từ chối bằng 1 click, theo dõi dòng thời gian phiên bản (`VersionSnapshot`), khôi phục trạng thái và xuất bản mã nguồn chạy độc lập (Full Repo ZIP & GitHub PR).

## 2. Goals / Business Value
1. **Chuyển Hóa Yêu Cầu Tự Nhiên Thành Ý Định Thiết Kế Có Cấu Trúc (SDI Transformation):** Mọi chỉ thị từ người dùng hoặc bình luận neo trên canvas đều được phân tích thành đối tượng `DesignIntentV1` chuẩn hóa (`intentType`, `targetScope`, `requestedChanges`, `constraints`, `ambiguityScore`, `riskScore`), loại bỏ rủi ro hallucination và hiểu sai ngữ cảnh.
2. **Loại Bỏ Đoán Mò Nhờ Visual Clarification Variants:** Khi `ambiguityScore >= 0.45`, hệ thống không tự tiện can thiệp mã nguồn mà tự động đề xuất 2–3 phương án trực quan (Visual Clarification Options) kèm phân tích ưu/nhược điểm để người dùng chọn giải pháp tối ưu.
3. **Kiểm Soát Rủi Ro Bằng Sandboxed ChangeProposal Gate:** Toàn bộ sửa đổi mã nguồn được đóng gói thành `ChangeProposal` cô lập. Chỉ khi vượt qua toàn bộ các cổng kiểm tra tự động (AST Constraint, Lint, Typecheck, Build, Fixture Check) thì mới kích hoạt nút Apply.
4. **An Toàn Tuyệt Đối Với VersionSnapshot & 1-Click Revert:** Lưu trữ chuỗi lịch sử phiên bản bất biến gắn liền với cơ sở dữ liệu SQLite WAL, cho phép hoàn tác (`Revert`) về bất kỳ mốc ổn định nào trong tích tắc.
5. **Tự Do Xuất Bản Mã Nguồn (Runnable Source Export):** Cung cấp khả năng xuất toàn bộ dự án ra file ZIP hoàn chỉnh có thể chạy ngay với `pnpm install && pnpm build` hoặc mở Pull Request trực tiếp lên kho lưu trữ GitHub của người dùng.

## 3. Scope / Scope Boundaries

### In-Scope
- **Trình biên dịch Structured Design Intent (SDI):**
  - Schema `DesignIntentV1` (`intentType`, `targetScope`, `requestedChanges`, `constraints`, `ambiguityScore`, `riskScore`).
  - Bộ tính điểm mơ hồ `ambiguityScore` và đánh giá rủi ro `riskScore`.
  - Cơ chế sinh 2–3 biến thể trực quan (`Visual Clarification Options`) khi `ambiguityScore >= 0.45`.
- **Sandboxed ChangeProposal Diff & Validation Gate:**
  - Cấu trúc `ChangeProposal` với bản tóm tắt file thay đổi (`fileDiffs`), lý do thiết kế (`rationale`) và trạng thái các cổng kiểm tra (`validationSummary`).
  - Giao diện xem khác biệt trực quan (Side-by-Side hoặc Unified Diff viewer) trên Workbench Inspector.
  - Cổng kiểm định tự động (`AST Constraint`, `Typecheck`, `Build`, `Fixture Check`) ngăn chặn apply code hỏng.
  - Thao tác 1-Click Apply (áp dụng vào cây mã nguồn chính thức) và 1-Click Reject (hủy bỏ thay đổi an toàn).
- **Lịch Sử Phiên Bản (VersionSnapshot) & Xuất Bản (Export):**
  - Quản lý danh sách `VersionSnapshot` (`id`, `projectId`, `snapshotHash`, `description`, `createdAt`, `author`).
  - Cơ chế Revert 1-click về snapshot trước đó với sao lưu rollback an toàn.
  - Xuất toàn bộ mã nguồn dự án thành file ZIP độc lập kèm cấu hình build chuẩn và tích hợp đẩy GitHub PR.
- **Cognitive Sketch-to-Polish, Shared `lol_html` & 3-Tier Auto DAG (`Story 05.4`, `05.5`):**
  - Khởi động Day-0 -> `VisualClarificationModal` (`clarifying` lock + 2 Live Direction Switcher Pills) -> `data-stage-skin="sketch-paper"` -> `<16ms` Brand Color Swap + `SteeringChipsBar` + `DesignerTalkOverlay` (`bridge.elementRects`, `window.__jevFast`, `elementFromPoint`, flush `localStorage` -> SQLite, `2-Tier Auto-Apply`), chia sẻ `lol_html + html5ever` từ `presentation-cms` sang `crates/html-forge` (`reconcile_ff_ids`).
  - Bộ tổng hợp `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG (`<=8` happy-path nodes/cluster, `[Show Edge-Case Flows]` lens, 4-SubState pills).

### Out-of-Scope
- Trình biên soạn và trình chiếu Slide 16:9 Dual-Pane CMS cho Marketing & Executive (thuộc phạm vi `Epic 06`).
- Bộ kiểm định thẩm mỹ tự động Headless Chromium 17 quy tắc bố cục & WCAG 2.2 AA (thuộc phạm vi `Epic 07`).
- Triển khai hosting trực tiếp lên hạ tầng đám mây công cộng (Vercel, AWS, Cloudflare) (thuộc phạm vi các Epic nâng cao sau).

## 4. Stories in Epic 05

| Story ID | Title | Status | Risk Tier | Dependencies |
| :--- | :--- | :---: | :---: | :--- |
| **Story 05.1** | Project Launchpad (4-Path), Option 5 Action-Linked 2D Storyboard <-> Entry-First 4-SubState HTML, Shared AppShell, Sample Data Studio & Gap-Driven Discovery (GAP-04, GAP-07..11) | `completed` | `2` | `['04.5']` |
| **Story 05.2** | Per-Node / Batch ChangeProposal, cowok-design-diff (pixelmatch + SSIM + changed_bbox), Designer Talk (T) & Zero-Tailwind Cleanup | `completed` | `3` | `['05.1']` |
| **Story 05.3** | Immutable Turn Snapshots, Conversation Forking, Real GitHub PR, cowok-handoff-manifest.json & 1-Click Open in IDE (GAP-16, GAP-17) | `completed` | `2` | `['05.2']` |
| **Story 05.4** | Cognitive Sketch-to-Polish, Steering Chips, Shared `lol_html` + `reconcile_ff_ids` Surgical Editing & 2-Tier Auto-Apply | `completed` | `3` | `['05.1', '05.2', '06.2', '02.4']` |
| **Story 05.5** | End-to-End `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG | `completed` | `2` | `['05.1', '05.4', '09.2']` |
| **Story 05.6** | Phase 2 Brand & Component Visual Studio, User-Driven Multi-Mode Themes (`light`/`dark`/`warm`/`dim`/custom), Bidirectional Hidden Spec Drawer & FE Data Contract | `backlog` | `3` | `['05.4', '05.5', '02.4']` |

## 5. QA Simulator Guardian Scorecard (7-Row Hybrid Scorecard)

| Axis | Score | Notes |
| :--- | :---: | :--- |
| **1. Functional Correctness** | `9.5/10` | Đáp ứng trọn vẹn `FR-04`, `FR-05`, `FR-07`, `FR-08`, `FR-09` từ PRD |
| **2. Data Integrity & State** | `9.4/10` | Định nghĩa schema chặt chẽ cho `DesignIntentV1`, `ChangeProposal`, `VersionSnapshot` |
| **3. Security & Validation** | `9.6/10` | Sandbox Diff cô lập, AST constraint gate chặn 100% mã độc/vi phạm |
| **4. Performance & Scalability** | `9.5/10` | Đóng gói diff và zip generation hiệu năng cao, không gây nghẽn UI |
| **5. Error Handling & Recovery** | `9.4/10` | Tự động sinh clarification khi mơ hồ, hỗ trợ 1-click atomic rollback |
| **6. Architectural Depth & Leverage** | `9.5/10` | Kế thừa AST jail, surgical patcher và SQLite WAL từ Epic 01-04 |
| **7. UX Empathy** | `9.5/10` | Trải nghiệm trực quan với visual diff, so sánh 2-3 phương án và 1-click revert |
| **TOTAL AVERAGE** | **9.49/10** | **PASSED (>= 8.5/10)** |

### Architectural DNA Check
- [x] **Tracer Bullet?** Yes
- [x] **Deletion Testable?** Yes
- [x] **Interface vs Implementation?** Yes


<!-- BEGIN AUTO-ROADMAP: DO NOT EDIT -->
## 3-Sprint Integrated Development Roadmap (Synchronized Phasing)

> **Mục tiêu**: Tự động hóa phân kỳ và phân bổ tuần tự/song song cho toàn bộ **2 Story Active** trên nền tảng **3 Story Baseline đã `completed`**, loại bỏ chu trình phụ thuộc (No Dependency Cycles) và tuân thủ giới hạn tải tối đa 3 Sprints.

---

### 1. Phân tích Hiện trạng & Chiến lược Phân kỳ Mới (Phasing Rationalization)

- **Baseline Nền tảng (3 Stories `completed` / `cancelled`)**: Đóng vai trò Enabler, cung cấp mock data, schemas và các dịch vụ tiền đề.
- **Phạm vi Active Delta (2 Stories)**: Được phân bổ thành 2 Sprint thực thi kế tiếp.
- **Khả năng Chạy Song Song (Parallel Execution Lanes)**:
  - **Sprint 1**: Tuần tự (Sequential) — `Story-05.4`
  - **Sprint 2**: Tuần tự (Sequential) — `Story-05.5`

---

### 2. Ma trận Cung cấp - Tiêu thụ (Provide-Consume Matrix) & Trạng thái Zod

| Story ID | Trạng thái Thực tế | Provides (Cung cấp) | Consumes (Tiêu thụ) | Zod Schema Status | Ghi chú & Rào chắn |
|---|---|---|---|:---:|---|
| **Story-05.1** | `completed` | **AC-07 (Entry-First Live Shell, IframeKeepAlivePool, Shared AppShell & Non-Tech Sample Data Studio  | consumes_apis: [] | ⚠️ Chưa có (manual types) | Tuân thủ Zero-Trust Category A |
| **Story-05.2** | `completed` | Cung cấp cơ chế duyệt và kiểm soát thay đổi thị giác cho `Story 05.3`, `Epic 10` (Design Tournament) | consumes_apis: [] | ⚠️ Chưa có (manual types) | Tuân thủ Zero-Trust Category A |
| **Story-05.3** | `completed` | Cung cấp tính năng khôi phục trạng thái, xuất bản mã nguồn, mở PR và chuyển giao thiết kế sang IDE c | consumes_apis: [] | ⚠️ Chưa có (manual types) | Tuân thủ Zero-Trust Category A |
| **Story-05.4** | `refactored` | Chức năng Story 05.4: Cognitive Sketch-to-Polish,  | consumes_apis: | ⚠️ Chưa có (manual types) | Tuân thủ Zero-Trust Category A |
| **Story-05.5** | `refactored` | Chức năng Story 05.5: End-to-End /simulate-user (8 | consumes_apis: | ⚠️ Chưa có (manual types) | Tuân thủ Zero-Trust Category A |

---

### 3. Sơ đồ Thực thi DAG 3 Sprint (Phased DAG Execution Roadmap)

```mermaid
flowchart TD
    subgraph S0["Sprint Baseline (Đã Hoàn Thành)"]
        Story_05_1["Story-05.1 (Completed)"]
        Story_05_2["Story-05.2 (Completed)"]
        Story_05_3["Story-05.3 (Completed)"]
    end

    subgraph S1["Sprint 1: Phân kỳ Thực thi"]
        Story_05_4["Story-05.4 (Refactored)<br>Story 05.4: Cognitive Sketch-to-Polish, Steer"]
    end

    subgraph S2["Sprint 2: Phân kỳ Thực thi"]
        Story_05_5["Story-05.5 (Refactored)<br>Story 05.5: End-to-End /simulate-user 8D & /e"]
    end

    E2E_GATE["E2E Platform Gate<br>Zero-Trust Verification"]
    Story_05_1 --> Story_05_4
    Story_05_2 --> Story_05_4
    Story_05_1 --> Story_05_5
    Story_05_4 --> Story_05_5
    Story_05_5 --> E2E_GATE

    classDef completed fill:#dcfce7,stroke:#16a34a,stroke-width:2px;
    classDef refactored fill:#fef3c7,stroke:#d97706,stroke-width:2px;
    classDef backlog fill:#f1f5f9,stroke:#64748b,stroke-width:2px;
    classDef gate fill:#ffe4e6,stroke:#e11d48,stroke-width:2px;
    class E2E_GATE gate;
```

---

### 4. Kế hoạch Chi tiết Từng Sprint (Execution Specifications)

#### Sprint 1: Phân kỳ Tác vụ
- **Mô hình**: Các câu chuyện được phát triển **tuần tự (Sequential)**.
- **Phạm vi thực thi**:
  1. **`Story-05.4`** (refactored): Story 05.4: Cognitive Sketch-to-Polish, Steering Chips, Shared lol_html + reconcile_ff_ids Surgical Editing & 2-Tier Auto-Apply
- **Tiêu chí Hoàn thành (Sprint Done Criteria)**:
  - Toàn bộ Zod schemas và Unit tests cho các story trong sprint vượt qua 100%.
  - Kiểm thử tích hợp (Tracer Bullet) giữa các story song song không xảy ra tranh chấp dữ liệu (Race Condition).

#### Sprint 2: Phân kỳ Tác vụ
- **Mô hình**: Các câu chuyện được phát triển **tuần tự (Sequential)**.
- **Phạm vi thực thi**:
  1. **`Story-05.5`** (refactored): Story 05.5: End-to-End /simulate-user (8D) & /edge-case-guardian (FMEA) -> 3-Tier Interactive Flow DAG
- **Tiêu chí Hoàn thành (Sprint Done Criteria)**:
  - Toàn bộ Zod schemas và Unit tests cho các story trong sprint vượt qua 100%.
  - Kiểm thử tích hợp (Tracer Bullet) giữa các story song song không xảy ra tranh chấp dữ liệu (Race Condition).

<!-- END AUTO-ROADMAP -->

| Story ID | Title | Dependencies | Status |
| :--- | :--- | :--- | :--- |
| [Story-05.1](./Story-05.1/story.md) | Project Launchpad (4-Path), Option 5 Action-Linked 2D Storyboard <-> Entry-First 4-SubState HTML, Shared AppShell, Sample Data Studio & Gap-Driven Discovery (GAP-04, GAP-07..11) | 04.5 | completed |
| [Story-05.2](./Story-05.2/story.md) | Per-Node / Batch ChangeProposal, cowok-design-diff (pixelmatch + SSIM + changed_bbox), Designer Talk (T) & Zero-Tailwind Cleanup | 05.1 | completed |
| [Story-05.3](./Story-05.3/story.md) | Immutable Turn Snapshots, Conversation Forking, Real GitHub PR, cowok-handoff-manifest.json & 1-Click Open in IDE (GAP-16, GAP-17) | 05.2 | completed |
| [Story-05.4](./Story-05.4/story.md) | Cognitive Sketch-to-Polish, Steering Chips, Shared `lol_html` + `reconcile_ff_ids` Surgical Editing & 2-Tier Auto-Apply | 05.1, 05.2, 06.2, 02.4 | completed |
| [Story-05.5](./Story-05.5/story.md) | End-to-End `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG | 05.1, 05.4, 09.2 | completed |
| [Story-05.6](./Story-05.6/story.md) | Phase 2 Brand & Component Visual Studio, User-Driven Multi-Mode Themes, `[5.26] StudioDrawerShell`, Bidirectional Hidden Spec Drawer & FE Data Contract | 05.4, 05.5, 02.4 | completed |

## Layer Documents & Retrospective
- [Layer-Epic-FE](./layer-epic-fe.md)
- [Layer-Epic-DB](./layer-epic-db.md)
- [Layer-Epic-API](./layer-epic-api.md)
- [Contract Claims](./contract_claims.yaml)
- [Epic 05 Retrospective](./retrospective.md)
| Story ID | Title | Dependencies | Status |
|---|---|---|---|
| [Story-05.1](./Story-05.1/story.md) | Project Launchpad (4-Path), Option 5 Action-Linked 2D Storyboard <-> Entry-First 4-SubState HTML, Shared AppShell, Sample Data Studio & Gap-Driven Discovery (GAP-04, GAP-07..11) | 04.5 | completed |
| [Story-05.2](./Story-05.2/story.md) | Per-Node / Batch ChangeProposal, cowok-design-diff (pixelmatch + SSIM + changed_bbox), Designer Talk (T) & Zero-Tailwind Cleanup | 05.1 | completed |
| [Story-05.3](./Story-05.3/story.md) | Immutable Turn Snapshots, Conversation Forking, Real GitHub PR, cowok-handoff-manifest.json & 1-Click Open in IDE (GAP-16, GAP-17) | 05.2 | completed |
| [Story-05.4](./Story-05.4/story.md) | Cognitive Sketch-to-Polish, Steering Chips, Shared `lol_html` + `reconcile_ff_ids` Surgical Editing & 2-Tier Auto-Apply | 05.1, 05.2, 06.2, 02.4 | completed |
| [Story-05.5](./Story-05.5/story.md) | End-to-End `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG | 05.1, 05.4, 09.2 | completed |
| [Story-05.6](./Story-05.6/story.md) | Phase 2 Brand & Component Visual Studio, User-Driven Multi-Mode Themes, `[5.26] StudioDrawerShell`, Bidirectional Hidden Spec Drawer & FE Data Contract | 05.4, 05.5, 02.4 | completed |
| Story ID | Title | Dependencies | Status |
|---|---|---|---|
| [Story-05.1](./Story-05.1/story.md) | Project Launchpad (4-Path), Option 5 Action-Linked 2D Storyboard <-> Entry-First 4-SubState HTML, Shared AppShell, Sample Data Studio & Gap-Driven Discovery (GAP-04, GAP-07..11) | 04.5 | completed |
| [Story-05.2](./Story-05.2/story.md) | Per-Node / Batch ChangeProposal, cowok-design-diff (pixelmatch + SSIM + changed_bbox), Designer Talk (T) & Zero-Tailwind Cleanup | 05.1 | completed |
| [Story-05.3](./Story-05.3/story.md) | Immutable Turn Snapshots, Conversation Forking, Real GitHub PR, cowok-handoff-manifest.json & 1-Click Open in IDE (GAP-16, GAP-17) | 05.2 | completed |
| [Story-05.4](./Story-05.4/story.md) | Cognitive Sketch-to-Polish, Steering Chips, Shared `lol_html` + `reconcile_ff_ids` Surgical Editing & 2-Tier Auto-Apply | 05.1, 05.2, 06.2, 02.4 | completed |
| [Story-05.5](./Story-05.5/story.md) | End-to-End `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG | 05.1, 05.4, 09.2 | completed |
| [Story-05.6](./Story-05.6/story.md) | Phase 2 Brand & Component Visual Studio, User-Driven Multi-Mode Themes, `[5.26] StudioDrawerShell`, Bidirectional Hidden Spec Drawer & FE Data Contract | 05.4, 05.5, 02.4 | completed |
| Story ID | Title | Dependencies | Status |
|---|---|---|---|
| [Story-05.1](./Story-05.1/story.md) | Project Launchpad (4-Path), Option 5 Action-Linked 2D Storyboard <-> Entry-First 4-SubState HTML, Shared AppShell, Sample Data Studio & Gap-Driven Discovery (GAP-04, GAP-07..11) | 04.5 | completed |
| [Story-05.2](./Story-05.2/story.md) | Per-Node / Batch ChangeProposal, cowok-design-diff (pixelmatch + SSIM + changed_bbox), Designer Talk (T) & Zero-Tailwind Cleanup | 05.1 | completed |
| [Story-05.3](./Story-05.3/story.md) | Immutable Turn Snapshots, Conversation Forking, Real GitHub PR, cowok-handoff-manifest.json & 1-Click Open in IDE (GAP-16, GAP-17) | 05.2 | completed |
| [Story-05.4](./Story-05.4/story.md) | Cognitive Sketch-to-Polish, Steering Chips, Shared `lol_html` + `reconcile_ff_ids` Surgical Editing & 2-Tier Auto-Apply | 05.1, 05.2, 06.2, 02.4 | completed |
| [Story-05.5](./Story-05.5/story.md) | End-to-End `/simulate-user` (8D) & `/edge-case-guardian` (FMEA) -> 3-Tier Interactive Flow DAG | 05.1, 05.4, 09.2 | completed |
| [Story-05.6](./Story-05.6/story.md) | Phase 2 Brand & Component Visual Studio, User-Driven Multi-Mode Themes, `[5.26] StudioDrawerShell`, Bidirectional Hidden Spec Drawer & FE Data Contract | 05.4, 05.5, 02.4 | completed |