import { detectPanelsFromRgba, PanelBox } from "@/lib/panelDetector";

export interface BubbleMask {
  width: number;
  height: number;
  /** 255 = dentro do balão (+ borda preta), 0 = fora (transparente) */
  alpha: Uint8Array;
}

export type BubbleKind = "speech" | "thought" | "narration" | "shout";
export type BubbleShape =
  | "oval"
  | "rounded_rect"
  | "cloud"
  | "burst"
  | "wavy"
  | "caption"
  | "floating_text";

export interface BubbleBox {
  /** Coordenadas normalizadas (0..1) relativas à imagem da página */
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
  panelIndex: number;
  /** Texto transcrito/reconstruído pela IA (para leitura nítida em scans borrados) */
  text?: string;
  kind?: BubbleKind;
  shape?: BubbleShape;
  /** Cores originais do balão/caixa de narração (ex: amarelo, preto, branco, rosa) */
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  /** Ponto normalizado (0..1) para onde a ponta/rabo do balão aponta (quem está falando!) */
  tailPoint?: { x: number; y: number };
  source?: "ai" | "local";
  /** Máscara exata da silhueta do balão para recorte sem fundo atrás */
  mask?: BubbleMask;
}

interface VerifiedCandidate {
  mx0: number;
  my0: number;
  mw: number;
  mh: number;
  mask: BubbleMask;
}

const BUBBLE_ANALYSIS_MAX_WIDTH = 480;

function isBrightBubblePixel(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = maxC - minC;
  // Balões brancos nítidos OU caixas de narração pastel muito claras (ex: rosa Spider-Gwen, amarelo Deadpool)
  return (lum >= 220 && sat <= 38) || (lum >= 206 && sat <= 82);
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
  return lum <= 120 || bgLum - lum >= 60;
}

/**
 * Detecta especificamente BALÕES DE FALA e CAIXAS DE NARRAÇÃO em uma página de HQ.
 *
 * Combina 3 verificações:
 * 1. Flood-fill exterior -> garante que apenas tinta VERDADEIRAMENTE ENCLAUSURADA conta (elimina dentes, letra "C", nuvens).
 * 2. Contagem de LETRAS individuais enclausuradas (pequenos componentes de tinta de tamanho de letra, >= 6 letras) -> elimina areia, terra e rachaduras.
 * 3. Solidez calculada no NÚCLEO do balão (ignorando a cauda fina de fala) -> captura balões com cauda comprida como "NÃO IRIA LHE FAZER MAL!".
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

  const compId = new Int32Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const verified: VerifiedCandidate[] = [];

  const minW = Math.max(18, Math.floor(width * 0.05));
  const maxW = Math.floor(width * 0.54);
  const minH = Math.max(12, Math.floor(height * 0.022));
  const maxH = Math.floor(height * 0.36); // Permite balões com cauda longa apontando para o personagem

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
      let sumLum = 0;
      let sumLumSq = 0;
      let touchesEdge = false;

      while (head < tail) {
        const idx = queue[head++];
        const cx = idx % width;
        const cy = (idx - cx) / width;
        count += 1;
        const po = idx * 4;
        const r = data[po];
        const g = data[po + 1];
        const b = data[po + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumR += r;
        sumG += g;
        sumB += b;
        sumLum += lum;
        sumLumSq += lum * lum;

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

      // 1. Uniformidade do fundo: balões têm cor chapada (baixa variância); areia/rocha têm textura/sombra
      const avgLum = sumLum / count;
      const lumVar = Math.max(0, sumLumSq / count - avgLum * avgLum);
      const lumStd = Math.sqrt(lumVar);
      const bgR = sumR / count;
      const bgG = sumG / count;
      const bgB = sumB / count;
      const bgSat = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);

      // Se o fundo não é branco puro (ex: areia/bege), exige uniformidade ainda mais rigorosa
      if (bgSat > 24 && lumStd > 11.5) continue;
      if (lumStd > 17) continue;

      // 2. Flood-fill EXTERIOR no recorte do candidato
      const pad = 3;
      const mx0 = Math.max(0, x0 - pad);
      const my0 = Math.max(0, y0 - pad);
      const mx1 = Math.min(width - 1, x1 + pad);
      const my1 = Math.min(height - 1, y1 + pad);
      const mw = mx1 - mx0 + 1;
      const mh = my1 - my0 + 1;
      const size = mw * mh;

      const base = new Uint8Array(size);
      for (let ly = 0; ly < mh; ly++) {
        const gy = my0 + ly;
        for (let lx = 0; lx < mw; lx++) {
          const gx = mx0 + lx;
          if (compId[gy * width + gx] === cid) {
            base[ly * mw + lx] = 1;
          }
        }
      }

      const exterior = new Uint8Array(size);
      const eq = new Int32Array(size);
      let eqh = 0;
      let eqt = 0;

      const enqueueExt = (i: number) => {
        if (base[i] === 0 && exterior[i] === 0) {
          exterior[i] = 1;
          eq[eqt++] = i;
        }
      };

      for (let lx = 0; lx < mw; lx++) {
        enqueueExt(lx);
        enqueueExt((mh - 1) * mw + lx);
      }
      for (let ly = 0; ly < mh; ly++) {
        enqueueExt(ly * mw);
        enqueueExt(ly * mw + (mw - 1));
      }

      while (eqh < eqt) {
        const i = eq[eqh++];
        const lx = i % mw;
        const ly = (i - lx) / mw;
        if (lx > 0) enqueueExt(i - 1);
        if (lx < mw - 1) enqueueExt(i + 1);
        if (ly > 0) enqueueExt(i - mw);
        if (ly < mh - 1) enqueueExt(i + mw);
      }

      // 3. Medir largura sólida por linha para isolar o NÚCLEO do balão (ignorando cauda fina!)
      const rowSolidWidths = new Int32Array(mh);
      let maxRowSolidW = 0;
      let solidCount = 0;
      let enclosedInkCount = 0;
      let totalTextTransitions = 0;
      let textLikeRows = 0;

      const enclosedInkMask = new Uint8Array(size);

      for (let ly = 0; ly < mh; ly++) {
        const gy = my0 + ly;
        let rowSolid = 0;
        let rowTransitions = 0;
        let prevInk = false;
        let insideSolid = false;

        for (let lx = 0; lx < mw; lx++) {
          const li = ly * mw + lx;
          if (exterior[li] === 1) {
            insideSolid = false;
            prevInk = false;
            continue;
          }

          rowSolid += 1;
          solidCount += 1;

          let isInk = false;
          if (base[li] === 0) {
            const gx = mx0 + lx;
            const po = (gy * width + gx) * 4;
            isInk = isInteriorLetterInk(
              data[po],
              data[po + 1],
              data[po + 2],
              bgR,
              bgG,
              bgB
            );
            if (isInk) {
              enclosedInkCount += 1;
              enclosedInkMask[li] = 1;
            }
          }

          if (insideSolid && isInk !== prevInk) {
            rowTransitions += 1;
          }
          insideSolid = true;
          prevInk = isInk;
        }

        rowSolidWidths[ly] = rowSolid;
        if (rowSolid > maxRowSolidW) maxRowSolidW = rowSolid;
        totalTextTransitions += rowTransitions;
        if (rowTransitions >= 4) {
          textLikeRows += 1;
        }
      }

      if (maxRowSolidW < minW || solidCount <= 0) continue;

      // Solidez do NÚCLEO (apenas linhas com largura >= 32% da largura máxima — ignora caudas longas!)
      let coreRows = 0;
      let coreSolidPixels = 0;
      for (let ly = 0; ly < mh; ly++) {
        if (rowSolidWidths[ly] >= maxRowSolidW * 0.32) {
          coreRows += 1;
          coreSolidPixels += rowSolidWidths[ly];
        }
      }
      if (coreRows < minH * 0.8) continue;

      const coreSolidity = coreSolidPixels / (maxRowSolidW * coreRows);
      if (coreSolidity < 0.58) continue;

      const coreAspect = maxRowSolidW / coreRows;
      if (coreAspect > 5.5 || coreAspect < 0.45) continue;

      const enclosedInkRatio = enclosedInkCount / solidCount;
      if (enclosedInkRatio < 0.02 || enclosedInkRatio > 0.42) continue;
      if (textLikeRows < 3) continue;
      if (totalTextTransitions < 18) continue;

      // 4. CONTAGEM DE LETRAS INDIVIDUAIS ENCLAUSURADAS:
      //    Um balão real tem vários glifos pequenos de letra (w: 1..18px, h: 2..16px);
      //    areia/rochas/rachaduras têm só 2 ou 3 traços longos horizontais!
      const inkVisited = new Uint8Array(size);
      let letterBlobCount = 0;

      for (let ly = 0; ly < mh; ly++) {
        for (let lx = 0; lx < mw; lx++) {
          const start = ly * mw + lx;
          if (!enclosedInkMask[start] || inkVisited[start]) continue;

          let ih = 0;
          let it = 0;
          eq[it++] = start;
          inkVisited[start] = 1;

          let ix0 = lx;
          let iy0 = ly;
          let ix1 = lx;
          let iy1 = ly;
          let icount = 0;

          while (ih < it) {
            const cur = eq[ih++];
            const clx = cur % mw;
            const cly = (cur - clx) / mw;
            icount += 1;
            if (clx < ix0) ix0 = clx;
            if (clx > ix1) ix1 = clx;
            if (cly < iy0) iy0 = cly;
            if (cly > iy1) iy1 = cly;

            if (clx > 0 && enclosedInkMask[cur - 1] && !inkVisited[cur - 1]) {
              inkVisited[cur - 1] = 1;
              eq[it++] = cur - 1;
            }
            if (clx < mw - 1 && enclosedInkMask[cur + 1] && !inkVisited[cur + 1]) {
              inkVisited[cur + 1] = 1;
              eq[it++] = cur + 1;
            }
            if (cly > 0 && enclosedInkMask[cur - mw] && !inkVisited[cur - mw]) {
              inkVisited[cur - mw] = 1;
              eq[it++] = cur - mw;
            }
            if (cly < mh - 1 && enclosedInkMask[cur + mw] && !inkVisited[cur + mw]) {
              inkVisited[cur + mw] = 1;
              eq[it++] = cur + mw;
            }
          }

          const lw = ix1 - ix0 + 1;
          const lh = iy1 - iy0 + 1;
          // Tamanho típico de uma letra ou pequeno grupo de 2 letras coladas em 480px de largura
          if (icount >= 2 && lw <= 22 && lh >= 2 && lh <= 16 && lw / lh <= 4.5) {
            letterBlobCount += 1;
          }
        }
      }

      if (letterBlobCount < 6) continue;

      // 5. Dilatar 2px sobre `exterior === 0` para preservar o contorno preto nítido do balão
      const dilated = new Uint8Array(size);
      for (let ly = 0; ly < mh; ly++) {
        for (let lx = 0; lx < mw; lx++) {
          if (exterior[ly * mw + lx] !== 0) continue;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = ly + dy;
            if (ny < 0 || ny >= mh) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const nx = lx + dx;
              if (nx < 0 || nx >= mw) continue;
              if (dx * dx + dy * dy <= 5) {
                dilated[ny * mw + nx] = 255;
              }
            }
          }
        }
      }

      verified.push({
        mx0,
        my0,
        mw,
        mh,
        mask: { width: mw, height: mh, alpha: dilated },
      });
    }
  }

  // Remover caixas totalmente contidas dentro de outra caixa maior
  const deduped = verified.filter((a, i) => {
    for (let j = 0; j < verified.length; j++) {
      if (i === j) continue;
      const b = verified[j];
      const inside =
        a.mx0 >= b.mx0 - 2 &&
        a.my0 >= b.my0 - 2 &&
        a.mx0 + a.mw <= b.mx0 + b.mw + 2 &&
        a.my0 + a.mh <= b.my0 + b.mh + 2;
      if (inside && b.mw * b.mh > a.mw * a.mh) {
        return false;
      }
    }
    return true;
  });

  const rawBubbles = deduped.map((c) => {
    const x = c.mx0 / width;
    const y = c.my0 / height;
    const w = Math.max(0.04, c.mw / width);
    const h = Math.max(0.025, c.mh / height);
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

    return { x, y, w, h, cx, cy, panelIndex: bestPanelIdx, mask: c.mask };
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
    mask: b.mask,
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

export interface SampledBubbleStyle {
  bgColor: string;
  textColor: string;
  borderColor: string;
  isRectangularBox: boolean;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * Amostra os pixels REAIS do canvas da HQ dentro de um balão
 * com classificação robusta (imune a paredes marrons/cinzas ao redor de balões pequenos
 * e sem texto cinza lavado!).
 */
export function sampleBubbleStyleFromCanvas(
  canvas: HTMLCanvasElement | null | undefined,
  bubble: { x: number; y: number; w: number; h: number }
): SampledBubbleStyle | null {
  if (!canvas || canvas.width < 32 || canvas.height < 32) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const bx = Math.max(0, Math.floor(bubble.x * canvas.width));
  const by = Math.max(0, Math.floor(bubble.y * canvas.height));
  const bw = Math.max(8, Math.min(canvas.width - bx, Math.ceil(bubble.w * canvas.width)));
  const bh = Math.max(8, Math.min(canvas.height - by, Math.ceil(bubble.h * canvas.height)));

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(bx, by, bw, bh);
  } catch {
    return null;
  }

  const data = imgData.data;
  const pixelAt = (px: number, py: number): [number, number, number] => {
    const cx = Math.max(0, Math.min(bw - 1, Math.floor(px)));
    const cy = Math.max(0, Math.min(bh - 1, Math.floor(py)));
    const idx = (cy * bw + cx) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  };

  // 1. Amostrar ESTRITAMENTE DENTRO DE UMA ELIPSE INSCRITA no centro do balão
  // ((dx/rx)² + (dy/ry)² <= 1) — garante matematicamente que ZERO pixels fora do balão sejam lidos!
  let total = 0;
  let whiteCount = 0;
  let blackCount = 0;
  let coloredLightCount = 0;
  let coloredR = 0;
  let coloredG = 0;
  let coloredB = 0;
  let totalInkPixels = 0;
  let inkRG = 0;
  let inkRB = 0;
  let redTintedInkPixels = 0;

  const cx = bw / 2;
  const cy = bh / 2;
  const rx = Math.max(3, bw * 0.34);
  const ry = Math.max(3, bh * 0.34);
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(bw, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(bh, Math.ceil(cy + ry));
  const stepX = Math.max(1, Math.floor((x1 - x0) / 40));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 30));

  for (let py = y0; py < y1; py += stepY) {
    const ndy = (py - cy) / ry;
    for (let px = x0; px < x1; px += stepX) {
      const ndx = (px - cx) / rx;
      // Pular qualquer ponto fora da elipse interna do balão!
      if (ndx * ndx + ndy * ndy > 1) continue;

      const [pr, pg, pb] = pixelAt(px, py);
      total++;

      const maxC = Math.max(pr, pg, pb);
      const minC = Math.min(pr, pg, pb);
      const sat = maxC - minC;
      const lum = (0.2126 * pr + 0.7152 * pg + 0.0722 * pb) / 255;

      if (lum > 0.8 && sat < 40) {
        whiteCount++;
      } else if (lum < 0.16 && sat < 35) {
        blackCount++;
      } else if (lum > 0.62 && sat >= 40) {
        coloredLightCount++;
        coloredR += pr;
        coloredG += pg;
        coloredB += pb;
      }

      // Pixels de tinta das letras (exclui cinzas claros/papel amarelado: lum < 0.62)
      if (lum < 0.62) {
        totalInkPixels++;
        const rg = pr - pg;
        const rb = pr - pb;
        const gbDiff = Math.abs(pg - pb);
        inkRG += rg;
        inkRB += rb;
        // Vermelho/vinho REAL tem G ≈ B (|G-B| <= 20) — rejeita laranja/marrom/amarelo de cenário e pele!
        if (rg >= 24 && rb >= 24 && gbDiff <= 20) {
          redTintedInkPixels++;
        }
      }
    }
  }

  const safeTotal = Math.max(1, total);
  const whiteRatio = whiteCount / safeTotal;
  const blackRatio = blackCount / safeTotal;
  const coloredRatio = coloredLightCount / safeTotal;

  // Decisão limpa de cor de fundo (nunca assume marrom/cinza sujo de parede!)
  let bgColor = "#ffffff";
  let bgR = 255;
  let bgG = 255;
  let bgB = 255;
  let isDarkBg = false;

  if (whiteRatio >= 0.28) {
    bgColor = "#ffffff";
  } else if (coloredRatio >= 0.38) {
    bgR = coloredR / coloredLightCount;
    bgG = coloredG / coloredLightCount;
    bgB = coloredB / coloredLightCount;
    bgColor = rgbToHex(bgR, bgG, bgB);
  } else if (blackRatio >= 0.52 && whiteRatio < 0.22) {
    bgColor = "#111111";
    bgR = 17;
    bgG = 17;
    bgB = 17;
    isDarkBg = true;
  } else {
    bgColor = "#ffffff";
  }

  // 2. Cor do texto: só usa vinho/vermelho quando >= 45% das letras são VERMELHO/VINHO REAL (G ≈ B)
  // Ignora completamente rochas laranjas, pele, dourado e papel quente!
  const avgInkRG = totalInkPixels > 0 ? inkRG / totalInkPixels : 0;
  const avgInkRB = totalInkPixels > 0 ? inkRB / totalInkPixels : 0;
  const isRedLettering =
    !isDarkBg &&
    totalInkPixels >= 8 &&
    avgInkRG >= 18 &&
    avgInkRB >= 18 &&
    redTintedInkPixels / totalInkPixels >= 0.45;

  const textColor = isDarkBg
    ? "#ffffff"
    : isRedLettering
      ? "#991b1b"
      : "#09090b";

  // 3. Cor da borda: acompanha a tinta vermelha/vinho (sem amostrar cantos externos que pegam capas vermelhas!)
  const borderColor = isRedLettering
    ? "#b91c1c"
    : isDarkBg
      ? "#52525b"
      : "#09090b";

  // 4. Caixa retangular vs. oval: só confia nos 4 cantos em balões CLAROS (evita falso-positivo em balão preto sobre fundo escuro!)
  let isRectangularBox = false;
  if (!isDarkBg) {
    const corners: [number, number][] = [
      [0.06 * bw, 0.06 * bh],
      [0.94 * bw, 0.06 * bh],
      [0.06 * bw, 0.94 * bh],
      [0.94 * bw, 0.94 * bh],
    ];
    let cornersMatchingBg = 0;
    for (const [cx, cy] of corners) {
      const [cr, cg, cb] = pixelAt(cx, cy);
      if (Math.hypot(cr - bgR, cg - bgG, cb - bgB) < 42) {
        cornersMatchingBg++;
      }
    }
    isRectangularBox = cornersMatchingBg >= 3;
  }

  return {
    bgColor,
    textColor,
    borderColor,
    isRectangularBox,
  };
}
