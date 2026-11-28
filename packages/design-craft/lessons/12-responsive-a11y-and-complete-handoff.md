# Lesson 12 — Đa Thiết bị (`390px..1440px`), Accessibility & Bộ Spec Bàn giao Bước 6

## 1. Quy tắc Responsive Thực chất (`0px Horizontal Overflow`)
- Mọi trang Web & App đều phải tự co giãn mượt từ `1440px` (3 cột / Bento / Sidebar) → `768px` → **`390px` Mobile (`1 cột`, không thanh cuộn ngang `scrollWidth <= clientWidth`)**.
- Các thanh Topbar nhiều nút hành động **bắt buộc cho phép `flex-wrap: wrap`** hoặc gom vào menu gọn trên `< 900px`; các card xoay/chồng lấn trên Desktop phải duỗi thẳng trên Mobile để không đè chạm nhầm.

## 2. Accessibility (WCAG 2.2 AA) & Ngôn ngữ Người dùng Sạch Jargon
- Nút icon thuần phải có `aria-label`; mọi nút tương tác tối thiểu `44x44px` trên cảm ứng; thứ tự Tab hợp lý và hỗ trợ `Esc` để đóng Modal/Drawer.
- **Tuyệt đối không rò rỉ từ khóa kỹ thuật nội bộ** (như `OKLCH`, `WCAG`, `SSOT`, `CRDT`, `BYOS`, `--bg-surface`, `TODO`) vào nhãn hiển thị của sản phẩm người dùng cuối.

## 3. Bộ Spec Bàn giao Bước 6 Cuối cùng (`No Empty Stubs`)
Chỉ ở **Bước 6 (sau khi đã duyệt V1)**, hệ thống mới tổng hợp **Hợp đồng dữ liệu FE (`fe-data-contract.ts`)** cùng trọn bộ 10+ tài liệu không rỗng xuất ra cho Dev/Coding Agent dựng code chạy thật:
- `01_PRODUCT_BRIEF.md`, `02_BRAND_IDENTITY.md`, `03_USERFLOW_E2E.md` + `userflow.dag.json`, `UX_PATTERNS.md`, `05_SCREEN_SPECS.md` + `screens/SCR-*.{html,tsx}`, `07_COMPONENT_REGISTRY.md` + `icon-manifest.json`, `08_INTERACTION_STATES.md`, `06_FE_DATA_CONTRACT.ts`, `09_DECISION_LOG_AND_QA.md`, `DESIGN_TOKENS.{css,json}`, `flow.e2e.spec.ts` (đa trang).
