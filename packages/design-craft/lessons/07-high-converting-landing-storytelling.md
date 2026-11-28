# Lesson 07 — Kiến trúc Kể chuyện Landing Page Cao cấp & Chống "AI Slop"

## 1. Bước "Design Read" Trước Khi Viết Dòng Code Đầu Tiên
Học hỏi từ `frontend-design` (Anthropic) và `design-taste-frontend`: trước khi dựng HTML Landing Page, Agent phải xác lập bằng lời:
> *"Đọc bài: [Loại trang] dành cho [Đối tượng khách], mang ngôn ngữ thị giác [Thẩm mỹ cụ thể], nhịp chuyển động [Êm ái / Sắc nét / Biên tập], điểm nhấn chủ đạo là [Interactive Stage / Scrollytelling / Bento Spotlight]."*

## 2. Phá bỏ 5 Dấu hiệu "AI Slop" Kinh điển
- ❌ **CẤM** dải nền tím-xanh (`purple/indigo gradient`) rập khuôn + tiêu đề generic kiểu *"Supercharge your workflow with seamless synergy"*.
- ❌ **CẤM** mọi trang đều lặp công thức Hero căn giữa + 3 card viền phát sáng đều nhau + icon emoji.
- ✅ **DÙNG** bố cục có chủ đích: **Asymmetrical Split (55/45)** với Interactive Product Mockup thật ở cột phải, **Editorial Left-Aligned Hero** với typography đậm cá tính, **Sticky Scroll Narrative** giải thích luồng hoạt động sống động, và **Asymmetric Bento Grid** (ô `col-span-2` kết hợp ô dữ liệu nhỏ + số nhảy `tabular-nums`).

## 3. Nhịp Cảm xúc 6 Chặng Cho Landing Page Chuyển đổi Cao (`Minimum Floor`)
1. **Above-the-Fold Chứng minh Ngay (0–3s):** Tuyên ngôn ngắn `<= 9` từ + 1 CTA chính + 1 sân khấu tương tác (Tab / Live Preview / Terminal / Flow thật — không để khung ảnh trống).
2. **Social Proof Có Ngữ cảnh:** Logo khách hàng / Số liệu thật (`tabular-nums`) / Trích dẫn có tên & vai trò thật.
3. **Interactive Feature Choreography:** Đổi tab hoặc cuộn qua từng tính năng làm sân khấu đổi theo mượt mà.
4. **Bento Chứng cứ Kiến trúc & Hiệu năng:** Đường tia kết nối dữ liệu (SVG `animated-beam`), thẻ spotlight con trỏ chuột.
5. **Pricing / ROI Tương tác:** Nút gạt Tháng/Năm tự tính tiết kiệm + làm rõ gói khuyến nghị.
6. **FAQ Mở rộng Mượt & CTA Chốt + Footer Đa cột Chín chắn.**
