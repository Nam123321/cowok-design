---
name: 13-generative-ui-and-interactive-proof
version: 1.0.0
description: Show-and-play interactive micro-sandboxes and live visual proof instead of static text walls.
stage_affinity: phase-3
token_cost_estimate: 640
user_guide_visible: true
---

# Lesson 13 — Generative UI (GenUI) & Interactive Proof Over Text Walls

## 1. Nguyên tắc Cốt lõi: "Show & Play" Thay Vì "Tell With Text"
- Sai lầm phổ biến nhất của AI khi dựng landing page hoặc SaaS web app là tạo **4–6 Bento card toàn chữ** (badge + tiêu đề + mô tả 3 dòng + 2 ô số tĩnh). Người dùng phải *đọc để tưởng tượng* thay vì *nhìn và chạm trực tiếp vào cơ chế sản phẩm*.
- Theo chuẩn **Generative UI (GenUI)**, mọi tính năng mang tính hệ thống (sơ đồ luồng, đấu trường 4 phương án, chuyển động UI, đồng bộ token/code) phải ưu tiên **bằng chứng trực quan hoặc micro-sandbox tương tác** ngay bên trong vùng hiển thị.

## 2. Thang Đo 4 Cấp Độ GenUI (`GenUI Interactivity Spectrum`)

| Cấp độ | Tên gọi | Hình thức thể hiện chuẩn | Khi nào sử dụng |
| :--- | :--- | :--- | :--- |
| **Level 0** | `Editorial Static` | Typography sắc nét, bảng đối chiếu, danh sách divider | Pháp lý, điều khoản, giá minh bạch, tài liệu cô đọng |
| **Level 1** | `Diagrammatic / Data-Viz` | SVG topology, Dual-Stream DAG, sparkline/bar chart, ma trận | Kiến trúc hệ thống, pipeline 2 làn, luồng dữ liệu MCP |
| **Level 2** | `Interactive Micro-Sandbox` | Bento card cho phép **bấm thử node DAG**, **kéo thanh Wipe so sánh**, **bật/tắt preset Motion tại chỗ**, hoặc **chuyển tab Code <-> Token** | Tính năng cốt lõi của AI Studio, Developer Tools, Analytics |
| **Level 3** | `Kinetic / Spatial GenUI` | Live Canvas / SVG path flow / Morph state phản hồi theo thao tác chuột & cuộn | Hero Showcase, khu vực demo chuyển động 60fps & Spatial View |

## 3. Áp Dụng Vào Bento Grid & Feature Cards (Tránh Text Wall)
1. **Card Sơ đồ Luồng (`Userflow DAG`):** Hiển thị mini SVG node graph 3–4 nút nối nét đứt (`SCR-01 -> GATE -> SCR-04`), cho phép click đổi trạng thái nút ngay trong card thay vì chỉ viết chữ *"Bản đồ đa trang có thể bấm thử"*.
2. **Card So sánh Thẩm mỹ (`Tournament`):** Nhúng micro-switcher 4 ô mẫu mini (A/B/C/D) hoặc thanh kéo split-view thu nhỏ cho thấy sự khác biệt màu/bố cục ngay trên thẻ.
3. **Card Chuyển động (`Motion Library`):** Kèm nút test nhanh (`Spring` / `Beam` / `Spotlight`) chạy hiệu ứng thực trên 1 khối demo ngay trong card thay vì liệt kê tên hiệu ứng bằng chữ.
4. **Card Đồng bộ Mã (`MCP & Handoff`):** Hiển thị đoạn diff Token / Component thu nhỏ có tab chuyển `TOKENS` <-> `TSX` <-> `EXPORT`.

## 4. Ràng Buộc Kỹ Thuật Khi Dùng GenUI
- Mọi widget GenUI phải là **DOM/SVG thật + state thật**, tuyệt đối không dùng ảnh tĩnh giả lập hoặc `javascript:void(0)` nút chết.
- Tương thích 100% ở mobile (`390px`), `0` console error, `>= 4.5:1` WCAG AA contrast và tự tắt chuyển động khi in PDF hoặc `prefers-reduced-motion: reduce`.
