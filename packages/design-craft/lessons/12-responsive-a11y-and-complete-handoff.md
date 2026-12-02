---
name: 12-responsive-a11y-and-complete-handoff
version: 1.0.0
description: Zero-horizontal-overflow responsive breakpoints (390px to 1440px), accessibility, and handoff checks.
stage_affinity: phase-4
token_cost_estimate: 420
user_guide_visible: true
---

# Lesson 12 — Đa Thiết bị (`390px..1440px`), Accessibility & Bộ Spec Bàn giao Bước 6

## 1. Quy tắc Responsive Thực chất (`0px Horizontal Overflow`)
- Mọi trang Web & App đều phải tự co giãn mượt từ `1440px` (3 cột / Bento / Sidebar) → `768px` → **`390px` Mobile (`1 cột`, không thanh cuộn ngang `scrollWidth <= clientWidth`)**.
- Các thanh Topbar nhiều nút hành động **bắt buộc cho phép `flex-wrap: wrap`** hoặc gom vào menu gọn trên `< 900px`; các card xoay/chồng lấn trên Desktop phải duỗi thẳng trên Mobile để không đè chạm nhầm.

## 2. Accessibility (WCAG 2.2 AA) & Ngôn ngữ Người dùng Sạch Jargon
- Nút icon thuần phải có `aria-label`; mọi nút tương tác tối thiểu `44x44px` trên cảm ứng; thứ tự Tab hợp lý và hỗ trợ `Esc` để đóng Modal/Drawer.
- **Tuyệt đối không rò rỉ từ khóa kỹ thuật nội bộ** (như `OKLCH`, `WCAG`, `SSOT`, `CRDT`, `BYOS`, `--bg-surface`, `TODO`) vào nhãn hiển thị của sản phẩm người dùng cuối.

## 3. Bộ Spec Bàn giao Bước 6 Cuối cùng (`No Empty Stubs`)
Chỉ ở **Bước 6 (sau khi đã duyệt V1)**, hệ thống mới tổng hợp **Hợp đồng dữ liệu FE (`fe-data-contract.ts`)** cùng trọn bộ 10+ tài liệu không rỗng xuất ra cho Dev/Coding Agent dựng code chạy thật:
- `01_PRODUCT_BRIEF.md`, `02_BRAND_IDENTITY.md`, `03_UX_FLOW.md` + `userflow.dag.json`, `04_DESIGN_TOKENS.md` + `DESIGN_TOKENS.{css,json}`, `05_SCREEN_SPECS.md` + `screens/SCR-*.{html,tsx}`, `06_DATA_CONTRACT.md` + `fe-data-contract.ts`, `07_COMPONENT_REGISTRY.md` + `icon-manifest.json`, `08_INTERACTION_STATES.md`, `09_QA_ACCEPTANCE.md`, `flow.e2e.spec.ts` (đa trang).
## 4. Checklist Đóng Gói Cuối (`R39–R45`)
- Chạy **Visual QC 2 lớp (`R39–R45`)** trước khi xuất bản HTML bundle (cổng xuất bản sẽ chặn `409 QC_GATE_UNSCANNED_BLOCKED` nếu chưa quét).
- Nghiệm thu trực quan đủ 4 ảnh chuẩn: Desktop `1440px` (toàn cảnh + Footer kiểm `R39/R40`), Mobile `390px` (1 cột, zero scroll ngang), cùng font PPTX `>= 10pt` và khung SVG không tràn `R44` đối với Presentation Deck.
