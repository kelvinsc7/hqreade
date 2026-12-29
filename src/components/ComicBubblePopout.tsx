"use client";

import React, { useEffect, useRef, useState } from "react";
import type { BubbleBox, BubbleShape } from "@/lib/bubbleDetector";

interface ComicBubblePopoutProps {
  bubble: BubbleBox;
  stageW: number;
  stageH: number;
  /** Largura e deslocamento X da página dentro do palco (útil para página dupla no Modo Livro) */
  pageW: number;
  pageH: number;
  pageOffsetX?: number;
  zoomFactor: number;
  dragOffset: { x: number; y: number };
  topSafeMargin: number;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResetPosition: () => void;
  zIndexBase?: number;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.slice(0, 6);
  if (full.length !== 6) return 1;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function buildStarburstPolygon(
  w: number,
  h: number,
  spikes = 16
): string {
  const cx = w / 2;
  const cy = h / 2;
  const rxOuter = w / 2 - 2;
  const ryOuter = h / 2 - 2;
  const rxInner = rxOuter * 0.86;
  const ryInner = ryOuter * 0.82;
  const pts: string[] = [];

  for (let i = 0; i < spikes * 2; i++) {
    const angle = (Math.PI * i) / spikes - Math.PI / 2;
    const isOuter = i % 2 === 0;
    const rx = isOuter ? rxOuter : rxInner;
    const ry = isOuter ? ryOuter : ryInner;
    pts.push(
      `${(cx + Math.cos(angle) * rx).toFixed(1)},${(cy + Math.sin(angle) * ry).toFixed(1)}`
    );
  }
  return pts.join(" ");
}

function buildCloudPath(w: number, h: number): string {
  const cx = w / 2;
  const cy = h / 2;
  const bumps = 12;
  const rx = w / 2 - 6;
  const ry = h / 2 - 6;
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < bumps; i++) {
    const a = (Math.PI * 2 * i) / bumps;
    points.push({
      x: cx + Math.cos(a) * rx,
      y: cy + Math.sin(a) * ry,
    });
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < bumps; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % bumps];
    const midAngle = (Math.PI * 2 * (i + 0.5)) / bumps;
    const ctrlX = cx + Math.cos(midAngle) * (rx + 9);
    const ctrlY = cy + Math.sin(midAngle) * (ry + 9);
    d += ` Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    void p1;
  }
  return `${d} Z`;
}

export function ComicBubblePopout({
  bubble,
  stageW,
  stageH,
  pageW,
  pageH,
  pageOffsetX = 0,
  zoomFactor,
  dragOffset,
  topSafeMargin,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onResetPosition,
  zIndexBase = 20,
}: ComicBubblePopoutProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<{ w: number; h: number }>({
    w: 200,
    h: 72,
  });

  const shape: BubbleShape =
    bubble.shape ||
    (bubble.kind === "narration"
      ? "caption"
      : bubble.kind === "thought"
        ? "cloud"
        : bubble.kind === "shout"
          ? "burst"
          : "oval");

  const isCaption = shape === "caption" || bubble.kind === "narration";
  const isThought = shape === "cloud" || bubble.kind === "thought";
  const isBurst = shape === "burst" || bubble.kind === "shout";

  // Cores fiéis ao balão original (com proteção de contraste para garantir leitura)
  const bgColor =
    bubble.bgColor || (isCaption ? "#fef08a" : "#ffffff");
  const bgLum = hexLuminance(bgColor);
  let textColor = bubble.textColor || (bgLum < 0.42 ? "#ffffff" : "#09090b");
  const txtLum = hexLuminance(textColor);
  if (Math.abs(bgLum - txtLum) < 0.32) {
    textColor = bgLum < 0.45 ? "#ffffff" : "#09090b";
  }
  const borderColor =
    bubble.borderColor ||
    (isBurst ? "#dc2626" : bgLum < 0.25 ? "#e4e4e7" : "#09090b");

  // Preservar proporção aproximada do balão original
  const txtLen = bubble.text?.length || 0;
  const isLong = txtLen > 160;
  const isMedium = txtLen > 75 && txtLen <= 160;
  const origW = bubble.w * pageW;
  const origH = bubble.h * pageH;
  const origRatio = origW / Math.max(origH, 12);

  const ratioBoost = origRatio > 1.8 ? 1.18 : origRatio < 0.85 ? 0.88 : 1;
  const rawScaledW = Math.round(origW * 1.75 * ratioBoost);
  const minW = isLong ? 230 : isMedium ? 180 : 135;
  const maxW = Math.min(stageW * 0.9, pageW * (isLong ? 0.9 : 0.82));
  const boxW = Math.min(
    stageW * 0.92,
    Math.max(
      115,
      Math.round(Math.min(maxW, Math.max(minW, rawScaledW)) * zoomFactor)
    )
  );
  const maxH = Math.round(stageH * Math.min(0.48, 0.36 * zoomFactor));

  const centerX = pageOffsetX + (bubble.x + bubble.w / 2) * pageW;
  const centerY = (bubble.y + bubble.h / 2) * pageH;

  const clampedLeft = Math.max(
    8,
    Math.min(stageW - boxW - 8, Math.round(centerX - boxW / 2))
  );
  const clampedTop = Math.max(
    topSafeMargin,
    Math.min(
      stageH - Math.min(maxH, Math.max(measured.h, 64)) - 8,
      Math.round(centerY - Math.min(maxH, Math.max(measured.h, 64)) / 2)
    )
  );

  const finalLeft = clampedLeft + dragOffset.x;
  const finalTop = clampedTop + dragOffset.y;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setMeasured({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [boxW, bubble.text, shape, zoomFactor]);

  // Geometria da cauda/ponteiro SVG apontando EXATAMENTE para quem fala (apenas se houver tailPoint real!)
  const bubbleCx = finalLeft + measured.w / 2;
  const bubbleCy = finalTop + measured.h / 2;
  const hasRealTail = Boolean(!isCaption && bubble.tailPoint);
  const tailX = bubble.tailPoint
    ? pageOffsetX + bubble.tailPoint.x * pageW
    : bubbleCx;
  const tailY = bubble.tailPoint ? bubble.tailPoint.y * pageH : bubbleCy;

  const tdx = tailX - bubbleCx;
  const tdy = tailY - bubbleCy;
  const tDist = Math.hypot(tdx, tdy);
  const showTail = hasRealTail && tDist > 16;

  const ux = tDist > 0 ? tdx / tDist : 0;
  const uy = tDist > 0 ? tdy / tDist : 1;
  const px = -uy;
  const py = ux;

  // Base da cauda saindo suavemente do corpo do balão (sem costura feia!)
  const outerSpread = Math.min(13, Math.max(7, measured.w * 0.065));
  const innerSpread = Math.max(4, outerSpread - 2.4);

  const o1x = bubbleCx + px * outerSpread;
  const o1y = bubbleCy + py * outerSpread;
  const o2x = bubbleCx - px * outerSpread;
  const o2y = bubbleCy - py * outerSpread;

  // Ponto interno da cauda para apagar a borda do balão e fundir o rabo de forma contínua
  const i1x = bubbleCx + px * innerSpread;
  const i1y = bubbleCy + py * innerSpread;
  const i2x = bubbleCx - px * innerSpread;
  const i2y = bubbleCy - py * innerSpread;
  const innerTipX = bubbleCx + tdx * 0.94;
  const innerTipY = bubbleCy + tdy * 0.94;

  const baseFontPx = isLong ? 10.5 : isMedium ? 11.5 : 12.5;
  const fontSizePx = Math.max(
    8.5,
    Math.min(18, +(baseFontPx * zoomFactor).toFixed(1))
  );

  // Padding adaptado ao formato real (oval/cloud/burst precisam de margem interna para não cortar texto)
  const padClass = isBurst
    ? "px-6 py-4 leading-tight"
    : isThought
      ? "px-6 py-4 leading-snug"
      : shape === "oval"
        ? isLong
          ? "px-5 py-3 leading-tight"
          : "px-6 py-3.5 leading-snug"
        : isLong
          ? "px-3 py-2 leading-tight"
          : "px-3.5 py-2.5 leading-snug";

  const useSvgBody = isBurst || isThought;

  return (
    <>
      {/* Camada 1 (atrás do balão): Contorno externo da cauda apontando para quem fala */}
      {showTail && (
        <svg
          width={stageW}
          height={stageH}
          viewBox={`0 0 ${stageW} ${stageH}`}
          style={{ zIndex: zIndexBase - 1 }}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          {isThought ? (
            [0.44, 0.67, 0.87].map((t, i) => (
              <circle
                key={i}
                cx={bubbleCx + tdx * t}
                cy={bubbleCy + tdy * t}
                r={7.5 - i * 2}
                fill={bgColor}
                stroke={borderColor}
                strokeWidth="2"
              />
            ))
          ) : (
            <polygon
              points={`${o1x.toFixed(1)},${o1y.toFixed(1)} ${tailX.toFixed(1)},${tailY.toFixed(1)} ${o2x.toFixed(1)},${o2y.toFixed(1)}`}
              fill={bgColor}
              stroke={borderColor}
              strokeWidth="4.2"
              strokeLinejoin="round"
            />
          )}
        </svg>
      )}

      {/* Camada 2: Corpo do balão (formato + cor fiel + arrastável) */}
      <div
        ref={boxRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onResetPosition();
        }}
        style={{
          left: `${finalLeft}px`,
          top: `${finalTop}px`,
          width: `${boxW}px`,
          maxHeight: `${maxH}px`,
          zIndex: zIndexBase,
          ...(useSvgBody
            ? { color: textColor }
            : {
                backgroundColor: bgColor,
                color: textColor,
                borderColor,
              }),
        }}
        title="Arraste para mover o balão (duplo toque centraliza)"
        className={`hq-bubble-popout pointer-events-auto cursor-grab active:cursor-grabbing touch-none absolute text-center tracking-tight ${padClass} ${
          useSvgBody
            ? "overflow-visible"
            : isCaption
              ? "rounded-[2px] border-2 font-semibold overflow-y-auto shadow-lg"
              : shape === "rounded_rect"
                ? "rounded-2xl border-2 font-bold uppercase overflow-y-auto shadow-lg"
                : "rounded-[50%] border-2 font-bold uppercase overflow-y-auto shadow-lg"
        } ${isThought ? "italic font-medium" : ""} ${isBurst ? "font-black uppercase" : ""}`}
      >
        {/* Fundo SVG fiel para balão de GRITO (pontiagudo) ou PENSAMENTO (nuvem fofa) */}
        {useSvgBody && measured.w > 20 && measured.h > 20 && (
          <svg
            width={measured.w}
            height={measured.h}
            viewBox={`0 0 ${measured.w} ${measured.h}`}
            className="pointer-events-none absolute inset-0 w-full h-full overflow-visible drop-shadow-md"
          >
            {isBurst ? (
              <polygon
                points={buildStarburstPolygon(measured.w, measured.h, 16)}
                fill={bgColor}
                stroke={borderColor}
                strokeWidth="2.8"
                strokeLinejoin="miter"
              />
            ) : (
              <path
                d={buildCloudPath(measured.w, measured.h)}
                fill={bgColor}
                stroke={borderColor}
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            )}
          </svg>
        )}

        <span
          style={{ fontSize: `${fontSizePx}px` }}
          className="relative z-10 block break-words"
        >
          {bubble.text}
        </span>
      </div>

      {/* Camada 3 (sobre a borda do balão): Preenchimento interno da cauda para fundir sem costura! */}
      {showTail && !isThought && !useSvgBody && (
        <svg
          width={stageW}
          height={stageH}
          viewBox={`0 0 ${stageW} ${stageH}`}
          style={{ zIndex: zIndexBase + 1 }}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          <polygon
            points={`${i1x.toFixed(1)},${i1y.toFixed(1)} ${innerTipX.toFixed(1)},${innerTipY.toFixed(1)} ${i2x.toFixed(1)},${i2y.toFixed(1)}`}
            fill={bgColor}
            stroke="none"
          />
        </svg>
      )}
    </>
  );
}
