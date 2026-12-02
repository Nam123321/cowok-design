---
name: 06-ux-patterns-and-navigation-coherence
version: 1.0.0
description: Locking consistent cross-screen UX conventions for CRUD surfaces, modals, drawers, filters, and feedback.
stage_affinity: phase-2
token_cost_estimate: 460
user_guide_visible: true
---

# Lesson 06 — Chốt UX Patterns & Tính Nhất quán Hành vi Xuyên Toàn Bộ Luồng

## 1. Tại sao Phải Có Bước Chốt UX Patterns Sau Khi Chọn Diện Mạo?
Một app có bảng màu đẹp nhưng trang A sửa trong Modal, trang B sửa Inline, trang C lại mở RightDrawer, trang D dùng Toast còn trang E bật Alert — sẽ tạo cảm giác chắp vá. Trước khi nhân bản diện mạo ra toàn bộ `SCR-01..N`, Agent và User cùng **chốt bộ quy ước UX Patterns**.

## 2. Sáu Nhóm Quyết Định UX Pattern Cần Khóa Rõ (Có Gợi ý Lý do)
1. **Điều hướng & Khung Vỏ (`AppShell Pattern`):** Left Sidebar cố định vs Collapsible Rail vs Top Navigation + Sub-tabs vs Mobile Bottom Nav.
2. **Hiển thị Tập Dữ liệu (`Collection Pattern`):** DataTable có sắp xếp/chọn nhiều hàng vs Bento Card Grid vs Split Master-Detail.
3. **Tìm kiếm, Lọc & Tạo nhanh (`Discovery & Command`):** AdvancedFilterBar kết hợp Pill + `Cmd/Ctrl + K` Command Palette vs Ô tìm nhanh đơn giản.
4. **Màn hình Chi tiết & Chỉnh sửa (`Secondary Surface`):** RightDrawer (giữ ngữ cảnh bảng danh sách) vs Center Modal (chặn thao tác tập trung) vs Inline Edit tại chỗ.
5. **Xác thực Biểu mẫu & Phản hồi (`Feedback & Safety`):** Inline Validation on-blur, Toast + Undo (cho hành động sửa/xóa nhẹ) vs Confirm Dialog gõ tên xác nhận (cho hành động xóa vĩnh viễn).
6. **Hệ Biểu tượng & Mật độ (`Iconography & Density`):** Đồng nhất nét vẽ (`1.75px–1.85px` monoline SVG), không trộn Emoji làm icon điều hướng, chọn mật độ Thoáng (`Spacious`) hay Chuyên sâu (`Compact`).

## 3. Tự động Đề xuất Dựa trên Ngữ cảnh Bước 1
Agent tự rà các trang ở Bước 1, đề xuất sẵn bộ Pattern khớp nhất (kèm preview nhỏ trực quan) để User duyệt hoặc đổi từng mục trước khi áp hàng loạt.
