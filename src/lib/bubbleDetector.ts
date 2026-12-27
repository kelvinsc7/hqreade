import { detectPanelsFromRgba, PanelBox } from "@/lib/panelDetector";

export interface BubbleMask {
  width: number;
  height: number;
  /** 255 = dentro do balão (+ borda preta), 0 = fora (transparente) */
  alpha: Uint8Array;
}

export interface BubbleBox {
  /** Coordenadas normalizadas (0..1) relativas à imagem da página */
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
  panelIndex: number;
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

const BUBBLE_ANALYSIS_MAX_WIDTH = 440;

function isBrightBubblePixel(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = maxC - minC;
  // Balões brancos puros OU caixas de narração pastel (rosa, amarelo claro, bege claro)
  return (lum >= 216 && sat <= 42) || (lum >= 202 && sat <= 78);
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
  return lum <= 115 || bgLum - lum >= 65;
}

/**
 * Detecta especificamente BALÕES DE FALA e CAIXAS DE NARRAÇÃO em uma página de HQ.
 *
 * Usa verificação por BURACOS VERDADEIRAMENTE ENCLAUSURADOS (exterior flood-fill):
 * - Letras reais dentro de um balão são ilhas escuras 100% cercadas pelo fundo claro do balão.
 * - Letras gigantes vazadas (ex: "C"), dentes de monstros (VVVV), nuvens côncavas ou rochas
 *   NÃO possuem buracos de texto enclausurados e são descartados automaticamente.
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

  const minW = Math.max(18, Math.floor(width * 0.055));
  const maxW = Math.floor(width * 0.52);
  const minH = Math.max(12, Math.floor(height * 0.022));
  const maxH = Math.floor(height * 0.26);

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

      const aspect = bw / bh;
      if (aspect > 5.5 || aspect < 0.4) continue;

      // 1. Verificar uniformidade do fundo do balão (balões têm preenchimento chapado,
      //    enquanto nuvens/rochas/pele têm sombreamento com variância alta)
      const avgLum = sumLum / count;
      const lumVar = Math.max(0, sumLumSq / count - avgLum * avgLum);
      const lumStd = Math.sqrt(lumVar);
      if (lumStd > 19) continue;

      const bgR = sumR / count;
      const bgG = sumG / count;
      const bgB = sumB / count;

      // 2. Flood-fill EXTERIOR no recorte do candidato para separar:
      //    - exterior = 1 (tudo fora do contorno do balão, incluindo concavidades de "C", dentes, nuvens)
      //    - exterior = 0 (interior sólido do balão + letras enclausuradas lá dentro!)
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

      // 3. Calcular solidez da forma (balões ovais/retangulares preenchem >= 52% da bounding box)
      let solidCount = 0;
      let enclosedInkCount = 0;
      let totalTextTransitions = 0;
      let textLikeRows = 0;

      for (let ly = 0; ly < mh; ly++) {
        const gy = my0 + ly;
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

          solidCount += 1;
          const isHole = base[li] === 0;
          let isInk = false;

          if (isHole) {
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
            if (isInk) enclosedInkCount += 1;
          }

          if (insideSolid && isInk !== prevInk) {
            rowTransitions += 1;
          }
          insideSolid = true;
          prevInk = isInk;
        }

        totalTextTransitions += rowTransitions;
        if (rowTransitions >= 4) {
          textLikeRows += 1;
        }
      }

      const solidity = solidCount / (bw * bh);
      if (solidity < 0.52) continue;

      const enclosedInkRatio = solidCount > 0 ? enclosedInkCount / solidCount : 0;

      // Assinatura inequívoca de texto ENCLAUSURADO dentro de um balão de fala:
      // - Entre 2.5% e 42% de tinta estritamente enclausurada (letras isoladas dentro do balão)
      // - Pelo menos 4 linhas horizontais com múltiplas letras
      // - Pelo menos 20 transições totais de letras dentro do interior sólido
      if (enclosedInkRatio < 0.025 || enclosedInkRatio > 0.42) continue;
      if (textLikeRows < 4) continue;
      if (totalTextTransitions < 20) continue;

      // 4. Dilatar 2px sobre `exterior === 0` para preservar o contorno preto nítido do balão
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
