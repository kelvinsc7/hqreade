export interface PanelBox {
  /** Coordenadas normalizadas (0..1) relativas à imagem da página */
  x: number;
  y: number;
  w: number;
  h: number;
  index: number;
}

interface PixelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface GutterProfile {
  r: number;
  g: number;
  b: number;
}

const ANALYSIS_MAX_WIDTH = 360;

/**
 * Estima a cor dominante das margens (sarjeta/gutter) da página —
 * funciona tanto em HQs com fundo branco, preto ou papel amarelado antigo.
 */
function detectGutterColor(
  data: Uint8ClampedArray,
  width: number,
  height: number
): GutterProfile {
  // Amostrar bordas (topo, base, esquerda, direita) e quantizar em buckets de 16
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();

  const addSample = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const prev = buckets.get(key);
    if (prev) {
      prev.count += 1;
      prev.r += r;
      prev.g += g;
      prev.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
  };

  const border = Math.max(2, Math.floor(Math.min(width, height) * 0.015));
  for (let x = 0; x < width; x += 2) {
    for (let dy = 0; dy < border; dy++) {
      addSample(x, dy);
      addSample(x, height - 1 - dy);
    }
  }
  for (let y = 0; y < height; y += 2) {
    for (let dx = 0; dx < border; dx++) {
      addSample(dx, y);
      addSample(width - 1 - dx, y);
    }
  }

  let best = { count: 0, r: 255, g: 255, b: 255 };
  for (const val of buckets.values()) {
    if (val.count > best.count) best = val;
  }

  return best.count > 0
    ? {
        r: best.r / best.count,
        g: best.g / best.count,
        b: best.b / best.count,
      }
    : { r: 255, g: 255, b: 255 };
}

function isGutterPixel(
  data: Uint8ClampedArray,
  idx: number,
  gutter: GutterProfile,
  tolerance = 42
): boolean {
  const dr = Math.abs(data[idx] - gutter.r);
  const dg = Math.abs(data[idx + 1] - gutter.g);
  const db = Math.abs(data[idx + 2] - gutter.b);
  return dr + dg + db <= tolerance * 2.2;
}

/**
 * Verifica se uma linha horizontal dentro de `rect` é uma sarjeta limpa
 * (ou seja, quase todos os pixels correspondem à cor de fundo/sarjeta).
 */
function isHorizontalGutterLine(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  y: number,
  gutter: GutterProfile,
  threshold = 0.92
): boolean {
  const span = rect.x1 - rect.x0;
  if (span <= 0) return false;

  let gutterHits = 0;
  let samples = 0;
  for (let x = rect.x0; x < rect.x1; x += 2) {
    samples += 1;
    if (isGutterPixel(data, (y * width + x) * 4, gutter)) {
      gutterHits += 1;
    }
  }
  return samples > 0 && gutterHits / samples >= threshold;
}

/**
 * Verifica se uma coluna vertical dentro de `rect` é uma sarjeta limpa.
 */
function isVerticalGutterLine(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  x: number,
  gutter: GutterProfile,
  threshold = 0.92
): boolean {
  const span = rect.y1 - rect.y0;
  if (span <= 0) return false;

  let gutterHits = 0;
  let samples = 0;
  for (let y = rect.y0; y < rect.y1; y += 2) {
    samples += 1;
    if (isGutterPixel(data, (y * width + x) * 4, gutter)) {
      gutterHits += 1;
    }
  }
  return samples > 0 && gutterHits / samples >= threshold;
}

/**
 * Remove as margens de sarjeta ao redor de um retângulo para enquadrar
 * apenas a arte + balões do quadro.
 */
function trimRect(
  data: Uint8ClampedArray,
  width: number,
  rect: PixelRect,
  gutter: GutterProfile
): PixelRect {
  let { x0, y0, x1, y1 } = rect;

  while (y0 < y1 - 4 && isHorizontalGutterLine(data, width, { x0, y0, x1, y1 }, y0, gutter, 0.95)) {
    y0 += 1;
  }
  while (y1 > y0 + 4 && isHorizontalGutterLine(data, width, { x0, y0, x1, y1 }, y1 - 1, gutter, 0.95)) {
    y1 -= 1;
  }
  while (x0 < x1 - 4 && isVerticalGutterLine(data, width, { x0, y0, x1, y1 }, x0, gutter, 0.95)) {
    x0 += 1;
  }
  while (x1 > x0 + 4 && isVerticalGutterLine(data, width, { x0, y0, x1, y1 }, x1 - 1, gutter, 0.95)) {
    x1 -= 1;
  }

  return { x0, y0, x1, y1 };
}

/**
 * Encontra faixas contínuas de sarjeta (>= minGap px) dentro de um eixo.
 */
function findGutterBands(
  flags: boolean[],
  offset: number,
  minGap: number
): { start: number; end: number }[] {
  const bands: { start: number; end: number }[] = [];
  let runStart = -1;

  for (let i = 0; i < flags.length; i++) {
    if (flags[i]) {
      if (runStart === -1) runStart = i;
    } else if (runStart !== -1) {
      if (i - runStart >= minGap) {
        bands.push({ start: offset + runStart, end: offset + i });
      }
      runStart = -1;
    }
  }

  if (runStart !== -1 && flags.length - runStart >= minGap) {
    bands.push({ start: offset + runStart, end: offset + flags.length });
  }

  return bands;
}

/**
 * Algoritmo Recursive XY-Cut:
 * Tenta cortar primeiro por sarjetas HORIZONTAIS (linhas de quadros, de cima para baixo)
 * e depois por sarjetas VERTICAIS (colunas dentro da linha, da esquerda para a direita).
 * Isso garante naturalmente a ORDEM OCIDENTAL DE LEITURA (Z + sub-colunas aninhadas).
 */
function recursiveXYCut(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rawRect: PixelRect,
  gutter: GutterProfile,
  depth = 0
): PixelRect[] {
  const rect = trimRect(data, width, rawRect, gutter);
  const rw = rect.x1 - rect.x0;
  const rh = rect.y1 - rect.y0;

  const minPanelW = Math.max(24, Math.floor(width * 0.14));
  const minPanelH = Math.max(24, Math.floor(height * 0.11));
  const minGutterPx = Math.max(3, Math.floor(Math.min(width, height) * 0.008));

  if (depth >= 5 || rw < minPanelW * 1.4 && rh < minPanelH * 1.4) {
    return [rect];
  }

  // 1. Tentar corte HORIZONTAL (cima -> baixo)
  if (rh >= minPanelH * 2) {
    const hFlags: boolean[] = [];
    for (let y = rect.y0; y < rect.y1; y++) {
      hFlags.push(isHorizontalGutterLine(data, width, rect, y, gutter, 0.91));
    }
    const hBands = findGutterBands(hFlags, rect.y0, minGutterPx).filter(
      (b) => b.start - rect.y0 >= minPanelH && rect.y1 - b.end >= minPanelH
    );

    if (hBands.length > 0) {
      const subRects: PixelRect[] = [];
      let cursor = rect.y0;
      for (const band of hBands) {
        if (band.start - cursor >= minPanelH) {
          subRects.push({ x0: rect.x0, y0: cursor, x1: rect.x1, y1: band.start });
        }
        cursor = band.end;
      }
      if (rect.y1 - cursor >= minPanelH) {
        subRects.push({ x0: rect.x0, y0: cursor, x1: rect.x1, y1: rect.y1 });
      }

      if (subRects.length >= 2) {
        const result: PixelRect[] = [];
        for (const sub of subRects) {
          result.push(...recursiveXYCut(data, width, height, sub, gutter, depth + 1));
        }
        return result;
      }
    }
  }

  // 2. Tentar corte VERTICAL (esquerda -> direita)
  if (rw >= minPanelW * 2) {
    const vFlags: boolean[] = [];
    for (let x = rect.x0; x < rect.x1; x++) {
      vFlags.push(isVerticalGutterLine(data, width, rect, x, gutter, 0.91));
    }
    const vBands = findGutterBands(vFlags, rect.x0, minGutterPx).filter(
      (b) => b.start - rect.x0 >= minPanelW && rect.x1 - b.end >= minPanelW
    );

    if (vBands.length > 0) {
      const subRects: PixelRect[] = [];
      let cursor = rect.x0;
      for (const band of vBands) {
        if (band.start - cursor >= minPanelW) {
          subRects.push({ x0: cursor, y0: rect.y0, x1: band.start, y1: rect.y1 });
        }
        cursor = band.end;
      }
      if (rect.x1 - cursor >= minPanelW) {
        subRects.push({ x0: cursor, y0: rect.y0, x1: rect.x1, y1: rect.y1 });
      }

      if (subRects.length >= 2) {
        const result: PixelRect[] = [];
        for (const sub of subRects) {
          result.push(...recursiveXYCut(data, width, height, sub, gutter, depth + 1));
        }
        return result;
      }
    }
  }

  return [rect];
}

/**
 * Detecta automaticamente os quadros (painéis) de uma página de HQ a partir
 * dos dados RGBA da imagem, retornando-os na ordem correta de leitura
 * (cima -> baixo, esquerda -> direita).
 *
 * Testa 3 perfis de sarjeta (cor da borda da página, branco puro e preto puro)
 * para funcionar perfeitamente também em páginas modernas com arte sangrada
 * (full-bleed), onde a borda externa tem desenho mas as divisórias internas são brancas/pretas.
 */
export function detectPanelsFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { isCoverPage?: boolean }
): PanelBox[] {
  if (width <= 0 || height <= 0) {
    return [{ x: 0, y: 0, w: 1, h: 1, index: 0 }];
  }

  // Capa (página 1) sempre fica inteira
  if (options?.isCoverPage) {
    return [{ x: 0, y: 0, w: 1, h: 1, index: 0 }];
  }

  const borderGutter = detectGutterColor(data, width, height);
  const candidates: GutterProfile[] = [
    borderGutter,
    { r: 252, g: 252, b: 252 }, // Sarjeta branca padrão (inclusive em páginas full-bleed)
    { r: 10, g: 10, b: 12 },    // Sarjeta preta padrão
  ];

  // Remover candidatos muito parecidos para evitar trabalho duplicado
  const uniqueCandidates: GutterProfile[] = [];
  for (const c of candidates) {
    const dup = uniqueCandidates.some(
      (u) =>
        Math.abs(u.r - c.r) + Math.abs(u.g - c.g) + Math.abs(u.b - c.b) < 45
    );
    if (!dup) uniqueCandidates.push(c);
  }

  const pageArea = width * height;
  let bestPanels: PixelRect[] = [];

  for (const gutter of uniqueCandidates) {
    const rawPanels = recursiveXYCut(
      data,
      width,
      height,
      { x0: 0, y0: 0, x1: width, y1: height },
      gutter,
      0
    );

    const valid = rawPanels.filter((r) => {
      const area = (r.x1 - r.x0) * (r.y1 - r.y0);
      return area >= pageArea * 0.022;
    });

    // Preferir a segmentação limpa com mais quadros válidos (entre 2 e 14)
    if (
      valid.length >= 2 &&
      valid.length <= 14 &&
      valid.length > bestPanels.length
    ) {
      bestPanels = valid;
    }
  }

  // Se nenhum perfil encontrou >= 2 quadros (splash page / arte diagonal sem sarjeta ortogonal),
  // dividir em 2 metades com sobreposição confortável (Topo -> Base)
  if (bestPanels.length <= 1) {
    return [
      { x: 0, y: 0, w: 1, h: 0.56, index: 0 },
      { x: 0, y: 0.44, w: 1, h: 0.56, index: 1 },
    ];
  }

  // Converter para coordenadas normalizadas (0..1) com leve margem de respiro (1.5%)
  const padX = 0.015;
  const padY = 0.012;

  return bestPanels.map((r, idx) => {
    const x = Math.max(0, r.x0 / width - padX);
    const y = Math.max(0, r.y0 / height - padY);
    const x2 = Math.min(1, r.x1 / width + padX);
    const y2 = Math.min(1, r.y1 / height + padY);
    return {
      x,
      y,
      w: Math.max(0.05, x2 - x),
      h: Math.max(0.05, y2 - y),
      index: idx,
    };
  });
}

/**
 * Helper para rodar no navegador direto sobre um HTMLCanvasElement renderizado.
 */
export function detectPanelsFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  options?: { isCoverPage?: boolean }
): PanelBox[] {
  if (options?.isCoverPage) {
    return [{ x: 0, y: 0, w: 1, h: 1, index: 0 }];
  }

  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (sw < 16 || sh < 16) {
    return [{ x: 0, y: 0, w: 1, h: 1, index: 0 }];
  }

  const scale = Math.min(1, ANALYSIS_MAX_WIDTH / sw);
  const aw = Math.max(32, Math.floor(sw * scale));
  const ah = Math.max(32, Math.floor(sh * scale));

  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = aw;
  tempCanvas.height = ah;
  const ctx = tempCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return [{ x: 0, y: 0, w: 1, h: 1, index: 0 }];
  }

  ctx.drawImage(sourceCanvas, 0, 0, aw, ah);
  const imageData = ctx.getImageData(0, 0, aw, ah);

  return detectPanelsFromRgba(imageData.data, aw, ah, options);
}
