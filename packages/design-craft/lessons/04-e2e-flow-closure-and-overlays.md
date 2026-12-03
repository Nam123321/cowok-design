---
name: 04-e2e-flow-closure-and-overlays
version: 1.0.0
description: Multi-page E2E userflow graph rules with terminal leaf closure and popup or overlay node separation.
stage_affinity: phase-1
token_cost_estimate: 610
user_guide_visible: true
---

# Lesson 04 — Luật Đóng kín Luồng E2E (`Terminal Leaf Closure`) & Tách Node Popup/Overlay

## 1. Bốn Quy tắc Bất biến Cho Đồ thị Userflow E2E Bước 1
1. **Không Phác thảo 1 Trang Cô độc:** Bước phác thảo có nhiệm vụ dựng **bản đồ hành trình End-to-End đa trang** — trả lời rõ sản phẩm có bao nhiêu màn hình (`SCR-01..SCR-N`), mỗi trang có tính năng gì, hiển thị khối thông tin nào, và bấm nút nào sẽ nhảy sang trang nào.
2. **Luật Đóng kín Luồng (`Terminal Leaf Closure` — Rất quan trọng):**
   - Một nhánh hành trình **CHỈ ĐƯỢC PHÉP KẾT THÚC (`end`)** tại màn hình **không còn bất kỳ nút tiến (`forward CTA` — e.g. Tiếp tục, Lưu & Đi tiếp, Xác nhận đơn, Xem chi tiết) nào dẫn sang trang kế tiếp**.
   - Tại trang kết thúc (`Terminal Leaf`), người dùng **chỉ có thể chọn `Đóng (Close/Dismiss)`** hoặc **`Quay lại (Back)` trang trước đó** (hoặc về Trang chủ nếu là màn hình hoàn tất quy trình).
   - Mọi nút tiến trên bất kỳ trang nào đều BẮT BUỘC phải nối bằng cạnh (`edge`) tới một trang hoặc node Overlay đích cụ thể (`0` nút treo lơ lửng).
3. **Luật Tách Node Cho Popup / Modal / Drawer / Bottom Sheet:**
   - Khi một hành động trên trang mở ra **Popup, Modal xác nhận có nhập liệu/lựa chọn, Dialog thanh toán, hoặc RightDrawer chi tiết**, **KHÔNG nhốt nó chìm bên trong 1 node duy nhất**.
   - Phải biểu diễn Overlay đó thành **một node riêng biệt (`nodeType: "modal" | "drawer" | "popup"`)** trên đồ thị E2E, để có thể: *(a)* kiểm chứng nút kích hoạt đi vào popup, *(b)* nối đường **Đi tiếp sang trang khác** sau khi xác nhận popup, hoặc *(c)* **Đóng/Quay lại** màn hình gốc mà không mất ngữ cảnh.
4. **Mỗi Node Có Wireframe Đơn Sắc Riêng Bấm Xuyên Trang Được:**
   - Click vào node nào trên 2D DAG thì xem đúng wireframe đơn sắc (`sketch-paper`) của node đó.
   - Bấm các nút CTA trên wireframe đó (với `data-cowok-nav="<targetScreenKey>"`) sẽ nhảy thẳng sang wireframe đích để user đi hết toàn bộ hành trình như dùng app thật trước khi tô màu.

## 2. Tự Kiểm Định Trước Khi Mời User Chốt Phác Thảo
Agent rà lại toàn đồ thị: *(1)* Có nút bấm nào dẫn sang trang chưa tồn tại không? *(2)* Có Popup nào ẩn hành động rẽ nhánh sang trang mới không? *(3)* Nhánh lỗi (thanh toán lỗi, tìm không thấy, hết quyền) đã có đường quay lại an toàn chưa?
