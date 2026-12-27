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
  // Cobre balões brancos, off-white vintage e caixas de narração pastel (rosa Spider-Gwen, amarelo Deadpool, bege, azul claro)
  return lum >= 188 && sat <= 95;
}

function isContrastInkPixel(
  r: number,
  g: number,
  b: number,
  bgR: number,
  bgG: number,
  bgB: number
): boolean {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  // Texto preto clássico OU texto colorido (ex: rosa escuro em caixa rosa clara)
  return lum <= 118 || bgLum - lum >= 48;
}

/**
 * Detecta especificamente BALÕES DE FALA e CAIXAS DE NARRAÇÃO em uma página de HQ
 * e os ordena na ordem exata de leitura (respeitando a ordem dos quadros!).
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

  // Connected-components (BFS) nas regiões claras para achar o interior de cada balão
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const candidates: CandidateBox[] = [];

  const minW = Math.max(16, Math.floor(width * 0.055));
  const maxW = Math.floor(width * 0.58);
  const minH = Math.max(12, Math.floor(height * 0.024));
  const maxH = Math.floor(height * 0.30);

  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const startIdx = y * width + x;
      if (!brightMask[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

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

        // 4 vizinhos
        if (cx > 0) {
          const n = idx - 1;
          if (brightMask[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx < width - 1) {
          const n = idx + 1;
          if (brightMask[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = idx - width;
          if (brightMask[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy < height - 1) {
          const n = idx + width;
          if (brightMask[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      if (touchesEdge) continue;

      const bw = x1 - x0 + 1;
      const bh = y1 - y0 + 1;
      if (bw < minW || bw > maxW || bh < minH || bh > maxH) continue;

      const aspect = bw / bh;
      if (aspect > 6.0 || aspect < 0.35) continue;

      const boxArea = bw * bh;
      const fillRatio = count / boxArea;
      // Balões/caixas têm preenchimento compacto (evita sarjetas em L ou nuvens finas)
      if (fillRatio < 0.38) continue;

      // Verificar presença de TEXTO (tinta escura + várias transições claro<->escuro) dentro da caixa
      const padX = Math.max(2, Math.floor(bw * 0.08));
      const padY = Math.max(2, Math.floor(bh * 0.1));
      const ix0 = x0 + padX;
      const ix1 = Math.max(ix0 + 1, x1 - padX);
      const iy0 = y0 + padY;
      const iy1 = Math.max(iy0 + 1, y1 - padY);

      const bgR = sumR / count;
      const bgG = sumG / count;
      const bgB = sumB / count;

      let inkPixels = 0;
      let brightPixels = 0;
      let innerArea = 0;
      let transitions = 0;

      for (let py = iy0; py <= iy1; py++) {
        let prevInk = false;
        for (let px = ix0; px <= ix1; px++) {
          const pIdx = py * width + px;
          const po = pIdx * 4;
          innerArea += 1;
          const isInk = isContrastInkPixel(
            data[po],
            data[po + 1],
            data[po + 2],
            bgR,
            bgG,
            bgB
          );
          if (isInk) inkPixels += 1;
          if (brightMask[pIdx] === 1) brightPixels += 1;
          if (px > ix0 && isInk !== prevInk) {
            transitions += 1;
          }
          prevInk = isInk;
        }
      }

      if (innerArea <= 0) continue;
      const inkRatio = inkPixels / innerArea;
      const innerBrightRatio = brightPixels / innerArea;

      // Texto real dentro de balão tem entre 2.5% e 46% de tinta escura,
      // fundo majoritariamente claro (>= 35%) e muitas transições horizontais de letras
      if (inkRatio < 0.025 || inkRatio > 0.46) continue;
      if (innerBrightRatio < 0.35) continue;
      if (transitions < 14) continue;

      candidates.push({ x0, y0, x1, y1, brightCount: count });
    }
  }

  // Remover caixas totalmente contidas dentro de outra caixa maior (ex: interior de letras O/D)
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

  // Converter para coordenadas normalizadas (0..1) com margem confortável (2%) ao redor do balão
  const padNormX = 0.022;
  const padNormY = 0.016;

  const rawBubbles = deduped.map((c) => {
    const x = Math.max(0, c.x0 / width - padNormX);
    const y = Math.max(0, c.y0 / height - padNormY);
    const x2 = Math.min(1, c.x1 / width + padNormX);
    const y2 = Math.min(1, c.y1 / height + padNormY);
    const w = Math.max(0.05, x2 - x);
    const h = Math.max(0.03, y2 - y);
    const cx = x + w / 2;
    const cy = y + h / 2;

    // Vincular o balão ao quadro correspondente (para garantir ordem perfeita de leitura!)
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

  // Ordenar estritamente:
  // 1) Por ordem do Quadro (Panel 1 -> Panel 2 -> Panel 3...)
  // 2) Dentro do mesmo quadro: de cima para baixo (com tolerância de linha 4.5%) e esquerda para direita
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

/**
 * Helper para rodar no navegador direto sobre um HTMLCanvasElement renderizado.
 */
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
