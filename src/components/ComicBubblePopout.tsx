"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BubbleBox,
  BubbleShape,
  sampleBubbleStyleFromCanvas,
} from "@/lib/bubbleDetector";

interface ComicBubblePopoutProps {
  bubble: BubbleBox;
  /** Canvas real da página para amostrar cor exata de fundo/texto/borda e formato dos cantos */
  sourceCanvas?: HTMLCanvasElement | null;
  stageW: number;
  stageH: number;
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

function buildStarburstPolygon(w: number, h: number, spikes = 16): string {
  const cx = w / 2;
  const cy = h / 2;
  const rxOuter = w / 2 + 6;
  const ryOuter = h / 2 + 6;
  const rxInner = w / 2 - 3;
  const ryInner = h / 2 - 3;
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
  const rx = w / 2 + 2;
  const ry = h / 2 + 2;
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
    const p2 = points[(i + 1) % bumps];
    const midAngle = (Math.PI * 2 * (i + 0.5)) / bumps;
    const ctrlX = cx + Math.cos(midAngle) * (rx + 10);
    const ctrlY = cy + Math.sin(midAngle) * (ry + 10);
    d += ` Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return `${d} Z`;
}

function buildWavyPath(w: number, h: number): string {
  const cx = w / 2;
  const cy = h / 2;
  const rxBase = w / 2 + 4;
  const ryBase = h / 2 + 4;
  const steps = 48;
  const pts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (Math.PI * 2 * i) / steps;
    const wave = 1 + 0.045 * Math.sin(a * 12) + 0.025 * Math.cos(a * 19);
    const x = cx + Math.cos(a) * rxBase * wave;
    const y = cy + Math.sin(a) * ryBase * wave;
    pts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `${pts.join(" ")} Z`;
}

export function ComicBubblePopout({
  bubble,
  sourceCanvas,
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
    w: 190,
    h: 68,
  });

  // Amostrar cores e cantos diretamente dos pixels REAIS do quadrinho (elimina alucinação de cor/formato da IA!)
  const sampled = useMemo(
    () => sampleBubbleStyleFromCanvas(sourceCanvas, bubble),
    [sourceCanvas, bubble]
  );

  let shape: BubbleShape =
    bubble.shape ||
    (bubble.kind === "narration"
      ? "caption"
      : bubble.kind === "thought"
        ? "cloud"
        : bubble.kind === "shout"
          ? "burst"
          : "oval");

  // Corrigir confusão entre caixa quadrada (caption), balão oval, balão eletrônico (Homem de Ferro) e ondulado
  if (sampled && shape !== "floating_text") {
    if (sampled.textColor === "#991b1b" && shape === "oval") {
      // Falas eletrônicas/armadura (ex: Homem de Ferro) usam retângulo arredondado!
      shape = "rounded_rect";
    } else if (
      sampled.isRectangularBox &&
      (shape === "oval" || shape === "wavy" || shape === "cloud")
    ) {
      shape = "caption";
    } else if (shape === "caption" && !sampled.isRectangularBox) {
      shape = "oval";
    }
  }

  const isFloatingText = shape === "floating_text";
  const isCaption =
    !isFloatingText && (shape === "caption" || (bubble.kind === "narration" && sampled?.isRectangularBox !== false));
  const isThought = shape === "cloud" || bubble.kind === "thought";
  const isBurst = shape === "burst" || bubble.kind === "shout";
  const isWavy = shape === "wavy";

  // Cores 100% fiéis aos pixels reais da página (fallback para cor da IA se canvas não disponível)
  const bgColor =
    sampled?.bgColor || bubble.bgColor || (isCaption ? "#fef08a" : "#ffffff");
  const bgLum = hexLuminance(bgColor);
  let textColor =
    sampled?.textColor ||
    bubble.textColor ||
    (bgLum < 0.42 ? "#ffffff" : "#09090b");
  const txtLum = hexLuminance(textColor);
  if (!isFloatingText && Math.abs(bgLum - txtLum) < 0.24) {
    textColor = bgLum < 0.45 ? "#ffffff" : "#09090b";
  }
  const borderColor =
    sampled?.borderColor ||
    bubble.borderColor ||
    (isBurst ? "#dc2626" : bgLum < 0.25 ? "#52525b" : "#09090b");

  // Preservar proporção aproximada do balão original sem nunca quebrar palavras no meio!
  const txt = bubble.text || "";
  const txtLen = txt.length;
  const isLong = txtLen > 160;
  const isMedium = txtLen > 75 && txtLen <= 160;
  const baseFontPx = isFloatingText
    ? 13
    : isLong
      ? 10
      : isMedium
        ? 11
        : 12;
  const fontSizePx = Math.max(
    8.5,
    Math.min(18, +(baseFontPx * zoomFactor).toFixed(1))
  );

  // Garantir largura mínima suficiente para a maior palavra inteira caber sem cortar (ex: "CONSEGUIMOS!")
  const longestWordLen = txt
    .split(/\s+/)
    .reduce((max, w) => Math.max(max, w.length), 0);
  const padHorizontalPx = isFloatingText
    ? 16
    : shape === "oval" || isBurst || isThought
      ? 52
      : 30;
  const minWidthForWord = Math.ceil(
    longestWordLen * fontSizePx * 0.72 + padHorizontalPx
  );

  const origW = bubble.w * pageW;
  const origH = bubble.h * pageH;
  const origRatio = origW / Math.max(origH, 12);

  const ratioBoost = origRatio > 1.8 ? 1.15 : origRatio < 0.85 ? 0.92 : 1;
  const rawScaledW = Math.round(origW * 1.7 * ratioBoost);
  const minW = Math.max(
    minWidthForWord,
    isLong ? 220 : isMedium ? 175 : 135
  );
  const maxW = Math.min(stageW - 20, pageW * (isLong ? 0.9 : 0.84));
  const boxW = Math.min(
    stageW - 16,
    Math.max(
      minWidthForWord,
      Math.round(Math.min(maxW, Math.max(minW, rawScaledW)) * zoomFactor)
    )
  );
  const maxH = Math.round(stageH * Math.min(0.48, 0.38 * zoomFactor));

  const centerX = pageOffsetX + (bubble.x + bubble.w / 2) * pageW;
  const centerY = (bubble.y + bubble.h / 2) * pageH;

  const clampedLeft = Math.max(
    10,
    Math.min(stageW - boxW - 10, Math.round(centerX - boxW / 2))
  );
  const clampedTop = Math.max(
    topSafeMargin,
    Math.min(
      stageH - Math.min(maxH, Math.max(measured.h, 64)) - 10,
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

  // Geometria da cauda/ponteiro SVG apontando para quem fala — SEMPRE ATRÁS DO TEXTO e sempre visível fora da borda!
  const bubbleCx = finalLeft + measured.w / 2;
  const bubbleCy = finalTop + measured.h / 2;
  const hasRealTail = Boolean(!isCaption && !isFloatingText && bubble.tailPoint);
  const rawTailX = bubble.tailPoint
    ? pageOffsetX + bubble.tailPoint.x * pageW
    : bubbleCx;
  const rawTailY = bubble.tailPoint ? bubble.tailPoint.y * pageH : bubbleCy;

  // Direção real do balão original até quem fala (para o caso de o pop-out ampliado cobrir a ponta original)
  const origDirX = rawTailX - centerX;
  const origDirY = rawTailY - centerY;
  const origDirLen = Math.hypot(origDirX, origDirY);

  const rawDx = rawTailX - bubbleCx;
  const rawDy = rawTailY - bubbleCy;
  const rawDist = Math.hypot(rawDx, rawDy);

  // Verificar se o balão ampliado acabou cobrindo a ponta original: se sim, projetar a ponta 18px para fora da borda na direção exata de quem fala!
  const rx = Math.max(20, measured.w / 2);
  const ry = Math.max(14, measured.h / 2);
  const normEllipseDist = Math.hypot(rawDx / rx, rawDy / ry);

  let tailX = rawTailX;
  let tailY = rawTailY;
  if (hasRealTail && normEllipseDist < 1.28) {
    const dirX = rawDist > 4 ? rawDx / rawDist : origDirLen > 1 ? origDirX / origDirLen : 0;
    const dirY = rawDist > 4 ? rawDy / rawDist : origDirLen > 1 ? origDirY / origDirLen : 1;
    // Raio da elipse nessa direção + 18px para a ponta sempre aparecer apontando para quem fala
    const edgeRadius = 1 / Math.hypot(dirX / rx, dirY / ry);
    const minTipDist = edgeRadius + 18;
    tailX = bubbleCx + dirX * minTipDist;
    tailY = bubbleCy + dirY * minTipDist;
  }

  const tdx = tailX - bubbleCx;
  const tdy = tailY - bubbleCy;
  const tDist = Math.hypot(tdx, tdy);
  const showTail = hasRealTail && tDist > 12;

  const ux = tDist > 0 ? tdx / tDist : 0;
  const uy = tDist > 0 ? tdy / tDist : 1;
  const px = -uy;
  const py = ux;

  const outerSpread = Math.min(12, Math.max(6.5, measured.w * 0.06));
  const o1x = bubbleCx + px * outerSpread;
  const o1y = bubbleCy + py * outerSpread;
  const o2x = bubbleCx - px * outerSpread;
  const o2y = bubbleCy - py * outerSpread;

  const padClass = isFloatingText
    ? "px-2 py-1 leading-tight"
    : isBurst
      ? "px-5 py-3.5 leading-tight"
      : isThought
        ? "px-5 py-3.5 leading-snug"
        : shape === "oval"
          ? isLong
            ? "px-5 py-3 leading-tight"
            : "px-6 py-3.5 leading-snug"
          : isLong
            ? "px-3 py-2 leading-tight"
            : "px-3.5 py-2.5 leading-snug";

  const useSvgBody = isBurst || isThought || isWavy;

  // Texto de localização / letreiro sem balão (ex: "WAKANDA. NECRÓPOLE...") — zoom direto no texto com contorno preto!
  if (isFloatingText) {
    return (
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
          zIndex: zIndexBase,
        }}
        title="Arraste para mover o texto (duplo toque centraliza)"
        className="hq-bubble-popout pointer-events-auto cursor-grab active:cursor-grabbing touch-none absolute text-left px-2 py-1"
      >
        <span
          style={{
            fontSize: `${fontSizePx}px`,
            color: "#ffffff",
            textShadow:
              "-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 6px rgba(0,0,0,0.95)",
          }}
          className="block font-black uppercase tracking-wide leading-tight"
        >
          {bubble.text}
        </span>
      </div>
    );
  }

  return (
    <>
      {/* Cauda SVG (zIndex abaixo do corpo/texto — NUNCA cobre nenhuma letra!) */}
      {showTail && (
        <svg
          width={stageW}
          height={stageH}
          viewBox={`0 0 ${stageW} ${stageH}`}
          style={{ zIndex: zIndexBase - 1 }}
          className="pointer-events-none absolute inset-0 overflow-visible"
        >
          {isThought ? (
            [0.46, 0.68, 0.88].map((t, i) => (
              <circle
                key={i}
                cx={bubbleCx + tdx * t}
                cy={bubbleCy + tdy * t}
                r={7 - i * 2}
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
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
          )}
        </svg>
      )}

      {/* Corpo do balão (formato + cor fiel + arrastável) */}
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
        {/* Fundo SVG expandido para fora do texto (nuvem ou grito — nunca corta as letras nas bordas!) */}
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
                strokeWidth="2.6"
                strokeLinejoin="miter"
              />
            ) : isWavy ? (
              <path
                d={buildWavyPath(measured.w, measured.h)}
                fill={bgColor}
                stroke={borderColor}
                strokeWidth="2.4"
                strokeLinejoin="round"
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
          style={{
            fontSize: `${fontSizePx}px`,
            overflowWrap: "normal",
            wordBreak: "normal",
          }}
          className="relative z-10 block"
        >
          {bubble.text}
        </span>
      </div>
    </>
  );
}
