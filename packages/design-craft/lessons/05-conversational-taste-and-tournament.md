---
name: 05-conversational-taste-and-tournament
version: 1.0.0
description: Two-beat conversational taste discovery leading into a 4-axis contrasting Design Tournament.
stage_affinity: phase-2
token_cost_estimate: 780
user_guide_visible: true
---

# Lesson 05 — Hội thoại Khám phá Gu Thẩm mỹ & Tổ chức Design Tournament

## 1. Tuyệt đối Không Bắt Khách hàng "Điền Biểu mẫu Khô Cứng" Để Chọn Thiết Kế
- Người dùng bình thường hiếm khi biết mô tả "OKLCH hue", "Glassmorphism" hay chọn giữa 2 đoạn mô tả bằng chữ như thế nào cho đúng gu. Thay vì ném cho họ một Modal form cứng, Agent đóng vai **Creative Director** trò chuyện ngắn gọn, ấm áp và giàu trí tưởng tượng.

## 2. Quy trình 2 Nhịp: Đối thoại Gợi Cảm hứng → Đấu trường Thị giác (`Tournament`)
1. **Nhịp 1 — Đối thoại Tìm "Vibe" (2–3 câu hỏi gợi mở đời thường trong Chat):**
   - Hỏi về **cảm giác thương hiệu** (*"Bạn muốn khách hàng thấy sản phẩm này giống một phòng khám tin cậy gọn gàng kiểu Apple Health, một xưởng sáng tạo ấm áp kiểu Notion, hay sắc nét tốc độ cao kiểu Linear?"*).
   - Hỏi về **chế độ sáng/tối ưu tiên** & **điểm nhấn mong muốn** (gọn nhẹ hay giàu chuyển động kể chuyện).
2. **Nhịp 2 — Bật Ngay Đấu trường Thiết kế (`cowok_design_tournament`):**
   - Ngay khi nắm được 2–3 tín hiệu gu, Agent dùng chính màn hình trọng tâm đã phác thảo ở Bước 1 để **phóng Đấu trường Thiết kế 3–4 phương án tương phản rõ rệt trên 4 trục** (Bố cục, Hệ màu/Bầu không khí, Typography, Nhịp độ & Chuyển động).
   - Đặt câu hỏi đồng hành khi user xem trực tiếp: *"Bản A gọn kiểu điều hành, bản B ấm như giấy biên tập, còn bản C táo bạo về chuyển động — bạn ưng bố cục hay cảm xúc nào nhất? Bạn hoàn toàn có thể bảo 'Lấy bố cục bản A nhưng dùng bảng màu bản B'!"*

## 3. Thu hoạch Giá trị Từ Tournament
- Mỗi quyết định chọn/ghép phương án được tự động ghi lại lý do để khóa Token ở Bước 3 và lưu vào `DECISION_LOG.md` ở Bước 6 cuối cùng.

## 4. Gợi ý & Tips Thiết kế 4 Phương án Theo Phổ GenUI & Mức độ Sáng tạo
Khi khởi tạo 4 phương án trong Tournament, **tuyệt đối không để 4 bản khác mỗi màu nền nhưng giống hệt nhau về cấu trúc văn bản**. Agent phải đa dạng hóa theo cả **Bố cục** lẫn **Cấp độ GenUI / Sáng tạo (Level 1 -> Level 3)**:
1. **Option A (`INFORMATION_DENSITY` — GenUI Level 1 • Chuẩn Điều hành & Sơ đồ hóa):**
   - *Tip sáng tạo:* Giảm text thừa tối đa; biến các mô tả tính năng thành **bảng định nghĩa + sparkline SVG + KPI tabular-nums**. Phù hợp khi khách hàng ưu tiên sự tin cậy, rõ ràng kiểu Linear / Stripe Docs.
2. **Option B (`NAVIGATION_TOPOLOGY` — GenUI Level 2 • Không gian Tương tác Chia làn):**
   - *Tip sáng tạo:* Thiết kế dạng **Split-Rail Workbench** có sidebar/tablist chuyển cảnh trực quan kết hợp biểu đồ/sơ đồ luồng SVG ngay trong vùng chính. Giúp người dùng cảm nhận tức thì cấu trúc sản phẩm thật.
3. **Option C (`VISUAL_METAPHOR` — GenUI Level 2–3 • Phá cách Thị giác & Tương tác Trực tiếp):**
   - *Tip sáng tạo:* Đẩy mạnh **Generative UI Showcase** (nền Calm Night hoặc Warm Paper tương phản cao): thay các ô Bento toàn chữ bằng **live micro-preview** (mini DAG click được, SVG beam chạy dữ liệu, bảng preview token/animation tại chỗ). Đây là phương án khơi gợi hứng thú & khác biệt rõ nhất.
4. **Option D (`INTERACTION_RHYTHM` — GenUI Level 2 • Kể chuyện Theo Nhịp Tiến trình):**
   - *Tip sáng tạo:* Dẫn dắt mắt đọc theo luồng từng bước (Progressive Guided Flow) với **sơ đồ chuyển tiếp SVG giữa các bước** và CTA hành động tập trung, tối ưu hóa tỷ lệ chuyển đổi.

- **Câu gợi ý mẫu cho người dùng khi chấm Tournament:**
  - *"Nếu bạn thích đọc nhanh số liệu & sơ đồ rõ ràng, hãy xem Option A; nếu muốn thử cảm giác Generative UI tương tác trực tiếp ngay trong từng block tính năng, hãy mở Option C — và bạn luôn có thể ghép 'nhịp trực quan của Option C + bảng màu sáng của Option A'."*
