---
name: 03-distribution-and-platform-shells
version: 1.0.0
description: Platform shell, onboarding, and navigation architecture shaped by web, desktop, mobile, or CLI distribution.
stage_affinity: phase-0
token_cost_estimate: 490
user_guide_visible: true
---

# Lesson 03 — Cơ chế Phân phối & Kiến trúc Khung Vỏ Theo Nền tảng

## 1. Tại sao Cơ chế Phân phối Quyết định Thiết kế Giao diện?
Cách sản phẩm đến tay người dùng (Web công khai, Desktop cài đặt cục bộ, Mobile App Store, hay Plugin/CLI) làm thay đổi hoàn toàn luồng Onboarding, thanh điều hướng và các màn hình hệ thống bắt buộc. Agent cần hỏi rõ kênh phân phối chính ngay từ Bước 1.

## 2. Bảng Quy chiếu Bề mặt Đặc thù Theo Kênh Phân phối (`Minimum Floor`)
- **Web SaaS / PWA:**
  - Tối ưu URL chia sẻ được (deep links có tham số bộ lọc/tab), SEO Landing Page, Header đa tầng, Responsive sạch ở `1440px`, `768px`, `390px` (không tràn ngang).
- **Ứng dụng Desktop Gốc (macOS / Windows / Linux):**
  - Thanh tiêu đề chuẩn hệ điều hành (`Titlebar`), bảng lệnh nhanh (`Cmd/Ctrl + K`), Cài đặt thư mục làm việc / Khóa cục bộ (BYOK/BYOS Vault), Thông báo cập nhật phiên bản mới, Trạng thái ngoại tuyến / Kết nối lại dịch vụ nền.
- **Ứng dụng Di động (iOS / Android):**
  - Tôn trọng Safe-Area (tai thỏ/Dynamic Island/thanh điều hướng đáy), Thanh Tab đáy `<= 5` mục, vùng chạm ngón cái tối thiểu `44x44px`, Bottom Sheet thay cho bảng dữ liệu rộng, Xin quyền hệ thống (Camera/Thông báo/Vị trí) **đúng ngữ cảnh vừa cần dùng**.
- **Hệ sinh thái Plugin / Extension / CLI / MCP:**
  - Hướng dẫn cài đặt 1 chạm (`Install Guide / Host Binding`), Cổng kiểm duyệt quyền truy cập (`Read-Only` vs `Propose` vs `Human-Only`), Trạng thái đồng bộ & Gỡ cài đặt/Khôi phục an toàn.

## 3. Gợi ý Câu hỏi Khởi đầu Nhẹ nhàng
- *"Người dùng sẽ sử dụng sản phẩm này chủ yếu qua **trình duyệt Web (kể cả trên điện thoại)**, **app cài trên máy tính (Desktop)** hay **ứng dụng di động** để mình bố trí đúng thanh điều hướng và luồng cài đặt/phân quyền phù hợp?"*
