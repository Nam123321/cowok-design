---
name: 01-standard-app-core-anatomy
version: 1.0.0
description: Baseline lifecycle screens (onboarding, auth, lists, detail, settings, 4 states) before detailed sketching.
stage_affinity: phase-0
token_cost_estimate: 520
user_guide_visible: true
---

# Lesson 01 — Giải phẫu Bắt buộc của Một Ứng dụng Thông thường (Standard App Core Anatomy)

## 1. Mục tiêu Nhận thức (Minimum Floor — Không bao giờ là Trần Cứng)
Khi người dùng mô tả một ứng dụng bất kỳ, bản mô tả đầu tiên thường chỉ nhắc đến 2–3 màn hình chính (Happy Path). Vai trò của Agent là **nhận diện toàn bộ vòng đời người dùng** và chủ động hỏi gợi mở để chốt đủ các bề mặt cần thiết trước khi bước sang vẽ chi tiết.

## 2. Danh mục Kiểm tra Đủ Bề Mặt (Baseline Floor)
- **Điểm chạm Lần đầu (Day-0 & Onboarding):** Trang chào hoặc hướng dẫn nhập dữ liệu mẫu đầu tiên — không để user vào thẳng một trang trắng trơn.
- **Xác thực & Phiên (Auth & Recovery):** Đăng nhập, Đăng ký, Quên mật khẩu / Gửi lại mã, Đổi mật khẩu, Trạng thái hết phiên (`session-expired`) và Từ chối quyền (`403`).
- **Bề mặt Tác nghiệp Cốt lõi:**
  - *Danh sách & Điều hướng:* Tìm kiếm, Bộ lọc, Sắp xếp, Phân trang/Cuộn tải thêm, và trạng thái rỗng có CTA tạo mới.
  - *Chi tiết & Tạo/Sửa:* Trang chi tiết hoặc Drawer/Modal kiểm tra, biểu mẫu có kiểm lỗi nội dòng và xác nhận khi sắp rời đi với dữ liệu chưa lưu.
- **Bề mặt Hỗ trợ Vận hành Cá nhân:** Hồ sơ tài khoản, Cài đặt (Ngôn ngữ/Thông báo/Giao diện), Trung tâm Thông báo, và Lịch sử Hoạt động / Trợ giúp.
- **Ma trận >= 4 Trạng thái Mọi Màn hình:** `default`, `loading` (skeleton/shimmer), `empty` (minh họa + nút hành động), `error` (thông điệp đời thường + nút thử lại giữ nguyên dữ liệu đã nhập).

## 3. Câu hỏi Gợi mở Chủ động (Socratic Elicitation — Chỉ hỏi chỗ còn khuyết)
- *"Với người dùng mới mở app lần đầu chưa có dữ liệu gì, bạn muốn họ thấy màn hình trống kèm nút hướng dẫn từng bước hay điền sẵn 1 dự án mẫu để bấm thử ngay?"*
- *"Nếu kết nối bị ngắt hoặc không tìm thấy bản ghi khớp bộ lọc, bạn muốn giữ lại thao tác người dùng hay quay về trạng thái mặc định?"*
