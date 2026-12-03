---
name: 09-visual-signatures-svg-canvas-3d
version: 1.0.0
description: Studio visual depth using animated SVG data beams, SVG noise filters, CSS grids, and lightweight 3D.
stage_affinity: phase-3
token_cost_estimate: 450
user_guide_visible: true
---

# Lesson 09 — Dấu ấn Thị giác Cao cấp: SVG Beams, Film Grain, Canvas & 3D Nhẹ

## 1. Năm Kỹ thuật Tạo Chiều sâu Thị giác Cấp độ Studio (Không cần ảnh ngoài nặng)
1. **Đường truyền Dữ liệu SVG Động (`Animated SVG Beam`):**
   - Dùng `<svg>` nối các nút kiến trúc hoặc tích hợp (App → AI Engine → Output) với lớp nền nét mảnh mờ (`stroke-opacity="0.18"`) và một tia sáng gradient chạy dọc `stroke-dasharray` / `stroke-dashoffset` qua `@keyframes` hoặc `data-cowok-motion="beam"`.
2. **Chất liệu Bề mặt SVG Noise & Ánh sáng Khuếch tán (`SVG Filters`):**
   - Sử dụng `<svg>` ẩn chứa `<filter id="paper-grain"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3"/></filter>` ở độ mờ siêu nhẹ `opacity: 0.03` để nền giấy/dark mode có độ lì cao cấp (thay thế hoàn hảo `data:image/svg+xml` URL bị CSP hạn chế).
   - Dùng `<feGaussianBlur>` + gradient nhiều tầng tạo quầng sáng nền tinh tế cho khu vực Hero.
3. **Nền Lưới & Ma trận Chấm Kiến trúc (`CSS Dot/Grid Patterns`):**
   - Tạo bằng `radial-gradient` / `linear-gradient` thuần CSS có mask `radial-gradient(ellipse at center, black 40%, transparent 80%)` để lưới mờ dần ra viền tự nhiên.
4. **Đồ họa `<canvas>` Tương tác 2D / Hạt Trọng lực (`Canvas Particle Stage`):**
   - Khai báo `<canvas data-cowok-motion="constellation" ...>` (hoặc cảnh Three.js trong gói React Export) với ngân sách gọn nhẹ, giữ tốc độ khung hình `60fps` và dừng vẽ khi tab ẩn (`visibilitychange`).
5. **Khung Sân khấu Trình duyệt / Thiết bị Tinh gọn (`Product Stage Framing`):**
   - Dùng CSS `perspective(1200px) rotateX(...)`, bóng đổ đa tầng phân rã (`layered diffused shadow`), viền sáng top hairline `inset 0 1px 0 rgba(255,255,255,0.2)` để khối mockup sản phẩm nổi khối như vật thể thật.
