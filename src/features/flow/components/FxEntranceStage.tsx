// @story 17.2, 17.4
// @implements AC-03, AC-06 (Entrance & Scroll Mini-Specimens)
import React from "react";
import { BrandIcon } from "../../../components/ui/BrandIcon";
import { useTranslation } from "../../../hooks/useTranslation";
import { FX_MINI_CARD_SHELL, FX_STROKE_MONO } from "./fxStageShared";

const TILE_CELLS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const STAGGER_WIDTHS = [88, 72, 56] as const;
const STAGGER_STEP_MS = 110;
const CHAR_STEP_MS = 70;
const TILE_PERIOD_MS = 90;
const TILE_DIVISOR = 3;
const TILE_STEP_MULT = 5;
const TILE_CELL_COUNT = 8;
const BOLD_WEIGHT = 700;
const SMALL_ICON_PX = 9;
const WIPE_BAR_OPACITY = 0.78;

const TextMaskSpecimen: React.FC<{ id: string }> = ({ id }) => {
  const { t } = useTranslation();
  if (id.includes("char-blur") || id.includes("blur-fade")) {
    const chars = ["A", "a", "•", "F", "X"];
    return (
      <div data-specimen="text-blur" style={{ display: "inline-flex", alignItems: "baseline", gap: "2px", padding: "5px 10px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
        {chars.map((ch, idx) => (
          <span key={idx} className="cowok-fx-anim-charblur" style={{ fontSize: "14px", fontWeight: BOLD_WEIGHT, letterSpacing: "-0.02em", color: idx < 2 ? "var(--action-primary)" : "var(--text-primary)", animationDelay: `${idx * CHAR_STEP_MS}ms` }}>
            {ch}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div data-specimen="mask-sweep" className="cowok-fx-anim-maskclip" style={{ ...FX_MINI_CARD_SHELL, width: "100px", padding: "6px 9px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: "12px", fontWeight: BOLD_WEIGHT, color: "var(--text-primary)", letterSpacing: "-0.02em" }}>{t("editPlane.previewHeadline", "Tiêu đề")}</span>
        <span style={{ width: "6px", height: "6px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
      </div>
      <div style={{ height: "4px", width: "74%", borderRadius: "var(--radius-xs)", backgroundColor: "color-mix(in srgb, var(--action-primary) 42%, transparent)" }} />
    </div>
  );
};

const TileAndWipeSpecimen: React.FC<{ id: string }> = ({ id }) => {
  if (id.includes("canvas-destination-out") || id.includes("wipe")) {
    return (
      <div data-specimen="canvas-wipe" style={{ position: "relative", width: "104px", height: "46px", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", backgroundColor: "var(--bg-surface)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: "68%", height: "8px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)", opacity: WIPE_BAR_OPACITY }} />
        <div className="cowok-fx-anim-sweep" style={{ position: "absolute", inset: "0 auto 0 0", width: "44px", background: "radial-gradient(circle, transparent 42%, color-mix(in srgb, var(--text-muted) 26%, transparent) 100%)" }} />
      </div>
    );
  }
  return (
    <div data-specimen="tile-dissolve" style={{ display: "grid", gridTemplateColumns: "repeat(4, 16px)", gap: "3px" }}>
      {TILE_CELLS.map((cell) => (
        <span
          key={cell}
          className="cowok-fx-anim-fade"
          style={{
            height: "14px",
            borderRadius: "2px",
            backgroundColor: cell % TILE_DIVISOR === 0 ? "var(--action-primary)" : "color-mix(in srgb, var(--action-primary) 34%, var(--bg-surface))",
            animationDelay: `${((cell * TILE_STEP_MULT) % TILE_CELL_COUNT) * TILE_PERIOD_MS}ms`,
          }}
        />
      ))}
    </div>
  );
};

const StaggerRowsSpecimen: React.FC = () => (
  <div data-specimen="stagger-rows" style={{ display: "flex", flexDirection: "column", gap: "4px", width: "96px" }}>
    {STAGGER_WIDTHS.map((w, i) => (
      <div key={i} className="cowok-fx-anim-up" style={{ height: "9px", width: `${w}%`, borderRadius: "var(--radius-xs)", backgroundColor: "var(--bg-surface)", border: "1px solid var(--border-default)", display: "flex", alignItems: "center", padding: "0 4px", animationDelay: `${i * STAGGER_STEP_MS}ms` }}>
        <span style={{ width: "100%", height: "3px", borderRadius: "var(--radius-xs)", backgroundColor: i === 0 ? "var(--action-primary)" : "var(--border-strong)" }} />
      </div>
    ))}
  </div>
);

function resolveEntranceMode(id: string): { kind: "up" | "horizontal" | "scale" | "editorial"; cls: string } {
  if (id.includes("left")) return { kind: "horizontal", cls: "cowok-fx-anim-right" };
  if (id.includes("right")) return { kind: "horizontal", cls: "cowok-fx-anim-left" };
  if (id.includes("scale") || id.includes("viewport")) return { kind: "scale", cls: "cowok-fx-anim-scale" };
  if (id.includes("up") || id.includes("sticky") || id.includes("scroll")) return { kind: "up", cls: "cowok-fx-anim-up" };
  return { kind: "editorial", cls: "cowok-fx-anim-fade" };
}

const RiseUpSpecimen: React.FC<{ cls: string }> = ({ cls }) => (
  <div data-specimen="rise-up" style={{ position: "relative", paddingBottom: "6px", borderBottom: "1.5px dashed color-mix(in srgb, var(--action-primary) 55%, var(--border-default))" }}>
    <div className={cls} style={FX_MINI_CARD_SHELL}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
        <span style={{ width: "42px", height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
        <BrandIcon name="arrow-up" size={SMALL_ICON_PX} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
      </div>
      <div style={{ height: "4px", width: "80%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
    </div>
  </div>
);

const SlideTrackSpecimen: React.FC<{ cls: string }> = ({ cls }) => (
  <div data-specimen="slide-track" style={{ position: "relative", width: "112px", display: "flex", flexDirection: "column", alignItems: "center", gap: "4px" }}>
    <div className={cls} style={{ ...FX_MINI_CARD_SHELL, width: "96px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
        <span style={{ width: "36px", height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
        <BrandIcon name="forward" size={SMALL_ICON_PX} strokeWidth={FX_STROKE_MONO} color="var(--action-primary)" />
      </div>
      <div style={{ height: "4px", width: "74%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
    </div>
    <div style={{ width: "84px", height: "2px", borderRadius: "var(--radius-pill)", backgroundColor: "color-mix(in srgb, var(--action-primary) 35%, var(--border-subtle))" }} />
  </div>
);

const ScaleAnchorSpecimen: React.FC<{ cls: string }> = ({ cls }) => (
  <div data-specimen="scale-anchor" style={{ position: "relative", padding: "4px", borderRadius: "var(--radius-sm)", border: "1px dashed color-mix(in srgb, var(--action-primary) 45%, var(--border-default))" }}>
    <div className={cls} style={{ ...FX_MINI_CARD_SHELL, width: "92px", padding: "6px 7px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
        <span style={{ width: "32px", height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
        <span style={{ width: "10px", height: "10px", borderRadius: "var(--radius-xs)", border: "1.5px solid var(--action-primary)" }} />
      </div>
      <div style={{ height: "4px", width: "68%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
    </div>
  </div>
);

const EditorialCardSpecimen: React.FC<{ cls: string }> = ({ cls }) => (
  <div data-specimen="editorial-card" className={cls} style={{ ...FX_MINI_CARD_SHELL, position: "relative", overflow: "hidden" }}>
    <div className="cowok-fx-anim-sweep" style={{ position: "absolute", inset: "0 auto 0 0", width: "34px", background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--action-primary) 22%, transparent), transparent)", pointerEvents: "none" }} />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
      <span style={{ width: "36px", height: "5px", borderRadius: "var(--radius-pill)", backgroundColor: "var(--action-primary)" }} />
      <span style={{ width: "6px", height: "6px", borderRadius: "var(--radius-pill)", backgroundColor: "color-mix(in srgb, var(--action-primary) 55%, transparent)" }} />
    </div>
    <div style={{ height: "4px", width: "84%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-default)" }} />
    <div style={{ height: "4px", width: "58%", borderRadius: "var(--radius-xs)", backgroundColor: "var(--border-subtle)" }} />
  </div>
);

export const EntranceStage: React.FC<{ id: string }> = ({ id }) => {
  if (id.includes("char-blur") || id.includes("blur-fade") || id.includes("mask-gradient") || id.includes("clip-wipe")) {
    return <TextMaskSpecimen id={id} />;
  }
  if (id.includes("seeded-tile") || id.includes("canvas-destination-out")) {
    return <TileAndWipeSpecimen id={id} />;
  }
  if (id === "stagger") return <StaggerRowsSpecimen />;
  const mode = resolveEntranceMode(id);
  if (mode.kind === "up") return <RiseUpSpecimen cls={mode.cls} />;
  if (mode.kind === "horizontal") return <SlideTrackSpecimen cls={mode.cls} />;
  if (mode.kind === "scale") return <ScaleAnchorSpecimen cls={mode.cls} />;
  return <EditorialCardSpecimen cls={mode.cls} />;
};
