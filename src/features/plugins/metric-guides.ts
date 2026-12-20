// @story 18.4
// @implements Plain-Language Non-Tech Metric Guides for Observability & FinOps Cards
import type { MetricInfoGuide } from "../../components/ui/MetricInfoPopover";

type TranslateFn = (key: string, fallback: string) => string;

interface GuideKeySpec {
  whatKey: string;
  whatFallback: string;
  goodKey: string;
  goodFallback: string;
  tipKey: string;
  tipFallback: string;
}

const GUIDE_SPECS: Record<string, GuideKeySpec> = {
  "first-try-hit": {
    whatKey: "harnessTelemetry.guideFirstTryWhat",
    whatFallback: "Tỷ lệ AI chọn đúng kỹ năng hoặc công cụ ngay từ lần thử đầu tiên.",
    goodKey: "harnessTelemetry.guideFirstTryGood",
    goodFallback: "Từ 75% trở lên là AI hiểu yêu cầu rất chính xác.",
    tipKey: "harnessTelemetry.guideFirstTryTip",
    tipFallback: "Nếu thấp, hãy viết mục tiêu cụ thể hơn hoặc đính kèm tài liệu liên quan.",
  },
  "re-request": {
    whatKey: "harnessTelemetry.guideReRequestWhat",
    whatFallback: "Tỷ lệ lượt AI phải gọi lại cùng một kỹ năng hoặc hỏi lại thông tin đã có.",
    goodKey: "harnessTelemetry.guideReRequestGood",
    goodFallback: "Dưới 15% là tối ưu, càng thấp càng tiết kiệm thời gian và token.",
    tipKey: "harnessTelemetry.guideReRequestTip",
    tipFallback: "Nếu cao, hãy bật Auto Context Slice hoặc lưu các quyết định đã chốt vào Spec.",
  },
  groping: {
    whatKey: "harnessTelemetry.guideGropingWhat",
    whatFallback: "Số lần AI thử sai công cụ hoặc tìm nhầm đường dẫn trước khi làm đúng.",
    goodKey: "harnessTelemetry.guideGropingGood",
    goodFallback: "Bằng 0 hoặc rất nhỏ (dưới 2 lần mỗi phiên).",
    tipKey: "harnessTelemetry.guideGropingTip",
    tipFallback: "Kiểm tra lại quyền MCP hoặc tắt các tiện ích không dùng đến trong mục Tiện ích.",
  },
  drift: {
    whatKey: "harnessTelemetry.guideDriftWhat",
    whatFallback: "Mức độ AI bị lệch khỏi mục tiêu ban đầu hoặc phải nhờ bạn nhắc lại bối cảnh.",
    goodKey: "harnessTelemetry.guideDriftGood",
    goodFallback: "Dưới 10% là AI giữ mạch suy nghĩ rất ổn định.",
    tipKey: "harnessTelemetry.guideDriftTip",
    tipFallback: "Khi hội thoại quá dài, nên chia nhánh phiên mới hoặc chốt lại mục tiêu chính.",
  },
  "cache-hit": {
    whatKey: "harnessTelemetry.guideCacheHitWhat",
    whatFallback: "Phần ngữ cảnh AI dùng lại từ bộ nhớ đệm thay vì đọc lại từ đầu, giúp nhanh và rẻ hơn.",
    goodKey: "harnessTelemetry.guideCacheHitGood",
    goodFallback: "Từ 65% trở lên là tiết kiệm chi phí và tốc độ phản hồi tốt.",
    tipKey: "harnessTelemetry.guideCacheHitTip",
    tipFallback: "Hạn chế đổi qua lại nhiều mô hình AI liên tục trong cùng một phiên dài.",
  },
  latency: {
    whatKey: "harnessTelemetry.guideLatencyWhat",
    whatFallback: "Thời gian phản hồi trung vị (p50) và các lượt chậm nhất (p95) tính bằng mili-giây.",
    goodKey: "harnessTelemetry.guideLatencyGood",
    goodFallback: "p50 dưới 1.500 ms là mượt; p95 thấp cho thấy ít bị khựng bất ngờ.",
    tipKey: "harnessTelemetry.guideLatencyTip",
    tipFallback: "Nếu thường xuyên chậm, hãy chọn mô hình nhẹ hơn cho các tác vụ nhanh.",
  },
  "cache-hit-value": {
    whatKey: "harnessTelemetry.guideSessionCacheWhat",
    whatFallback: "Tỷ lệ token đầu vào của phiên này được nhà cung cấp AI tái sử dụng từ bộ nhớ đệm KV-Cache.",
    goodKey: "harnessTelemetry.guideSessionCacheGood",
    goodFallback: "Từ 65% trở lên; với CLI chưa trả số liệu token thực sẽ hiện N/A thay vì 0% ảo.",
    tipKey: "harnessTelemetry.guideSessionCacheTip",
    tipFallback: "Xem thẻ Thanh tra mất Cache bên cạnh để biết lượt nào làm xóa bộ nhớ đệm.",
  },
  "branch-epoch": {
    whatKey: "harnessTelemetry.guideBranchEpochWhat",
    whatFallback: "Số thế hệ mạch hội thoại hiện tại (mỗi lần bạn Recall quay lui sẽ tăng thêm 1).",
    goodKey: "harnessTelemetry.guideBranchEpochGood",
    goodFallback: "Số nhỏ (1–3) cho thấy mạch trao đổi liền mạch, ít phải làm lại.",
    tipKey: "harnessTelemetry.guideBranchEpochTip",
    tipFallback: "Chỉ dùng Recall khi muốn sửa lại bước rẽ nhánh quan trọng để giữ Cache ổn định.",
  },
  "turns-summary": {
    whatKey: "harnessTelemetry.guideTurnsSummaryWhat",
    whatFallback: "Số lượt đang hoạt động so với số lượt cũ đã bị thay thế sau khi Recall.",
    goodKey: "harnessTelemetry.guideTurnsSummaryGood",
    goodFallback: "Lượt thay thế thấp so với tổng lượt đang hoạt động.",
    tipKey: "harnessTelemetry.guideTurnsSummaryTip",
    tipFallback: "Nếu phiên đã vượt quá 50 lượt, hãy cân nhắc mở phiên mới gọn hơn.",
  },
  "wal-p95": {
    whatKey: "harnessTelemetry.guideWalP95What",
    whatFallback: "Tốc độ ghi nhật ký cục bộ xuống ổ cứng ở phân vị 95% (không làm chậm thao tác gõ).",
    goodKey: "harnessTelemetry.guideWalP95Good",
    goodFallback: "Dưới 25 ms là hoàn toàn mượt, không gây trễ giao diện.",
    tipKey: "harnessTelemetry.guideWalP95Tip",
    tipFallback: "Dữ liệu chỉ lưu cục bộ và tự dọn khi chạm giới hạn lưu trữ.",
  },
  retention: {
    whatKey: "harnessTelemetry.guideRetentionWhat",
    whatFallback: "Số bản ghi hiệu suất đang lưu cục bộ trên tổng mức trần an toàn 50.000 dòng / 30 ngày.",
    goodKey: "harnessTelemetry.guideRetentionGood",
    goodFallback: "Tự động giới hạn để không bao giờ phình dung lượng ổ đĩa.",
    tipKey: "harnessTelemetry.guideRetentionTip",
    tipFallback: "Hệ thống tự cắt bỏ dữ liệu cũ hơn 30 ngày, bạn không cần dọn thủ công.",
  },
  "finops-actual": {
    whatKey: "harnessTelemetry.guideFinopsActualWhat",
    whatFallback: "Ước tính chi phí đầu vào thực tế sau khi đã trừ phần giảm giá từ bộ nhớ đệm KV-Cache.",
    goodKey: "harnessTelemetry.guideFinopsActualGood",
    goodFallback: "Càng thấp hơn mức Chưa dùng Cache bên cạnh càng hiệu quả.",
    tipKey: "harnessTelemetry.guideFinopsActualTip",
    tipFallback: "Chỉ tính trên các lượt có số liệu thực từ nhà cung cấp API (không ước đoán ảo).",
  },
  "finops-baseline": {
    whatKey: "harnessTelemetry.guideFinopsBaselineWhat",
    whatFallback: "Chi phí đầu vào bạn đáng lẽ phải trả nếu hệ thống không tái sử dụng bộ nhớ đệm.",
    goodKey: "harnessTelemetry.guideFinopsBaselineGood",
    goodFallback: "Dùng làm mốc đối chiếu để đo hiệu quả tiết kiệm thật của Cowok Design.",
    tipKey: "harnessTelemetry.guideFinopsBaselineTip",
    tipFallback: "So sánh trực tiếp với Chi phí thực tế để đánh giá lợi ích bộ nhớ đệm.",
  },
  "finops-savings": {
    whatKey: "harnessTelemetry.guideFinopsSavingsWhat",
    whatFallback: "Số tiền USD ước tính đã tiết kiệm được nhờ cơ chế giữ ngữ cảnh và KV-Cache.",
    goodKey: "harnessTelemetry.guideFinopsSavingsGood",
    goodFallback: "Lớn hơn 0 USD và tăng đều theo chiều dài phiên làm việc.",
    tipKey: "harnessTelemetry.guideFinopsSavingsTip",
    tipFallback: "Giữ cố định một mô hình chính trong phiên dài sẽ tối đa hóa khoản tiết kiệm này.",
  },
  "finops-reduction": {
    whatKey: "harnessTelemetry.guideFinopsReductionWhat",
    whatFallback: "Phần trăm chi phí đầu vào được cắt giảm so với chạy thông thường không có Cache.",
    goodKey: "harnessTelemetry.guideFinopsReductionGood",
    goodFallback: "Từ 30%–70% là rất hiệu quả với các phiên thiết kế nhiều lượt.",
    tipKey: "harnessTelemetry.guideFinopsReductionTip",
    tipFallback: "Nếu tỷ lệ thấp, kiểm tra tab Nguyên nhân mất Cache để tránh làm vỡ bộ nhớ đệm.",
  },
};

export function resolveMetricGuide(metricId: string, t: TranslateFn): MetricInfoGuide {
  const spec = GUIDE_SPECS[metricId];
  if (!spec) {
    return {
      what: t("harnessTelemetry.guideDefaultWhat", "Chỉ số đo lường hiệu suất hoạt động của hệ thống AI cục bộ."),
      good: t("harnessTelemetry.guideDefaultGood", "Ổn định và không tăng đột biến lỗi."),
      tip: t("harnessTelemetry.guideDefaultTip", "Nhấn Làm mới để cập nhật số liệu mới nhất."),
    };
  }
  return {
    what: t(spec.whatKey, spec.whatFallback),
    good: t(spec.goodKey, spec.goodFallback),
    tip: t(spec.tipKey, spec.tipFallback),
  };
}
