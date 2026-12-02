---
name: 11-dashboard-and-data-viz-storytelling
version: 1.0.0
description: Three-second executive dashboard scannability with tabular metric lines and focused data stories.
stage_affinity: phase-3
token_cost_estimate: 340
user_guide_visible: true
---

# Lesson 11 — Dashboard Vận hành & Kể chuyện Bằng Dữ liệu (Data Storytelling)

## 1. Quy tắc "Quét 3 Giây" (3-Second Executive Scannability)
- Một Dashboard tốt trả lời ngay 3 câu hỏi ở màn đầu (`top fold`): *(1) Hệ thống đang khỏe hay có điểm bất thường? (2) So với kỳ trước tăng/giảm bao nhiêu? (3) Việc tiếp theo cần xử lý ở đâu?*
- Luôn ưu tiên **Metric Line** gọn gàng (`<= 4–5` chỉ số KPI chủ đạo, số liệu `tabular-nums`, huy hiệu delta xanh/đỏ rõ ràng) thay vì nhồi nhét hàng tá đồng hồ đo trang trí vô nghĩa.

## 2. Tiêu đề Biểu đồ Phải Nêu Thẳng Nhận Định ("Insight-Led Titles")
- ❌ Tránh đặt tiêu đề thụ động kiểu *"Biểu đồ Doanh thu theo Tháng"*.
- ✅ Viết thẳng phát hiện: *"Doanh thu tăng +24% trong Q3 nhờ tỷ lệ nâng cấp từ gói Dùng thử"* kèm đơn vị đo rõ ràng ngay trên trục/nhãn.
- Với biểu đồ tỷ trọng (`Pie / Donut / Funnel`), đảm bảo tổng chuẩn xác (`100 ± 0.05%`) và **giữ đơn vị gốc khi hover**.

## 3. Liên kết Tương tác Lọc Chéo & Ngăn Đọc Chi tiết
- Bấm vào một lát cắt hay thanh bar trên biểu đồ nên lọc được `DataTableView` bên dưới và mở `RightDrawer` xem chi tiết bản ghi mà không đánh mất toàn cảnh Dashboard.
## 4. Guardrails Đồ họa SVG & Bảng Dữ liệu (`R42, R44`)
- **R44 Chữ `<text>` / `<tspan>` trong SVG phải nằm gọn trong `<rect>` bọc ngoài:** Kiểm tra thực tế kích thước khung node SVG (`rect.width >= text.width + 24px`); mở rộng khung hoặc ngắt dòng `<tspan>` an toàn, tránh tràn chữ ra ngoài hộp hoặc đè lên node cạnh.
- **R42 Khoảng thở ô bảng & badge:** Đặt `padding` hợp lý cho pill trạng thái và nút thao tác bảng; tuyệt đối không ghép dính chữ giữa các phần tử chân bảng.
