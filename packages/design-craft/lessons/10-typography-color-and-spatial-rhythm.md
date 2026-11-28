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
