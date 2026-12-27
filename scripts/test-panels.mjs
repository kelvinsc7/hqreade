// Teste unitário do detector de quadros (espelhando src/lib/panelDetector.ts)
import fs from "node:fs";
import path from "node:path";

// Carregar o TypeScript via strip simples ou importar lógica de teste
// Como Node 24 suporta TypeScript nativamente com --experimental-strip-types (ativo por padrão no Node 24!),
// podemos importar diretamente de src/lib/panelDetector.ts!
import { detectPanelsFromRgba } from "../src/lib/panelDetector.ts";

function makeCanvas(w, h, bg = [255, 255, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { data, w, h };
}

function drawBox(c, x0, y0, x1, y1, color = [30, 80, 180]) {
  for (let y = Math.floor(y0); y < Math.floor(y1); y++) {
    for (let x = Math.floor(x0); x < Math.floor(x1); x++) {
      const idx = (y * c.w + x) * 4;
      c.data[idx] = color[0];
      c.data[idx + 1] = color[1];
      c.data[idx + 2] = color[2];
    }
  }
}

function assert(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("PASS:", msg);
}

// Teste 1: Grade clássica 3 linhas x 2 colunas (6 quadros, fundo branco)
{
  const c = makeCanvas(300, 450, [255, 255, 255]);
  // Linha 1
  drawBox(c, 15, 15, 142, 140);
  drawBox(c, 158, 15, 285, 140);
  // Linha 2
  drawBox(c, 15, 155, 142, 285);
  drawBox(c, 158, 155, 285, 285);
  // Linha 3
  drawBox(c, 15, 300, 142, 435);
  drawBox(c, 158, 300, 285, 435);

  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 6, `Grade 3x2 detectou ${panels.length} quadros (esperado 6)`);
  assert(panels[0].x < panels[1].x && Math.abs(panels[0].y - panels[1].y) < 0.05, "Linha 1: esquerda -> direita");
  assert(panels[2].y > panels[0].y && panels[2].x < panels[3].x, "Linha 2 abaixo da Linha 1, esquerda -> direita");
  assert(panels[4].y > panels[2].y && panels[4].x < panels[5].x, "Linha 3 abaixo da Linha 2, esquerda -> direita");
}

// Teste 2: Layout aninhado (1 quadro alto à esquerda + 2 empilhados à direita + 1 largo embaixo)
{
  const c = makeCanvas(300, 450, [255, 255, 255]);
  // Topo esquerdo (alto)
  drawBox(c, 15, 15, 142, 280);
  // Topo direito (2 empilhados)
  drawBox(c, 158, 15, 285, 138);
  drawBox(c, 158, 154, 285, 280);
  // Base larga
  drawBox(c, 15, 298, 285, 435);

  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 4, `Layout aninhado detectou ${panels.length} quadros (esperado 4)`);
  // Ordem esperada: [0]=Esq Alto, [1]=Dir Topo, [2]=Dir Meio, [3]=Base Larga
  assert(panels[0].x < 0.2 && panels[0].h > 0.5, "Quadro 1 é o painel alto à esquerda");
  assert(panels[1].x > 0.45 && panels[1].y < 0.2, "Quadro 2 é o painel superior direito");
  assert(panels[2].x > 0.45 && panels[2].y > 0.25 && panels[2].y < 0.5, "Quadro 3 é o painel inferior direito");
  assert(panels[3].y > 0.6 && panels[3].w > 0.8, "Quadro 4 é o painel largo na base");
}

// Teste 3: Sarjeta PRETA (HQs modernas / noturnas)
{
  const c = makeCanvas(300, 450, [10, 10, 12]);
  drawBox(c, 15, 15, 285, 195, [220, 190, 160]);
  drawBox(c, 15, 215, 142, 435, [210, 120, 120]);
  drawBox(c, 158, 215, 285, 435, [120, 210, 140]);

  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 3, `Sarjeta preta detectou ${panels.length} quadros (esperado 3)`);
  assert(panels[0].y < panels[1].y && panels[1].x < panels[2].x, "Sarjeta preta respeitou ordem Topo -> Esq -> Dir");
}

// Teste 4: Papel amarelado anos 60 (Era de Prata)
{
  const c = makeCanvas(300, 450, [238, 224, 188]);
  drawBox(c, 15, 15, 140, 210, [40, 60, 120]);
  drawBox(c, 160, 15, 285, 210, [150, 40, 40]);
  drawBox(c, 15, 230, 285, 435, [40, 130, 70]);

  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 3, `Papel vintage anos 60 detectou ${panels.length} quadros (esperado 3)`);
  assert(panels[0].x < panels[1].x && panels[2].y > panels[0].y, "Papel vintage respeitou ordem Esq -> Dir -> Base");
}

// Teste 5: Splash page (sem sarjetas) -> fallback 2 metades (Topo -> Base)
{
  const c = makeCanvas(300, 450, [255, 255, 255]);
  drawBox(c, 0, 0, 300, 450, [100, 50, 150]);
  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 2 && panels[0].y === 0 && panels[1].y > 0.3, "Splash page dividida em 2 metades (Topo -> Base)");
}

// Teste 6: Página Full-Bleed (arte vai até a borda) com sarjetas internas BRANCAS (igual p6.jpg!)
{
  const c = makeCanvas(300, 450, [60, 40, 30]); // Arte escura sangrada até as bordas
  drawBox(c, 0, 305, 300, 315, [255, 255, 255]); // Sarjeta horizontal branca
  drawBox(c, 126, 315, 136, 450, [255, 255, 255]); // Sarjeta vertical branca na metade inferior
  const panels = detectPanelsFromRgba(c.data, c.w, c.h);
  assert(panels.length === 3, `Página full-bleed com sarjetas internas brancas detectou ${panels.length} quadros (esperado 3)`);
  assert(panels[0].y < 0.1 && panels[1].y > 0.65 && panels[1].x < panels[2].x, "Ordem full-bleed: Topo -> Base Esq -> Base Dir");
}

console.log("\nTODOS OS TESTES DE ORDEM DE LEITURA PASSARAM 100%!");
