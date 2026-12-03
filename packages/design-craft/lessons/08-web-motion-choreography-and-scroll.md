---
name: 08-web-motion-choreography-and-scroll
version: 1.0.0
description: GPU-composited 60fps web motion curves, spring physics, and purposeful scroll choreography.
stage_affinity: phase-3
token_cost_estimate: 480
user_guide_visible: true
---

# Lesson 08 — Chuyển động Web, Spring Physics & Scrollytelling Mượt 60fps

## 1. Triết lý Chuyển động ("Every Motion Must Have a Cause" — MIT Motion Craft)
- Chuyển động không dùng để trang trí rối mắt; nó **dẫn hướng ánh mắt**, **xác nhận thao tác** và **tạo cảm giác vật lý có trọng lượng**.
- Chỉ animate các thuộc tính GPU composite (`transform`, `opacity`, `clip-path`, `filter`) — **không bao giờ animate `width`, `height`, `top`, `left`** gây giật reflow.

## 2. Hai Công cụ Song Hành Trong `cowok-design`
1. **CSS Hiện đại Nền tảng:**
   - Đường cong `cubic-bezier(0.16, 1, 0.3, 1)` (ease-out-expo) cho xuất hiện; `150–220ms` cho phản hồi nút/hover; `450–650ms` cho chuyển cảnh hero.
   - Cuộn theo tiến trình CSS thuần: `animation-timeline: view()` & `@keyframes` cho các trình duyệt hỗ trợ.
2. **Declarative Motion Bridge (`data-cowok-motion`) Trong Sandbox Zero-Trust & React Export (`Motion` MIT):**
   - Trong Live Preview iframe an toàn (không chứa thẻ script trực tiếp), Agent gắn các thuộc tính khai báo **`data-cowok-motion="..."`** để Host Bridge thực thi hiệu ứng 60fps:
     - `data-cowok-motion="reveal-up"` / `"stagger"` (`data-cowok-delay="60"`): xuất hiện mượt khi cuộn vào khung nhìn (`IntersectionObserver`).
     - `data-cowok-motion="spotlight"`: thẻ Bento phát quầng sáng bám theo con trỏ chuột qua CSS vars `--mx`, `--my`.
     - `data-cowok-motion="tilt-3d"`: nghiêng 3D tinh tế (`perspective(900px)`) trên thẻ sản phẩm chủ đạo.
     - `data-cowok-motion="counter" data-target="98.7"`: số liệu tự chạy đếm mượt khi cuộn tới.
     - `data-cowok-motion="pricing-toggle"`, `"tabs"`, `"marquee"`, `"beam"`.
   - Khi xuất mã nguồn **Developer Handoff (`Screen.tsx` / React)**, Agent chuyển tương ứng sang **`motion` (MIT)** + **`lenis` (MIT)** mượt chuẩn production.
- **Bắt buộc Accessibility:** Luôn kèm `@media (prefers-reduced-motion: reduce)` tắt chuyển động lớn cho người nhạy cảm tiền đình.
## Guardrail Bố cục Khi Kết hợp Hiệu ứng Chuyển động (`R39`)
- Khi bọc hiệu ứng `reveal-up` / `reveal-left` / hover tilt, KHÔNG gắn `overflow: hidden` lên container chứa thanh điều hướng hoặc thẻ có badge nổi (dễ gây cắt chữ theo rule **R39**). Luôn kèm `@media (prefers-reduced-motion: reduce)` và kiểm tra khả năng kết hợp đa hiệu ứng hợp lệ theo từng nhóm.
