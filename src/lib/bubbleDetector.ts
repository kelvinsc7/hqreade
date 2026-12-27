import { detectPanelsFromRgba, PanelBox } from "@/lib/panelDetector";

export interface BubbleBox {
  /** Coordenadas normalizadas (0..1) relativas à imagem da página */
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
  panelIndex: number;
}

interface CandidateBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  brightCount: number;
}

const BUBBLE_ANALYSIS_MAX_WIDTH = 440;

function isBrightBubblePixel(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = maxC - minC;
  // Cobre balões brancos, off-white vintage e caixas de narração pastel (rosa, amarelo, bege, azul claro)
  return lum >= 200 && sat <= 85;
}

function isInteriorLetterInk(
  r: number,
  g: number,
  b: number,
  bgR: number,
  bgG: number,
  bgB: number
): boolean {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  // Tinta escura (texto preto) OU alto contraste em caixas pastel (ex: rosa escuro em caixa rosa clara)
  return lum <= 110 || bgLum - lum >= 62;
}

/**
 * Detecta especificamente BALÕES DE FALA e CAIXAS DE NARRAÇÃO em uma página de HQ
 * usando verificação estrita de TEXTO INTERNO (tinta cercada pelo interior claro do balão,
 * eliminando falsos positivos como nuvens, fumaça, neve ou reflexos) e ordena
 * rigorosamente por ordem de leitura (Quadro -> Cima->Baixo -> Esquerda->Direita).
 */
export function detectSpeechBubblesFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { isCoverPage?: boolean }
): { bubbles: BubbleBox[]; panels: PanelBox[] } {
  const panels = detectPanelsFromRgba(data, width, height, options);

  if (width < 32 || height < 32 || options?.isCoverPage) {
    return { bubbles: [], panels };
  }

  const totalPixels = width * height;
  const brightMask = new Uint8Array(totalPixels);

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    if (isBrightBubblePixel(data[o], data[o + 1], data[o + 2])) {
      brightMask[i] = 1;
    }
  }

  // Connected-components (BFS) nas regiões claras (com rótulo de componente para checar interior exato!)
  const compId = new Int32Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const candidates: CandidateBox[] = [];

  const minW = Math.max(18, Math.floor(width * 0.055));
  const maxW = Math.floor(width * 0.55);
  const minH = Math.max(12, Math.floor(height * 0.024));
  const maxH = Math.floor(height * 0.28);

  let nextComp = 0;

  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const startIdx = y * width + x;
      if (!brightMask[startIdx] || compId[startIdx] !== 0) continue;

      nextComp += 1;
      const cid = nextComp;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      compId[startIdx] = cid;

      let x0 = x;
      let y0 = y;
      let x1 = x;
      let y1 = y;
      let count = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let touchesEdge = false;

      while (head < tail) {
        const idx = queue[head++];
        const cx = idx % width;
        const cy = (idx - cx) / width;
        count += 1;
        const po = idx * 4;
        sumR += data[po];
        sumG += data[po + 1];
        sumB += data[po + 2];

        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
        if (cx <= 1 || cy <= 1 || cx >= width - 2 || cy >= height - 2) {
          touchesEdge = true;
        }

        if (cx > 0) {
          const n = idx - 1;
          if (brightMask[n] && compId[n] === 0) {
            compId[n] = cid;
            queue[tail++] = n;
          }
        }
        if (cx < width - 1) {
          const n = idx + 1;
          if (brightMask[n] && compId[n] === 0) {
            compId[n] = cid;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = idx - width;
          if (brightMask[n] && compId[n] === 0) {
            compId[n] = cid;
            queue[tail++] = n;
          }
        }
        if (cy < height - 1) {
          const n = idx + width;
          if (brightMask[n] && compId[n] === 0) {
            compId[n] = cid;
            queue[tail++] = n;
          }
        }
      }

      if (touchesEdge) continue;

      const bw = x1 - x0 + 1;
      const bh = y1 - y0 + 1;
      if (bw < minW || bw > maxW || bh < minH || bh > maxH) continue;

      const aspect = bw / bh;
      if (aspect > 5.8 || aspect < 0.38) continue;

      const boxArea = bw * bh;
      const fillRatio = count / boxArea;
      if (fillRatio < 0.42) continue;

      const bgR = sumR / count;
      const bgG = sumG / count;
      const bgB = sumB / count;

      // VERIFICAÇÃO ESTRITA DE TEXTO INTERNO:
      // Só conta pixels de tinta que estão ESTRITAMENTE entre o primeiro e o último pixel
      // DESTE componente claro na mesma linha horizontal (nunca conta fundo escuro fora da nuvem/balão!).
      let interiorPixels = 0;
      let interiorInkPixels = 0;
      let totalTextTransitions = 0;
      let textLikeRows = 0;

      for (let py = y0 + 1; py <= y1 - 1; py++) {
        // Achar o span esquerdo..direito deste componente na linha py
        let leftBright = -1;
        let rightBright = -1;
        for (let px = x0; px <= x1; px++) {
          if (compId[py * width + px] === cid) {
            if (leftBright === -1) leftBright = px;
            rightBright = px;
          }
        }

        if (leftBright === -1 || rightBright - leftBright < 8) continue;

        let rowTransitions = 0;
        let prevInk = false;

        for (let px = leftBright + 1; px <= rightBright - 1; px++) {
          const pIdx = py * width + px;
          const po = pIdx * 4;
          interiorPixels += 1;

          const isInk =
            compId[pIdx] !== cid &&
            isInteriorLetterInk(
              data[po],
              data[po + 1],
              data[po + 2],
              bgR,
              bgG,
              bgB
            );

          if (isInk) interiorInkPixels += 1;
          if (px > leftBright + 1 && isInk !== prevInk) {
            rowTransitions += 1;
          }
          prevInk = isInk;
        }

        totalTextTransitions += rowTransitions;
        // Uma linha de texto real dentro do balão tem pelo menos 4 transições (2+ letras)
        if (rowTransitions >= 4) {
          textLikeRows += 1;
        }
      }

      if (interiorPixels <= 0) continue;
      const interiorInkRatio = interiorInkPixels / interiorPixels;

      // Assinatura inequívoca de texto dentro de um balão de fala:
      // - Entre 3% e 42% de tinta estritamente INTERNA
      // - Pelo menos 4 linhas horizontais com múltiplas letras (transições >= 4)
      // - Pelo menos 24 transições totais de letras dentro do balão
      if (interiorInkRatio < 0.03 || interiorInkRatio > 0.42) continue;
      if (textLikeRows < 4) continue;
      if (totalTextTransitions < 24) continue;

      candidates.push({ x0, y0, x1, y1, brightCount: count });
    }
  }

  // Remover caixas totalmente contidas dentro de outra caixa maior
  const deduped = candidates.filter((a, i) => {
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const b = candidates[j];
      const inside =
        a.x0 >= b.x0 - 2 &&
        a.y0 >= b.y0 - 2 &&
        a.x1 <= b.x1 + 2 &&
        a.y1 <= b.y1 + 2;
      if (inside) {
        const areaA = (a.x1 - a.x0) * (a.y1 - a.y0);
        const areaB = (b.x1 - b.x0) * (b.y1 - b.y0);
        if (areaB > areaA) return false;
      }
    }
    return true;
  });

  // Converter para coordenadas normalizadas (0..1) com leve margem de respiro (1.8%)
  const padNormX = 0.018;
  const padNormY = 0.014;

  const rawBubbles = deduped.map((c) => {
    const x = Math.max(0, c.x0 / width - padNormX);
    const y = Math.max(0, c.y0 / height - padNormY);
    const x2 = Math.min(1, c.x1 / width + padNormX);
    const y2 = Math.min(1, c.y1 / height + padNormY);
    const w = Math.max(0.05, x2 - x);
    const h = Math.max(0.03, y2 - y);
    const cx = x + w / 2;
    const cy = y + h / 2;

    let bestPanelIdx = 0;
    let bestDist = Infinity;
    for (let pIdx = 0; pIdx < panels.length; pIdx++) {
      const p = panels[pIdx];
      if (cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h) {
        bestPanelIdx = pIdx;
        bestDist = 0;
        break;
      }
      const dx = Math.max(p.x - cx, 0, cx - (p.x + p.w));
      const dy = Math.max(p.y - cy, 0, cy - (p.y + p.h));
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        bestPanelIdx = pIdx;
      }
    }

    return { x, y, w, h, cx, cy, panelIndex: bestPanelIdx };
  });

  // Ordenar estritamente: Quadro -> Cima->Baixo (tolerância 4.5%) -> Esquerda->Direita
  rawBubbles.sort((a, b) => {
    if (a.panelIndex !== b.panelIndex) return a.panelIndex - b.panelIndex;
    const sameRow = Math.abs(a.y - b.y) < 0.045;
    if (sameRow) return a.x - b.x;
    return a.y - b.y;
  });

  const bubbles: BubbleBox[] = rawBubbles.map((b, idx) => ({
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    index: idx,
    panelIndex: b.panelIndex,
  }));

  return { bubbles, panels };
}

export function detectSpeechBubblesFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  options?: { isCoverPage?: boolean }
): { bubbles: BubbleBox[]; panels: PanelBox[] } {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (sw < 32 || sh < 32) {
    return {
      bubbles: [],
      panels: [{ x: 0, y: 0, w: 1, h: 1, index: 0 }],
    };
  }

  const scale = Math.min(1, BUBBLE_ANALYSIS_MAX_WIDTH / sw);
  const aw = Math.max(32, Math.floor(sw * scale));
  const ah = Math.max(32, Math.floor(sh * scale));

  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = aw;
  tempCanvas.height = ah;
  const ctx = tempCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      bubbles: [],
      panels: [{ x: 0, y: 0, w: 1, h: 1, index: 0 }],
    };
  }

  ctx.drawImage(sourceCanvas, 0, 0, aw, ah);
  const imageData = ctx.getImageData(0, 0, aw, ah);

  return detectSpeechBubblesFromRgba(imageData.data, aw, ah, options);
}
