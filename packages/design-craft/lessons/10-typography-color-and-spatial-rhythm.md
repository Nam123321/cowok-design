---
name: 10-typography-color-and-spatial-rhythm
version: 1.0.0
description: Expressive multi-role typography pairings, OKLCH color contrast, and balanced spatial rhythm.
stage_affinity: phase-2
token_cost_estimate: 380
user_guide_visible: true
---

# Lesson 10 — Nhịp điệu Chữ, Hệ màu OKLCH & Không gian Cân bằng

## 1. Typography: Ngừng Dùng Một Font Đơn Điệu Cho Mọi Thứ
- Kết hợp tối đa **2–3 vai trò chữ rõ ràng**:
  - *Display / Heading:* Serif biên tập tương phản cao (cho Editorial/Luxury) hoặc Geometric Grotesk sắc sảo (`letter-spacing: -0.025em`) cho SaaS kỹ thuật.
  - *UI Body:* Sans dễ đọc kích thước `14px–16px`, `line-height: 1.5–1.6`, độ rộng đoạn văn dài giới hạn `55ch–72ch`.
  - *Mono / Metrics:* Bắt buộc bật `font-variant-numeric: tabular-nums` cho mọi bảng giá, KPI, đồng hồ, mã định danh.

## 2. Hệ màu OKLCH & Quy tắc 60-30-10
- Định nghĩa bảng màu trong không gian **OKLCH** thành biến CSS (`--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--text-primary`, `--text-secondary`, `--border-default`, `--action-primary`) — tuyệt đối **không trộn giá trị hex tùy tiện** sau khi đã khóa Brand Tokens ở Bước 3.
- Kiểm tra tương phản WCAG 2.2 AA (`>= 4.5:1` cho chữ thường, `>= 3.0:1` cho tiêu đề lớn & icon điều khiển).
- Không lạm dụng màu nhấn (`--action-primary`) làm nền mảng lớn; giữ nó cho hành động chính và điểm neo trạng thái.

## 3. Lưới Khoảng cách 4px/8px & Bo góc Đồng tâm (`Concentric Radii`)
- Card lồng nhau phải tuân theo công thức `R_trong = max(4, R_ngoai - Padding / 2)` và giới hạn **tối đa 2 lớp card lồng nhau** để giao diện thoáng, sạch, không "đóng hộp" ngột ngạt.
## 4. Guardrails Muted-Text Contrast, Single-Line KPI Units & Anchor Links (`R40, R41, R42`)
- **R41 Tương phản chữ phụ (`--text-muted`):** Giữ `--text-muted` đạt chuẩn WCAG AA `>= 4.5:1` trên mọi nền card và workspace.
- **R42 Số liệu + Đơn vị & Pill luôn đứng cùng dòng:** Nhóm giá trị KPI và đơn vị tiền tệ (`3,120,000,000 đ`, `+18.4B`, `99.9%`) hoặc compact badge/control phải dùng `white-space: nowrap`, `font-variant-numeric: tabular-nums` và cỡ chữ `clamp()` co giãn để ký hiệu `đ` / `%` không bị rớt xuống dòng lẻ loi.
- **R40 Chủ động định nghĩa CSS cho `a`:** Định nghĩa màu rõ ràng cho thẻ `<a>` trên cả nền sáng và nền tối để không rò rỉ màu xanh/tím mặc định của trình duyệt.
