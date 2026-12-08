// Visor do mapa-fractal em placas (issue #181, protótipo de 2026-12-06).
// Cada folha da pilha é um plano com a imagem da folha como textura (three.js r170, copiado em vendor/).
// Modos: pilha, cascata e aberto. Órbita escrita à mão (arrastar gira, rolar aproxima), giro contínuo,
// seletor de folhas e destaque da folha clicada. A placa é a folha sem a coluna da chave: o título vai ao lado
// dela, em fundo branco, e a legenda abre no painel de camadas (pedido da autoria, 2026-12-06).
// Funções a partir do Studio do EveryCityMap (vista plana, pilha, cascata, aberto, giro, aproximar, repor a vista,
// forma da placa, camadas e baixar em PNG), numa doca flutuante.
// Cores e fontes do Sistema Editorial da Dissertação (tokens papel-tom, charcoal-brown, terracotta, mapa-dark-coffee).
// As placas vêm de placas/<cidade>/placas.json, gravado pelo gerar_placas.py. Nada é calculado aqui.
import * as THREE from './vendor/three.module.min.js';

const COR = { palco: 0xfbf5ee, tinta: 0xa89e96, destaque: 0xa9532f };   // tinta: fio claro da borda das folhas
const RAIO = 0.022;               // raio do canto da folha, em fração da largura (pedido da autoria, 2026-12-07)
let vel = 6;                      // ritmo da câmera; mais lento (2,6) na viagem de uma ampliação a outra
let sobre = null;                 // folha sob o mouse: acende como a escolhida, sem clicar (como no EveryCityMap)
const cidade = (new URLSearchParams(location.search).get('cidade') || 'catanduva').replace(/[^a-z_]/g, '');
// pelo servir.py as placas vêm do mesmo endereço; fora dele (Visualização ao vivo do Dreamweaver, arquivo aberto
// direto) o visor as pede ao servir.py, que precisa estar rodando
const SERVIDOR = 'http://127.0.0.1:8181/';
// no site publicado (GitHub Pages) e no servir.py, as placas vêm do mesmo endereço, por caminho relativo; só o
// arquivo aberto direto e a prévia do Dreamweaver (outra porta em localhost) as pedem ao servir.py
const raiz = location.protocol === 'file:' || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  && location.origin + '/' !== SERVIDOR) ? SERVIDOR : '';
const base = raiz + `placas/${cidade}/`;
// cópia local do mural das (re)existências (06_MAPAS/mapa_fractal/<cidade>/webgis/mural/mural.html): abre numa janela
// sobre o visor; sem ela, o atalho abre o mural no claude.ai, em outra aba
const muralLocal = raiz + `mural/${cidade}/mural.html`;
let temMuralLocal = false;
const L = 4.2;                    // largura da placa na cena; a altura sai da proporção da imagem
const VAO_ETIQUETA = 0.4;          // a mais entre as linhas do modo aberto, para a etiqueta de cima
const FOLGA = 0.32;               // entre folhas no modo aberto
const abaL = 0.9;                 // folga ao lado da placa para a etiqueta do nome, ao enquadrar e abrir as folhas
const NOME_CAMADA = {                // nome por extenso da folha no painel de camadas
  F0_frente: 'frente', F0_verso: 'verso', F1_lei: 'legislação', F2_voto: 'voto', F3_tipologia: 'tipologia do território',
  F4a_fogo: 'fogo', F4b_terra: 'terra (arborização)', F4c_agua: 'água (saneamento)', F4d_ar: 'ar', F5_saude: 'saúde', F6: '(re)existências',
};
const CORES_FOLHA = ['#6b4226', '#a9532f', '#cf7f2e', '#3f8360', '#93867f', '#343633'];   // Sistema Editorial
const canvas = document.getElementById('cena');
const aviso = document.getElementById('aviso');
// carregamento: as folhas (texturas) contam de 0 a 100%, sob o carregador que gira
function progresso(feitas, total, texto) {
  const pct = total ? Math.round(feitas / total * 100) : 0;
  document.getElementById('aviso-pct').textContent = `${pct}% · ${feitas} de ${total} folhas`;
  if (texto) document.getElementById('aviso-txt').textContent = texto;
}
const lista = document.getElementById('folhas');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(COR.palco);
const cena = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);

// --- órbita -------------------------------------------------------------------------------------------------
const orb = { az: -0.55, pol: 1.0, raio: 12, alvo: new THREE.Vector3() };          // estado
const meta = { az: -0.55, pol: 1.0, raio: 12, alvo: new THREE.Vector3() };         // para onde vai
let giro = false, modo = 'pilha', escolhida = null, nomeCidade = '';
// folhas escolhidas: com Ctrl (ou Cmd) o clique junta folhas à escolha, para ver duas ou mais ao mesmo tempo;
// `escolhida` é a última clicada (opacidade e ampliações seguem por ela)
const selecao = new Set();
function escolher(i, ev) {
  if (i === null || i === undefined || !placas[i]?.ligada) { selecao.clear(); escolhida = null; destacar(); return; }
  if (ev && (ev.ctrlKey || ev.metaKey)) {
    if (escolhida !== null) selecao.add(escolhida);
    if (selecao.has(i)) selecao.delete(i); else selecao.add(i);
    escolhida = selecao.has(i) ? i : ([...selecao].at(-1) ?? null);
  } else if (escolhida === i && selecao.size <= 1) { selecao.clear(); escolhida = null; }
  else { selecao.clear(); selecao.add(i); escolhida = i; }
  destacar();
}
let ampliacoes = [], mural = null, ampEscolhida = null;   // ampliações (pontos de emaranhamento) e a ligação com o mural
const placas = [];                // { dados, grupo, folha, fundo, borda, etiqueta, ligada, pos: Vector3 }

function aplicarCamera() {
  const s = Math.sin(orb.pol), c = Math.cos(orb.pol);
  camera.position.set(orb.alvo.x + orb.raio * s * Math.sin(orb.az), orb.alvo.y + orb.raio * c,
                      orb.alvo.z + orb.raio * s * Math.cos(orb.az));
  camera.lookAt(orb.alvo);
}

let aspectoLivre = 1;             // proporção da área livre do palco, para enquadrar
function redimensionar() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  // o painel de camadas (à direita) e a doca (embaixo) flutuam sobre o palco: a cena é centrada na área livre
  const painel = document.getElementById('painel'), largo = matchMedia('(min-width: 821px)').matches;
  const ocupado = !painel.hidden && largo ? painel.offsetWidth + 16 : 0;
  const embaixo = !painel.hidden && !largo ? painel.offsetHeight : 0;
  document.documentElement.style.setProperty('--painel-h', `${embaixo}px`);
  camera.aspect = w / h;
  camera.setViewOffset(w, h, ocupado / 2, (embaixo + 50) / 2, w, h);
  camera.updateProjectionMatrix();
  aspectoLivre = Math.max(0.3, (w - ocupado) / Math.max(120, h - embaixo - 110));
  enquadrar();
}

// --- placas -------------------------------------------------------------------------------------------------
function etiqueta(texto) {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 96;
  const g = c.getContext('2d');
  g.font = '600 54px Montserrat, "Gill Sans", "Segoe UI", sans-serif';
  g.fillStyle = '#343633';
  g.textBaseline = 'middle';
  g.fillText(texto, 6, 50);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false }));
  s.center.set(0, 0.5);
  s.scale.set(1.2, 0.18, 1);
  s.renderOrder = 1000;
  return s;
}

// contorno da folha com os cantos arredondados, deitado no plano da placa (linha fina, de um pixel)
function contornoArredondado(w, h, r) {
  const f = new THREE.Shape(), x = -w / 2, y = -h / 2;
  f.moveTo(x + r, y); f.lineTo(x + w - r, y); f.quadraticCurveTo(x + w, y, x + w, y + r);
  f.lineTo(x + w, y + h - r); f.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  f.lineTo(x + r, y + h); f.quadraticCurveTo(x, y + h, x, y + h - r);
  f.lineTo(x, y + r); f.quadraticCurveTo(x, y, x + r, y);
  const pts = f.getPoints(12).map(v => new THREE.Vector3(v.x, 0, -v.y));
  pts.pop();                                                    // o LineLoop fecha sozinho
  return new THREE.BufferGeometry().setFromPoints(pts);
}

function criarPlaca(dados, i, textura) {
  const A = L * dados.altura / dados.largura;
  const geo = new THREE.PlaneGeometry(L, A);
  geo.rotateX(-Math.PI / 2);                                   // deitada, com o alto da folha para o fundo
  textura.colorSpace = THREE.SRGBColorSpace;
  textura.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const grupo = new THREE.Group();
  // véu do vegetal: um branco leve por baixo da tinta, que se soma de folha em folha
  const fundo = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: dados.opaca ? 1 : 0.16, side: THREE.DoubleSide, depthWrite: false }));
  const folha = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: textura, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  const borda = new THREE.LineLoop(contornoArredondado(L, A, RAIO * L),
    new THREE.LineBasicMaterial({ color: COR.tinta, transparent: true }));
  fundo.renderOrder = i * 3; folha.renderOrder = i * 3 + 1; borda.renderOrder = i * 3 + 2;
  folha.userData.placa = i;
  grupo.add(fundo, folha, borda);
  // nome da folha: etiqueta em pílula na tela, com o código na cor da folha e um fio até a borda da placa
  const cor = CORES_FOLHA[i % CORES_FOLHA.length];
  const [cod, ...resto] = dados.titulo.split(' ');
  const nome = resto.join(' ');
  const rotulo = document.createElement('button');
  rotulo.type = 'button';
  rotulo.className = 'etq';
  rotulo.style.setProperty('--cor', cor);
  rotulo.innerHTML = '<i></i><span class="pil"><b></b><span></span></span>';
  rotulo.querySelector('b').textContent = cod;
  rotulo.querySelector('.pil span').textContent = nome.charAt(0).toUpperCase() + nome.slice(1);
  rotulo.onclick = ev => escolher(i, ev);
  document.getElementById('rotulos').append(rotulo);
  // anel da ampliação escolhida: aparece em todas as folhas que repetem as ampliações
  let anel = null;
  if (dados.ampliacoes) {
    const g = new THREE.RingGeometry(1, 1.07, 96);
    g.rotateX(-Math.PI / 2);
    anel = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: COR.destaque, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    anel.renderOrder = 900;
    anel.visible = false;
    grupo.add(anel);
  }
  // a ampliação clicada se ergue da folha, acesa e um pouco maior: um disco com o mesmo desenho, papel por baixo,
  // halo terracota em volta e a sombra dele na folha (só na folha em foco; nas outras fica o anel)
  let peca = null;
  if (dados.ampliacoes) {
    const disco = new THREE.CircleGeometry(1, 96);
    disco.rotateX(-Math.PI / 2);
    const mat = o => new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, opacity: 0, ...o });
    peca = {
      sombra: new THREE.Mesh(disco, mat({ map: degrade('#343633'), color: 0xffffff })),
      halo: new THREE.Mesh(disco, mat({ map: degrade('#cf7f2e'), color: 0xffffff })),
      papel: new THREE.Mesh(disco, mat({ color: COR.palco })),
      desenho: new THREE.Mesh(disco.clone(), mat({ map: textura, color: new THREE.Color(1.12, 1.12, 1.12) })),
      numero: new THREE.Mesh(disco.clone(), mat({ map: textura, color: new THREE.Color(1.12, 1.12, 1.12) })),   // disco do número
      nome: new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat({})),              // nome, sobe junto
      nomeFundo: new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat({ map: pilulaPapel() })),   // papel sob o nome
      t: 0, alvo: 0, l: null, prox: null,
    };
    peca.sombra.renderOrder = 898; peca.halo.renderOrder = 949; peca.papel.renderOrder = 950; peca.desenho.renderOrder = 951;
    peca.numero.renderOrder = 952; peca.nomeFundo.renderOrder = 952; peca.nome.renderOrder = 953;
    for (const m of [peca.sombra, peca.halo, peca.papel, peca.desenho, peca.numero, peca.nomeFundo, peca.nome]) { m.visible = false; grupo.add(m); }
  }
  cena.add(grupo);
  rotulo.onpointerenter = () => pairar(i);
  rotulo.onpointerleave = () => pairar(null);
  return { dados, grupo, folha, fundo, borda, etiqueta: rotulo, anel, peca, ligada: true, opac: 1, A, pos: new THREE.Vector3() };
}

// --- legenda em objetos ------------------------------------------------------------------------------------
// A coluna da chave do layout do QGIS (legenda_qgis.py): texto de verdade em HTML e símbolos em SVG, nas
// posições do layout (mm). O corpo do texto acompanha a largura do painel (unidade cqw), na proporção da folha.
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v); return e; };
const PT_MM = 25.4 / 72;
const LEG_PISO_PX = 11;            // corpo mínimo dos textos da legenda na tela
const ALINHA_H = { 1: 'left', 2: 'right', 4: 'center', 8: 'justify' };
const ALINHA_V = { 32: 'flex-start', 64: 'flex-end', 128: 'center' };
let nPadrao = 0;

function tracejado(c) {
  if (c.tracejado) return c.tracejado.split(';').map(v => +v * Math.max(c.largura, 0.2)).join(' ');
  if (c.traco === 'dash') return `${4 * c.largura} ${2 * c.largura}`;
  if (c.traco === 'dot') return `${c.largura} ${2 * c.largura}`;
  return null;
}

function simbolo(svg, defs, o) {
  const g = svgEl('g', { transform: `translate(${o.x} ${o.y})` });
  const contorno = (extra) => o.forma === 'elipse'
    ? svgEl('ellipse', { cx: o.w / 2, cy: o.h / 2, rx: o.w / 2, ry: o.h / 2, ...extra })
    : o.forma === 'triangulo'
      ? svgEl('polygon', { points: `0,${o.h} ${o.w / 2},0 ${o.w},${o.h}`, ...extra })
      : svgEl('rect', { width: o.w, height: o.h, ...extra });
  const linha = (extra) => svgEl('polyline', { points: o.nos.map(n => n.join(',')).join(' '), fill: 'none', ...extra });
  for (const c of o.camadas) {
    if (o.tipo === 'forma') {
      if (c.classe === 'SimpleFill') {
        g.append(contorno({ fill: c.cor || 'none', stroke: c.borda || 'none', 'stroke-width': c.borda ? c.largura : null,
          'stroke-dasharray': c.borda ? tracejado(c) : null }));
      } else if (c.classe === 'SimpleLine') {
        g.append(contorno({ fill: 'none', stroke: c.cor || 'none', 'stroke-width': c.largura, 'stroke-dasharray': tracejado(c) }));
      } else if (c.classe === 'LinePatternFill' && c.cor) {
        const id = `pad${nPadrao++}`, d = c.distancia;
        const pad = svgEl('pattern', { id, width: d, height: d, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${-c.angulo})` });
        pad.append(svgEl('line', { x1: 0, y1: d / 2, x2: d, y2: d / 2, stroke: c.cor, 'stroke-width': Math.max(c.largura, 0.15) }));
        defs.append(pad);
        g.append(contorno({ fill: `url(#${id})` }));
      } else if (c.classe === 'PointPatternFill' && c.cor) {
        const id = `pad${nPadrao++}`;
        const pad = svgEl('pattern', { id, width: c.dx, height: c.dy, patternUnits: 'userSpaceOnUse' });
        pad.append(svgEl('circle', { cx: c.dx / 2, cy: c.dy / 2, r: c.tamanho / 2, fill: c.cor }));
        defs.append(pad);
        g.append(contorno({ fill: `url(#${id})` }));
      } else if ((c.classe === 'SimpleMarker' || c.classe === 'CentroidFill') && c.cor) {
        g.append(svgEl('circle', { cx: o.w / 2, cy: o.h / 2, r: c.tamanho / 2, fill: c.cor }));
      }
    } else if (o.tipo === 'linha') {
      if (c.classe === 'SimpleLine' && c.cor) {
        g.append(linha({ stroke: c.cor, 'stroke-width': c.largura, 'stroke-dasharray': tracejado(c),
          'stroke-linecap': c.ponta === 'round' ? 'round' : c.ponta === 'square' ? 'square' : 'butt' }));
      } else if (c.classe === 'MarkerLine' && c.cor) {
        g.append(linha({ stroke: c.cor, 'stroke-width': c.tamanho, 'stroke-linecap': 'round', 'stroke-dasharray': `0 ${c.intervalo}` }));
      } else if (c.classe === 'ArrowLine' && c.cor) {
        const [a, b] = [o.nos[0], o.nos[o.nos.length - 1]];
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), cab = Math.min(c.cabeca, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
        const base = [b[0] - cab * Math.cos(ang), b[1] - cab * Math.sin(ang)], nx = -Math.sin(ang), ny = Math.cos(ang);
        g.append(svgEl('line', { x1: a[0], y1: a[1], x2: base[0], y2: base[1], stroke: c.cor, 'stroke-width': c.largura }));
        g.append(svgEl('polygon', { fill: c.cor, points: [b, [base[0] + nx * c.espessura / 2, base[1] + ny * c.espessura / 2],
          [base[0] - nx * c.espessura / 2, base[1] - ny * c.espessura / 2]].map(p => p.join(',')).join(' ') }));
      }
    }
  }
  svg.append(g);
  return g;
}

function desenharLegenda(leg, titulo) {
  const W = leg.largura_mm, H = leg.altura_mm;
  const caixa = elem('div', { className: 'leg-obj', role: 'img' });
  caixa.setAttribute('aria-label', `Legenda da folha ${titulo}`);
  caixa.style.aspectRatio = `${W} / ${H}`;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const defs = svgEl('defs');
  svg.append(defs);
  caixa.append(svg);
  for (const o of leg.objetos) {
    if (o.tipo !== 'texto') { const g = simbolo(svg, defs, o); g.dataset.x = o.x; g.dataset.y = o.y; g.dataset.h = o.h; continue; }
    if (!o.html.trim()) continue;
    const t = elem('div', { className: 'lt' }), miolo = elem('span');
    miolo.innerHTML = o.html;                              // só <b>, <i>, <br> e afins: o resto já sai escapado do legenda_qgis.py
    t.append(miolo);
    Object.assign(t.style, {
      left: `${(o.x + o.mx) / W * 100}%`, top: `${(o.y + o.my) / H * 100}%`, width: `${(o.w - 2 * o.mx) / W * 100}%`,
      height: `${(o.h - 2 * o.my) / H * 100}%`, fontFamily: `'${o.fonte}', var(--${o.fonte === 'Montserrat' ? 'sans' : 'serif'})`,
      fontSize: `max(${o.pt * PT_MM / W * 100}cqw, ${LEG_PISO_PX}px)`, fontWeight: o.peso, fontStyle: o.italico ? 'italic' : 'normal', color: o.cor,
      textAlign: ALINHA_H[o.ha & 15] || 'left', justifyContent: ALINHA_V[o.va & 224] || 'flex-start',
      letterSpacing: o.espaco ? `${o.espaco * PT_MM / W * 100}cqw` : null,
    });
    t.dataset.y = o.y + o.my; t.dataset.h = o.h - 2 * o.my;
    caixa.append(t);
  }
  caixa._leg = { W, H };
  new ResizeObserver(() => acomodarLegenda(caixa)).observe(caixa);
  document.fonts?.ready.then(() => acomodarLegenda(caixa));
  return caixa;
}
// a legenda é desenhada em mm, como no layout do QGIS; no painel, o corpo de 6 a 9 pt viraria 5 a 7 px. Os textos
// têm um piso (LEG_PISO_PX) e, quando o texto maior não cabe na caixa, tudo o que vem abaixo desce o que faltou
// (o maior empurrão de cada faixa, para não somar textos lado a lado); a legenda cresce na altura e nada se sobrepõe
function acomodarLegenda(caixa) {
  const { W, H } = caixa._leg, larg = caixa.clientWidth;
  if (!larg) return;
  const s = larg / W;                                          // px por mm
  const textos = [...caixa.querySelectorAll('.lt')].map(t => ({ t, y: +t.dataset.y, h: +t.dataset.h }));
  for (const x of textos) { x.t.style.height = 'auto'; x.t.style.top = `${x.y * s}px`; }
  for (const x of textos) x.h2 = Math.max(x.h, (x.t.firstChild.scrollHeight + 1) / s);
  textos.sort((a, b) => a.y - b.y);
  const feitos = [];                                           // [fundo original, fundo novo]
  const empurrao = y => feitos.reduce((m, [b0, b1]) => (b0 <= y + 0.3 ? Math.max(m, b1 - b0) : m), 0);
  for (const x of textos) { x.d = empurrao(x.y); feitos.push([x.y + x.h, x.y + x.d + x.h2]); }
  for (const x of textos) { x.t.style.top = `${(x.y + x.d) * s}px`; x.t.style.height = `${x.h2 * s}px`; }
  for (const g of caixa.querySelectorAll('svg > g[data-y]')) g.setAttribute('transform', `translate(${g.dataset.x} ${+g.dataset.y + empurrao(+g.dataset.y)})`);
  const H2 = H + empurrao(H);
  caixa.style.aspectRatio = `${W} / ${H2}`;
  caixa.querySelector('svg').setAttribute('viewBox', `0 0 ${W} ${H2}`);
}

// --- disposição ---------------------------------------------------------------------------------------------
function dispor() {
  const vis = placas.filter(p => p.ligada), n = vis.length;
  const A = placas[0]?.A || 3;
  let ext = { x: L, y: 0, z: A };                              // extensão do conjunto, para enquadrar
  vis.forEach((p, i) => {
    const k = i - (n - 1) / 2;
    if (modo === 'plano') {                                    // vista plana: as folhas uma sobre a outra, como na mesa
      p.pos.set(0, i * 0.004, 0);
      ext = { x: L + abaL, y: 0, z: A };
    } else if (modo === 'pilha') {
      p.pos.set(0, i * 0.62, 0);
      ext = { x: L + abaL, y: (n - 1) * 0.62, z: A };
    } else if (modo === 'cascata') {
      p.pos.set(k * 1.25, i * 0.3, -k * 0.95);
      ext = { x: L + abaL + (n - 1) * 1.25, y: (n - 1) * 0.3, z: A + (n - 1) * 0.95 };
    } else {
      const largo = canvas.clientWidth >= canvas.clientHeight;
      const col = largo ? Math.min(n, n <= 4 ? n : Math.ceil(Math.sqrt(n * 1.6))) : Math.max(1, Math.round(Math.sqrt(n / 2.2)));
      const lin = Math.ceil(n / col);
      const passo = L + abaL + FOLGA;
      p.pos.set((i % col - (col - 1) / 2) * passo - abaL / 2, 0, (Math.floor(i / col) - (lin - 1) / 2) * (A + FOLGA + VAO_ETIQUETA));
      ext = { x: col * passo, y: 0, z: lin * (A + FOLGA) };
    }
  });
  dispor.ext = ext;
  enquadrar();
  if (selecao.size && ampEscolhida === null) enquadrarEscolha();   // a escolha continua enquadrada ao trocar o modo
}

function enquadrar() {
  const e = dispor.ext;
  if (!e) return;
  const chapado = modo === 'aberto' || modo === 'plano';
  const vis = modo === 'plano' ? { az: 0, pol: 0.05 } : modo === 'aberto' ? { az: 0, pol: 0.12 } : modo === 'cascata' ? { az: -0.5, pol: 0.95 } : { az: -0.55, pol: 1.05 };
  const meio = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const alto = chapado ? e.z : e.z * Math.cos(vis.pol) + e.y + 1.2;
  const largo = (e.x + (chapado ? 0 : e.z * 0.5)) / aspectoLivre;
  meta.raio = Math.max(alto, largo) / (2 * meio) * (chapado ? 1.12 : 1.25) + 1;
  meta.alvo.set(modo === 'aberto' ? 0 : abaL / 2, e.y / 2 - (chapado ? 0 : 0.2), 0);   // folga para as etiquetas e os botões
  if (enquadrar.modo !== modo || enquadrar.repor) { meta.az = vis.az; meta.pol = vis.pol; enquadrar.modo = modo; enquadrar.repor = false; }
  focarAmpliacao();
}

// enquadramento das folhas escolhidas: a câmera vai até elas, o giro para e a vista fica parada nelas;
// sem escolha, volta à vista do conjunto
function enquadrarEscolha() {
  const esc = [...selecao].map(i => placas[i]).filter(p => p?.ligada);
  if (!esc.length) { if (enquadrarEscolha.ativo) { enquadrarEscolha.ativo = false; enquadrar(); } return; }
  enquadrarEscolha.ativo = true;
  if (giro) { giro = false; btGiro.setAttribute('aria-pressed', 'false'); }
  const xs = esc.map(p => p.pos.x), ys = esc.map(p => p.pos.y), zs = esc.map(p => p.pos.z);
  const A = Math.max(...esc.map(p => p.A || 3));
  const ext = { x: Math.max(...xs) - Math.min(...xs) + L + abaL, y: Math.max(...ys) - Math.min(...ys), z: Math.max(...zs) - Math.min(...zs) + A };
  const chapado = modo === 'aberto' || modo === 'plano';
  const meio = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const alto = chapado ? ext.z : ext.z * Math.cos(meta.pol) + ext.y + 1.2;
  const largo = (ext.x + (chapado ? 0 : ext.z * 0.5)) / aspectoLivre;
  vel = 2.6;
  meta.raio = Math.max(alto, largo) / (2 * meio) * (chapado ? 1.08 : 1.15) + 0.6;
  meta.alvo.set((Math.max(...xs) + Math.min(...xs)) / 2 + (modo === 'aberto' ? 0 : abaL / 2), (Math.max(...ys) + Math.min(...ys)) / 2, (Math.max(...zs) + Math.min(...zs)) / 2);
}

// posição da ampliação dentro da placa (a folha de desenho em mm vira a placa da cena)
// mancha redonda que se esvai do centro para a borda (sombra e halo da ampliação erguida)
const degrades = {};
function degrade(cor) {
  if (degrades[cor]) return degrades[cor];
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, cor); r.addColorStop(0.55, cor + 'aa'); r.addColorStop(1, cor + '00');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return (degrades[cor] = t);
}
// recorta, pelas coordenadas de textura, um círculo da folha (a ampliação ou o disco do número) para a peça erguida
function recortarDisco(p, malha, l) {
  const uv = malha.geometry.attributes.uv, pos = malha.geometry.attributes.position;
  for (let j = 0; j < pos.count; j++) {
    uv.setXY(j, (l.x + l.r * pos.getX(j)) / L + 0.5, 0.5 - (l.z + l.r * pos.getZ(j)) / p.A);
  }
  uv.needsUpdate = true;
}
// papel arredondado (pílula) para o nome erguido não se misturar com o desenho da folha de baixo
let pilula = null;
function pilulaPapel() {
  if (pilula) return pilula;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf5ee';
  g.beginPath(); g.roundRect(2, 2, 252, 60, 18); g.fill();
  pilula = new THREE.CanvasTexture(c);
  pilula.colorSpace = THREE.SRGBColorSpace;
  return pilula;
}
// nomes das ampliações recortados pelo gerar_placas.py (só a tinta do texto): uma textura por arquivo
const nomesAmp = {};
function texturaNome(arq) {
  if (!nomesAmp[arq]) {
    nomesAmp[arq] = new THREE.TextureLoader().load(base + arq);
    nomesAmp[arq].colorSpace = THREE.SRGBColorSpace;
    nomesAmp[arq].anisotropy = renderer.capabilities.getMaxAnisotropy();
  }
  return nomesAmp[arq];
}
// monta a peça erguida da ampliação `a` na folha `p`: o círculo, o disco do número e o nome, nas posições da folha
function montarPeca(p, a) {
  const e = p.peca, d = p.dados, l = localAmpliacao(p, a);
  const mm = (x, z) => ({ x: (x / d.largura_mm - 0.5) * L, z: (z / d.altura_mm - 0.5) * p.A });
  recortarDisco(p, e.desenho, l);
  e.l = l; e.n = a.numero; e.extra = [];
  if (a.numero_disco) {
    const c = mm(a.numero_disco.cx, a.numero_disco.cy), r = a.numero_disco.r / d.largura_mm * L;
    recortarDisco(p, e.numero, { x: c.x, z: c.z, r });
    e.extra.push({ malha: e.numero, dx: c.x - l.x, dz: c.z - l.z, sx: r, sz: r });
  }
  if (a.nome) {
    const c = mm(a.nome.x + a.nome.w / 2, a.nome.y + a.nome.h / 2);
    e.nome.material.map = texturaNome(a.nome.arquivo);
    e.nome.material.needsUpdate = true;
    const sx = a.nome.w / d.largura_mm * L, sz = a.nome.h / d.altura_mm * p.A, f = 1.6 / d.largura_mm * L;   // 1,6 mm de folga
    e.extra.push({ malha: e.nomeFundo, dx: c.x - l.x, dz: c.z - l.z, sx: sx + 2 * f, sz: sz + 2 * f, alfa: 0.92 });
    e.extra.push({ malha: e.nome, dx: c.x - l.x, dz: c.z - l.z, sx, sz });
  }
}
const ERGUE = { altura: 0.22, cresce: 0.22 };   // quanto a ampliação sobe (na cena) e cresce (22% a mais)

function localAmpliacao(p, a) {
  const d = p.dados;
  return { x: (a.cx / d.largura_mm - 0.5) * L, z: (a.cy / d.altura_mm - 0.5) * p.A, r: a.diametro / 2 / d.largura_mm * L };
}

function focarAmpliacao() {
  const a = ampliacoes.find(x => x.numero === ampEscolhida);
  const comAmp = placas.filter(p => p.ligada && p.anel);
  // a ampliação se ergue (e a câmera vai até ela) na folha escolhida ou, sem escolha, na folha mais alta que a repete
  const ref = !a || !comAmp.length ? null
    : (escolhida !== null && placas[escolhida].anel && placas[escolhida].ligada) ? placas[escolhida] : comAmp[comAmp.length - 1];
  for (const p of placas) {
    if (!p.anel) continue;
    if (a && p.anel.userData.n !== a.numero) p.anel.userData.brilho = 0;     // o anel acende de novo no lugar novo
    p.anel.userData.n = a ? a.numero : null;
    p.anel.visible = !!a;
    if (a) { const l = localAmpliacao(p, a); p.anel.position.set(l.x, 0.01, l.z); p.anel.scale.setScalar(l.r); }
    const e = p.peca;
    e.prox = null;
    if (p !== ref) { e.alvo = 0; continue; }
    if (e.l && e.n !== a.numero && e.t > 0.05) { e.prox = a; e.alvo = 0; }   // troca: a anterior desce antes de a nova subir
    else { if (e.n !== a.numero) montarPeca(p, a); e.alvo = 1; }
  }
  if (!ref) return;
  vel = 2.6;
  const l = localAmpliacao(ref, a);
  meta.alvo.set(ref.pos.x + l.x, ref.pos.y, ref.pos.z + l.z);
  meta.raio = Math.max(l.r * 13, 4);
}

// acende a folha em foco (a que está sob o mouse ou, sem ela, a escolhida) e apaga as outras
function realcar() {
  const varias = selecao.size > 1;
  const foco = varias ? null : (sobre ?? escolhida);
  const acesas = varias ? new Set([...selecao, ...(sobre !== null ? [sobre] : [])]) : null;
  for (const [i, p] of placas.entries()) {
    const apagada = varias ? !acesas.has(i) : (foco !== null && placas[foco] !== p);
    p.grupo.visible = p.ligada;
    p.alfa = apagada ? (varias ? 0.05 : 0.16) : 1;
    const acende = (varias || foco !== null) && !apagada;
    p.borda.material.color.setHex(acende ? COR.destaque : COR.tinta);
    p.etiqueta.classList.toggle('acesa', acende);
  }
  [...lista.children].forEach((li, i) => li.classList.toggle('acesa', varias ? acesas.has(i) : i === foco));
}
function pairar(i) {
  if (i !== null && !placas[i]?.ligada) i = null;
  if (i === sobre) return;
  sobre = i;
  realcar();
}

function destacar() {
  realcar();
  [...lista.children].forEach((li, i) => {
    li.classList.toggle('escolhida', selecao.has(i));
    li.querySelector('button').setAttribute('aria-expanded', String(selecao.has(i)));
  });
  sincronizarOpacidade();
  if (ampEscolhida !== null) enquadrar(); else enquadrarEscolha();
  rodape();
}

// --- interface ----------------------------------------------------------------------------------------------
function montarLista() {
  lista.replaceChildren(...placas.map((p, i) => {
    const d = p.dados, li = document.createElement('li'), linha = document.createElement('div');
    linha.className = 'linha';
    const cx = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, id: `folha-${i}` });
    cx.setAttribute('aria-label', `Mostrar ${d.titulo}`);
    cx.onchange = () => { p.ligada = cx.checked; if (!p.ligada) { selecao.delete(i); if (escolhida === i) escolhida = [...selecao].at(-1) ?? null; } destacar(); dispor(); };
    const bt = document.createElement('button');
    bt.type = 'button';
    const disco = Object.assign(document.createElement('span'), { className: 'disco' });
    disco.style.background = CORES_FOLHA[i % CORES_FOLHA.length];
    const num = Object.assign(document.createElement('span'), { className: 'num', textContent: d.numero });
    bt.append(disco, num);
    // nome em texto, igual em todas as folhas (o título recortado da folha variava de corpo e de cor)
    const [cod, ...resto] = d.titulo.split(' ');
    const nome = NOME_CAMADA[d.codigo] || resto.join(' ');
    const tit = Object.assign(document.createElement('span'), { className: 'tit-texto' });
    tit.style.setProperty('--cor', CORES_FOLHA[i % CORES_FOLHA.length]);
    tit.append(Object.assign(document.createElement('b'), { textContent: cod }), ' ' + nome.charAt(0).toUpperCase() + nome.slice(1));
    bt.append(tit);
    bt.onclick = ev => { if (p.ligada) escolher(i, ev); };
    linha.append(cx, bt);
    li.onpointerenter = () => pairar(i);
    li.onpointerleave = () => pairar(null);
    li.append(linha);
    if (d.legenda && d.legenda.objetos.length) {
      const ampliar = elem('button', { type: 'button', className: 'ampliar-leg', textContent: 'Ampliar a legenda' });
      ampliar.onclick = () => {                              // a mesma legenda, maior: o texto cresce com a largura (cqw)
        document.getElementById('legenda-grande').replaceChildren(desenharLegenda(d.legenda, d.titulo));
        document.getElementById('janela-legenda').showModal();
      };
      li.append(elem('div', { className: 'legenda' }, desenharLegenda(d.legenda, d.titulo), ampliar));
    } else if (d.legenda_img) {
      const leg = Object.assign(document.createElement('div'), { className: 'legenda' });
      leg.append(Object.assign(document.createElement('img'), {
        src: base + d.legenda_img.arquivo, alt: `Legenda da folha ${d.titulo}`, loading: 'lazy',
        width: d.legenda_img.largura, height: d.legenda_img.altura }));
      li.append(leg);
    }
    return li;
  }));
}

// --- ampliações e mural -------------------------------------------------------------------------------------
const COR_FORMA = { CAR: 'var(--terracotta)', FUT: 'var(--emerald-deep)', REL: 'var(--umber)', CAP: 'var(--ochre)', MOV: 'var(--charcoal-brown)' };
const formaExp = e => e.codigo.split('-')[1];
const elem = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };

function montarAmpliacoes() {
  const sec = document.getElementById('ampliacoes');
  if (!ampliacoes.length || !mural) { sec.hidden = true; return; }
  sec.hidden = false;
  const chips = document.getElementById('amp-chips');
  chips.replaceChildren(...ampliacoes.filter(a => mural.lugares[a.numero]).map(a => {
    const e = mural.lugares[a.numero];
    const b = elem('button', { type: 'button', className: 'chip' },
      elem('span', { className: 'chip-num', textContent: a.numero }), elem('span', { textContent: e.titulo }));
    b.style.setProperty('--c', COR_FORMA[formaExp(e)] || 'var(--umber)');
    b.dataset.n = a.numero;
    b.setAttribute('aria-pressed', 'false');
    b.onclick = () => escolherAmpliacao(ampEscolhida === a.numero ? null : a.numero);
    return b;
  }));
}

function escolherAmpliacao(n) {
  ampEscolhida = n;
  document.querySelectorAll('#amp-chips .chip').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.n === n)));
  const ficha = document.getElementById('amp-ficha');
  ficha.replaceChildren();
  ficha.hidden = n === null;
  if (n !== null) {
    const e = mural.lugares[n];
    ficha.style.setProperty('--c', COR_FORMA[formaExp(e)] || 'var(--umber)');
    const dl = elem('dl', {},
      elem('dt', { textContent: 'Forma' }), elem('dd', { textContent: mural.formas[formaExp(e)] || formaExp(e) }),
      elem('dt', { textContent: 'Lugar' }), elem('dd', { textContent: e.lugar }),
      elem('dt', { textContent: 'Quem' }), elem('dd', { textContent: e.quem }),
      elem('dt', { textContent: 'Quando' }), elem('dd', { textContent: e.anos }));
    ficha.append(elem('p', { className: 'cod', textContent: e.codigo }), elem('h2', { textContent: e.titulo }), dl);
    // fios do mural entre esta experiência e as outras que também têm ampliação
    const porExp = Object.fromEntries(Object.entries(mural.lugares).map(([num, x]) => [x.experiencia, +num]));
    const fios = mural.fios.filter(f => f.slice(0, 2).includes(e.experiencia));
    if (fios.length) {
      const ul = elem('ul', { className: 'fios' });
      for (const f of fios) {
        const outra = f[0] === e.experiencia ? f[1] : f[0], num = porExp[outra];
        const bt = elem('button', { type: 'button', textContent: mural.lugares[num].titulo });
        bt.onclick = () => escolherAmpliacao(num);
        ul.append(elem('li', {}, bt, `: ${f[2]}`));
      }
      ficha.append(elem('p', { className: 'rotulo', textContent: 'Fios' }), ul);
    }
    const ir = elem('a', { className: 'ao-mural', href: `${mural.url}#e${e.experiencia}`, target: '_blank', rel: 'noopener',
      textContent: 'Abrir esta experiência no mural das (re)existências' });
    ir.onclick = ev => { if (temMuralLocal) { ev.preventDefault(); abrirMural(e.experiencia); } };
    ficha.append(ir);
  }
  mostrarFotos(n);
  enquadrar();
  rodape();
  if (n !== null) mostrarFicha();
}
// a seção das ampliações fica no fim do painel, depois das onze folhas: sem rolar, a ficha ficava abaixo da dobra
function mostrarFicha() {
  const painel = document.getElementById('painel');
  if (painel.hidden) document.getElementById('bt-camadas').click();
  abrirGaveta(true);
  requestAnimationFrame(() => {
    const secao = document.getElementById('ampliacoes'), ficha = document.getElementById('amp-ficha');
    const puxa = document.getElementById('puxador').offsetHeight * (getComputedStyle(document.getElementById('puxador')).display === 'none' ? 0 : 1);
    // começo da seção (chips e ficha); se não couber, o começo da ficha
    let alvo = secao.offsetTop - puxa - 12;
    if (ficha.offsetTop + ficha.offsetHeight - alvo > painel.clientHeight) alvo = ficha.offsetTop - puxa - 64;
    painel.scrollTo({ top: Math.max(0, alvo), behavior: calmo ? 'auto' : 'smooth' });
  });
}

const NOME_MODO = { plano: 'Vista plana', pilha: 'Pilha', cascata: 'Cascata', aberto: 'Aberto' };
function rodape() {
  const n = placas.filter(p => p.ligada).length;
  const amp = ampEscolhida !== null && mural ? ` · ampliação ${ampEscolhida}` : '';
  const sel = (escolhida !== null ? ` · ${placas[escolhida].dados.titulo}` : '') + amp;
  document.getElementById('cidade-txt').textContent = placas.length ? `${nomeCidade} · ${NOME_MODO[modo]}${sel}` : 'Mapa-fractal';
  document.getElementById('n-camadas').textContent = n;
  document.getElementById('n-aberto').textContent = n;
}

document.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => {
  modo = b.dataset.modo;
  document.querySelectorAll('[data-modo]').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
  dispor();
  rodape();
});
const btGiro = document.getElementById('giro');
btGiro.onclick = () => { giro = !giro; btGiro.setAttribute('aria-pressed', String(giro)); };
const zoom = f => { meta.raio = THREE.MathUtils.clamp(meta.raio * f, 2, 80); };
document.getElementById('menos').onclick = () => zoom(1.25);
document.getElementById('mais').onclick = () => zoom(0.8);
document.getElementById('repor').onclick = () => {             // volta ao enquadramento e ao ângulo do modo
  if (ampEscolhida !== null) escolherAmpliacao(null);
  enquadrar.repor = true;
  enquadrar();
};

// opacidade: vale só para a folha escolhida (cada folha guarda a sua); sem folha escolhida, o controle fica parado
const ctrlOpac = document.getElementById('opacidade'), saidaOpac = document.getElementById('opacidade-valor');
const rotuloOpac = document.getElementById('opacidade-nome');
function sincronizarOpacidade() {
  const p = escolhida !== null ? placas[escolhida] : null;
  ctrlOpac.disabled = !p;
  ctrlOpac.closest('.opac').classList.toggle('parada', !p);
  const v = Math.round((p ? p.opac : 1) * 100);
  ctrlOpac.value = v;
  saidaOpac.textContent = p ? `${v}%` : '';
  rotuloOpac.textContent = p ? `Opacidade da ${p.dados.titulo.split(' ')[0]}` : 'Opacidade: escolha uma folha';
}
ctrlOpac.oninput = () => {
  if (escolhida === null) return;
  placas[escolhida].opac = ctrlOpac.value / 100;
  saidaOpac.textContent = `${ctrlOpac.value}%`;
};

// forma da placa: retangular (cantos arredondados), orgânica (borda esfumada) ou circular, por uma máscara de alfa
let forma = 'placa';
const mascaras = {};
function mascara(tipo, A) {
  const chave = `${tipo}_${A.toFixed(3)}`;
  if (mascaras[chave]) return mascaras[chave];
  const c = document.createElement('canvas');
  c.width = 1024; c.height = Math.round(1024 * A / L);
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  if (tipo === 'placa') {                                       // retângulo de cantos arredondados, como a borda
    g.beginPath(); g.roundRect(0, 0, c.width, c.height, RAIO * c.width); g.fill();
  } else if (tipo === 'circulo') {
    g.beginPath(); g.arc(c.width / 2, c.height / 2, Math.min(c.width, c.height) / 2 - 4, 0, Math.PI * 2); g.fill();
  } else {
    const m = 150;                                              // margem esfumada
    g.shadowColor = '#fff'; g.shadowBlur = 110;
    g.beginPath(); g.roundRect(m, m, c.width - 2 * m, c.height - 2 * m, 220); g.fill(); g.fill();
  }
  return (mascaras[chave] = new THREE.CanvasTexture(c));
}
function aplicarForma() {
  for (const p of placas) {
    const m = mascara(forma, p.A);
    for (const mat of [p.folha.material, p.fundo.material]) { mat.alphaMap = m; mat.needsUpdate = true; }
    p.borda.visible = forma === 'placa';
  }
}
document.querySelectorAll('[data-forma]').forEach(b => b.onclick = () => {
  forma = b.dataset.forma;
  document.querySelectorAll('[data-forma]').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
  aplicarForma();
});

// painel de camadas e doca
const painel = document.getElementById('painel'), btCamadas = document.getElementById('bt-camadas');
btCamadas.onclick = () => {
  painel.hidden = !painel.hidden;
  document.body.classList.toggle('sem-painel', painel.hidden);
  btCamadas.setAttribute('aria-pressed', String(!painel.hidden));
  redimensionar();
};
const puxador = document.getElementById('puxador'), celular = matchMedia('(max-width: 820px)');
function abrirGaveta(aberta) {
  if (!celular.matches) aberta = true;
  painel.classList.toggle('recolhido', !aberta);
  puxador.setAttribute('aria-expanded', String(aberta));
}
puxador.onclick = () => abrirGaveta(painel.classList.contains('recolhido'));
abrirGaveta(false);
celular.addEventListener('change', () => abrirGaveta(false));
new ResizeObserver(redimensionar).observe(painel);
const btDoca = document.getElementById('bt-doca');
btDoca.onclick = () => {
  const min = document.getElementById('doca').classList.toggle('min');
  btDoca.setAttribute('aria-expanded', String(!min));
  btDoca.setAttribute('aria-label', min ? 'Abrir a barra' : 'Recolher a barra');
  btDoca.textContent = min ? '+' : '–';
};

// baixar a composição da tela em PNG (a cena como está, sem os painéis)
document.getElementById('baixar').onclick = () => {
  renderer.render(cena, camera);
  canvas.toBlob(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${nomeCidade.toLowerCase() || 'mapa-fractal'}_${modo}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
};

const dedos = new Map();
let andou = 0, pinca = 0;
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId);
  dedos.set(e.pointerId, [e.clientX, e.clientY]);
  andou = 0; pinca = 0;
  canvas.classList.add('arrasta');
  vel = 6;                                                      // a mão do leitor manda: câmera no ritmo normal
  pairar(null);                                                 // ao girar a cena, o foco volta à folha escolhida
});
canvas.addEventListener('pointermove', e => {
  const a = dedos.get(e.pointerId);
  if (!a) {                                                     // sem arrastar: a mão aparece sobre uma ampliação
    if (e.pointerType === 'mouse') {
      const alvos = mirar(e);
      canvas.classList.toggle('sobre-amp', ampliacaoNoPonto(alvos) !== null);
      pairar(alvos[0] ? alvos[0].object.userData.placa : null);
    }
    return;
  }
  const dx = e.clientX - a[0], dy = e.clientY - a[1];
  dedos.set(e.pointerId, [e.clientX, e.clientY]);
  andou += Math.abs(dx) + Math.abs(dy);
  if (dedos.size === 2) {                                       // pinça: aproxima
    const [p, q] = [...dedos.values()];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (pinca) meta.raio = THREE.MathUtils.clamp(meta.raio * pinca / d, 2, 80);
    pinca = d;
    return;
  }
  meta.az -= dx * 0.006;
  meta.pol = THREE.MathUtils.clamp(meta.pol - dy * 0.005, 0.05, 1.5);
});
const soltar = e => {
  dedos.delete(e.pointerId);
  canvas.classList.remove('arrasta');
  if (e.type === 'pointerup' && andou < 6) clicar(e);
};
canvas.addEventListener('pointerup', soltar);
canvas.addEventListener('pointercancel', soltar);
canvas.addEventListener('pointerleave', () => { if (!dedos.size) pairar(null); });
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  meta.raio = THREE.MathUtils.clamp(meta.raio * Math.exp(e.deltaY * 0.0012), 2, 80);
}, { passive: false });

const raio = new THREE.Raycaster();
function mirar(e) {
  const r = canvas.getBoundingClientRect();
  raio.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  return raio.intersectObjects(placas.filter(p => p.ligada && p.grupo.visible).map(p => p.folha));
}
// a ampliação sob o ponteiro: a primeira folha atingida que repete as ampliações dá a posição, em mm da folha
function ampliacaoNoPonto(alvos) {
  for (const alvo of alvos) {
    const d = placas[alvo.object.userData.placa].dados;
    if (!d.ampliacoes || !alvo.uv) continue;
    const x = alvo.uv.x * d.largura_mm, y = (1 - alvo.uv.y) * d.altura_mm;
    const a = ampliacoes.find(a => Math.hypot(x - a.cx, y - a.cy) <= a.diametro / 2 && mural?.lugares[a.numero]);
    return a ? a.numero : null;
  }
  return null;
}
function clicar(e) {
  const alvos = mirar(e);
  const n = ampliacaoNoPonto(alvos);
  if (n !== null) {                                             // clique numa ampliação: destaque e ficha no painel
    escolherAmpliacao(ampEscolhida === n ? null : n);
    return;
  }
  if (ampEscolhida !== null) { escolherAmpliacao(null); return; }   // clique fora da ampliação: ela desce e a seleção se desfaz
  const i = alvos[0] ? alvos[0].object.userData.placa : null;
  if (i === null && (e.ctrlKey || e.metaKey)) return;           // Ctrl no vazio não desfaz a escolha
  escolher(i === undefined ? null : i, e);
}
// Esc também solta a ampliação (as janelas abertas fecham primeiro, pelo próprio navegador)
addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && ampEscolhida !== null && !document.querySelector('dialog[open]')) escolherAmpliacao(null);
});

// etiquetas dos nomes: seguem a borda direita da placa (pilha e cascata) ou o alto dela (vista plana e aberto)
const pv = new THREE.Vector3(), pc = new THREE.Vector3();
const dica = document.getElementById('dica');
const VAO_PX = 36;                // distância mínima, na tela, entre duas etiquetas da pilha
function rotular() {
  const w = canvas.clientWidth, h = canvas.clientHeight, emCima = modo === 'aberto' || modo === 'plano';
  const vistas = [];
  dica.style.visibility = modo === 'plano' ? 'hidden' : '';      // na vista plana a dica de girar sobra e cobriria a etiqueta
  for (const p of placas) {
    const r = p.etiqueta;
    if (emCima) pv.set(modo === 'plano' ? L / 2 - 0.5 : 0, 0, -p.A / 2).add(p.grupo.position).project(camera);   // na vista plana, à direita, longe da dica
    else {                                             // o canto da placa mais à direita na tela
      let melhor = -Infinity;
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        pc.set(sx * L / 2, 0, sz * p.A / 2).add(p.grupo.position).project(camera);
        if (pc.x > melhor) { melhor = pc.x; pv.copy(pc); }
      }
    }
    // na vista plana as folhas ficam no mesmo lugar: só a etiqueta da escolhida (ou da mais alta) aparece
    const daVez = escolhida !== null ? placas[escolhida] : placas.filter(q => q.ligada).at(-1);
    const some = !p.ligada || pv.z > 1 || (modo === 'plano' && daVez !== p);
    r.hidden = some;
    if (some) continue;
    r.classList.toggle('em-cima', emCima);
    r.classList.toggle('escolhida', placas[escolhida] === p);
    r.style.opacity = 0.35 + 0.65 * p.folha.material.opacity;
    vistas.push({ r, x: (pv.x + 1) / 2 * w, y: (1 - pv.y) / 2 * h });
  }
  // na pilha e na cascata, as etiquetas não se encostam: de cima para baixo, cada uma fica ao menos VAO_PX abaixo da anterior
  if (!emCima) {
    vistas.sort((a, b) => a.y - b.y);
    for (let k = 1; k < vistas.length; k++) vistas[k].y = Math.max(vistas[k].y, vistas[k - 1].y + VAO_PX);
  }
  // etiqueta que cairia debaixo do painel de camadas (só na tela larga, com o painel à direita) fica escondida
  const borda = !painel.hidden && innerWidth > 820 ? painel.getBoundingClientRect().left - 24 : Infinity;
  for (const v of vistas) {
    v.r.style.transform = `translate(${v.x.toFixed(1)}px, ${v.y.toFixed(1)}px)`;
    v.r.style.visibility = v.x > borda ? 'hidden' : '';
  }
}

// --- mural em janela ---------------------------------------------------------------------------------------
const janela = document.getElementById('janela-mural'), quadroMural = document.getElementById('quadro-mural');
function abrirMural(exp) {
  quadroMural.src = `${muralLocal}#e${exp}`;            // mesmo arquivo com outro #: o mural só troca a ficha, sem recarregar
  janela.showModal();
}
document.getElementById('fechar-mural').onclick = () => janela.close();
janela.addEventListener('click', ev => { if (ev.target === janela) janela.close(); });   // clique fora fecha
const janelaLeg = document.getElementById('janela-legenda');
document.getElementById('fechar-legenda').onclick = () => janelaLeg.close();
janelaLeg.addEventListener('click', ev => { if (ev.target === janelaLeg) janelaLeg.close(); });
fetch(muralLocal, { method: 'HEAD' }).then(r => { temMuralLocal = r.ok; }).catch(() => {});

// --- fotos da ampliação: faixa no pé da tela e ficha da foto ----------------------------------------------------
// as fotos e as fichas vêm da cópia local do mural (o mesmo arquivo da janela do mural): nada novo a gerar
let acervo = null;
function lerAcervo() {
  if (!acervo) acervo = fetch(muralLocal).then(r => r.ok ? r.text() : Promise.reject(r.status)).then(t => {
    const i = t.indexOf('D={');
    if (i < 0) return null;
    // o objeto de dados do mural é JSON: lê só ele, até a chave que o fecha
    let nivel = 0, dentro = false, esc = false, j = i + 2;
    for (; j < t.length; j++) {
      const c = t[j];
      if (dentro) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') dentro = false; continue; }
      if (c === '"') dentro = true; else if (c === '{') nivel++; else if (c === '}' && --nivel === 0) break;
    }
    return JSON.parse(t.slice(i + 2, j + 1));
  }).catch(() => null);
  return acervo;
}
const faixa = document.getElementById('faixa-fotos'), faixaLista = document.getElementById('faixa-lista');
const janelaFoto = document.getElementById('janela-foto');
let fotosAtuais = [], fotoAtual = 0;
function fecharFaixa() { faixa.classList.add('fechada'); faixa.setAttribute('aria-hidden', 'true'); }
async function mostrarFotos(n) {
  if (n === null || !mural?.lugares[n]) { fecharFaixa(); return; }
  const D = await lerAcervo();
  if (n !== ampEscolhida) return;                              // o leitor já escolheu outra enquanto o mural carregava
  if (!D) { fecharFaixa(); return; }
  const lugar = mural.lugares[n];
  // todas as experiências do mural ligadas a este lugar da F6 (a da ampliação primeiro)
  const exps = D.exp.filter(x => x.n === lugar.experiencia || (D.f6?.[x.n] || []).includes(n))
    .sort((a, b) => (b.n === lugar.experiencia) - (a.n === lugar.experiencia));
  fotosAtuais = exps.flatMap(x => (x.fotos || []).filter(f => D.img?.[f[0]]).map(f => ({ id: f[0], legenda: f[1], ano: f[2], fonte: f[3], exp: x })));
  document.getElementById('faixa-titulo').textContent = lugar.titulo;
  faixaLista.replaceChildren(...(fotosAtuais.length ? fotosAtuais.map((f, i) => {
    const bt = elem('button', { type: 'button', title: f.legenda });
    bt.style.setProperty('--i', i);
    bt.setAttribute('aria-label', `Abrir a foto: ${f.legenda} (${f.ano})`);
    bt.append(elem('img', { src: D.img[f.id], alt: '', loading: 'lazy' }));
    bt.onclick = () => abrirFoto(i);
    return elem('li', {}, bt);
  }) : [elem('li', {}, elem('p', { className: 'vazia', textContent: 'Esta experiência ainda não tem foto no acervo.' }))]));
  document.getElementById('faixa-mural').onclick = () => irAoMural(lugar.experiencia);
  // refaz a entrada: a faixa desce e sobe de novo quando se troca de ampliação
  faixa.classList.add('fechada');
  void faixa.offsetWidth;
  faixa.classList.remove('fechada');
  faixa.setAttribute('aria-hidden', 'false');
}
function irAoMural(exp) {
  if (temMuralLocal) abrirMural(exp);
  else window.open(`${mural.url}#e${exp}`, '_blank', 'noopener');
}
function abrirFoto(i) {
  fotoAtual = (i + fotosAtuais.length) % fotosAtuais.length;
  const f = fotosAtuais[fotoAtual];
  const img = document.getElementById('foto-grande');
  img.src = acervoImg(f.id);
  img.alt = f.legenda;
  const info = document.getElementById('foto-info');
  const dl = elem('dl', {},
    elem('dt', { textContent: 'Ano' }), elem('dd', { textContent: f.ano }),
    elem('dt', { textContent: 'Fonte' }), elem('dd', { textContent: f.fonte }),
    elem('dt', { textContent: 'Quem' }), elem('dd', { textContent: f.exp.quem || '' }),
    elem('dt', { textContent: 'Quando' }), elem('dd', { textContent: f.exp.anos || '' }));
  const acoes = elem('div', { className: 'acoes' });
  if (fotosAtuais.length > 1) {
    const ant = elem('button', { type: 'button', className: 'nav', textContent: '← Anterior' });
    const prox = elem('button', { type: 'button', className: 'nav', textContent: 'Próxima →' });
    ant.onclick = () => abrirFoto(fotoAtual - 1); prox.onclick = () => abrirFoto(fotoAtual + 1);
    acoes.append(ant, prox);
  }
  const mur = elem('button', { type: 'button', className: 'ao-mural-foto', textContent: 'Abrir esta experiência no mural' });
  mur.onclick = () => { janelaFoto.close(); irAoMural(f.exp.n); };
  const fechar = elem('button', { type: 'button', className: 'nav', textContent: 'Fechar ✕' });
  fechar.onclick = () => janelaFoto.close();
  acoes.append(mur, fechar);
  info.replaceChildren(elem('p', { className: 'cod', textContent: `${f.exp.code} · foto ${fotoAtual + 1} de ${fotosAtuais.length}` }),
    elem('h2', { textContent: f.exp.t }), elem('p', { textContent: f.legenda }), dl, acoes);
  if (!janelaFoto.open) janelaFoto.showModal();
}
let acervoD = null;
lerAcervo().then(D => { acervoD = D; });
function acervoImg(id) { return acervoD?.img?.[id] || ''; }
document.getElementById('faixa-fechar').onclick = fecharFaixa;
janelaFoto.addEventListener('click', ev => { if (ev.target === janelaFoto) janelaFoto.close(); });
janelaFoto.addEventListener('keydown', ev => {
  if (ev.key === 'ArrowRight') abrirFoto(fotoAtual + 1);
  if (ev.key === 'ArrowLeft') abrirFoto(fotoAtual - 1);
});

// --- laço ---------------------------------------------------------------------------------------------------
const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
let antes = performance.now();
function quadro(agora) {
  const dt = Math.min((agora - antes) / 1000, 0.1);
  antes = agora;
  if (orb.alvo.distanceTo(meta.alvo) < 0.01 && Math.abs(orb.raio - meta.raio) < 0.01) vel = 6;
  const k = calmo ? 1 : 1 - Math.exp(-dt * vel);
  if (giro && !dedos.size) meta.az += dt * 0.35;
  orb.az += (meta.az - orb.az) * k;
  orb.pol += (meta.pol - orb.pol) * k;
  orb.raio += (meta.raio - orb.raio) * k;
  orb.alvo.lerp(meta.alvo, k);
  for (const p of placas) {
    p.grupo.position.lerp(p.pos, k);
    const a = p.folha.material.opacity + ((p.alfa ?? 1) * p.opac - p.folha.material.opacity) * k;
    p.folha.material.opacity = a;
    p.fundo.material.opacity = (p.dados.opaca ? 1 : 0.16) * a;
    p.borda.material.opacity = 0.15 + 0.5 * a;
    if (p.anel) {
      const u = p.anel.userData;
      u.brilho = (u.brilho ?? 1) + (1 - (u.brilho ?? 1)) * (calmo ? 1 : 1 - Math.exp(-dt * 5));
      p.anel.material.opacity = u.brilho;
    }
    const e = p.peca;
    if (e && e.prox && e.t < 0.04) { montarPeca(p, e.prox); e.prox = null; e.alvo = 1; }   // a anterior já desceu
    if (e && e.l) {                                            // a ampliação sobe, cresce e acende aos poucos
      e.t += (e.alvo - e.t) * (calmo ? 1 : 1 - Math.exp(-dt * (e.prox ? 10 : 7)));
      const t = e.t, l = e.l, vis = t > 0.01 && p.grupo.visible;
      const y = 0.02 + ERGUE.altura * t, r = l.r * (1 + ERGUE.cresce * t);
      for (const m of [e.sombra, e.halo, e.papel, e.desenho]) { m.visible = vis; m.position.set(l.x, y, l.z); }
      e.sombra.position.set(l.x + 0.06 * t, 0.012, l.z + 0.08 * t);
      e.sombra.scale.setScalar(r * (1.1 + 0.25 * t)); e.sombra.material.opacity = 0.32 * t;
      e.halo.scale.setScalar(r * 1.32); e.halo.material.opacity = 0.5 * t; e.halo.position.y = y - 0.002;
      e.papel.scale.setScalar(r); e.papel.material.opacity = t;
      e.desenho.scale.setScalar(r); e.desenho.material.opacity = t;
      e.desenho.position.y = y + 0.001;
      const cresce = 1 + ERGUE.cresce * t;                  // número e nome acompanham, afastados do centro na mesma medida
      for (const x of e.extra) {
        x.malha.visible = vis;
        x.malha.position.set(l.x + x.dx * cresce, y + 0.002, l.z + x.dz * cresce);
        x.malha.scale.set(x.sx * cresce, 1, x.sz * cresce);
        x.malha.material.opacity = t * (x.alfa ?? 1);
      }
      if (e.alvo) { p.anel.position.set(l.x, y + 0.002, l.z); p.anel.scale.setScalar(r); }
    }
  }
  aplicarCamera();
  renderer.render(cena, camera);
  rotular();
  requestAnimationFrame(quadro);
}

// --- carga --------------------------------------------------------------------------------------------------
async function carregar() {
  const resposta = await fetch(base + 'placas.json');
  if (!resposta.ok) throw new Error(`placas.json não encontrado em ${base}`);
  const dados = await resposta.json();
  const NOMES = { catanduva: 'Catanduva', marilia: 'Marília', araraquara: 'Araraquara' };
  nomeCidade = NOMES[dados.cidade] || dados.cidade.charAt(0).toUpperCase() + dados.cidade.slice(1);
  document.getElementById('titulo').textContent = `${nomeCidade}, folha a folha`;
  document.title = `${nomeCidade}: mapa-fractal folha a folha`;
  progresso(0, dados.placas.length, `Carregando as folhas de ${nomeCidade}…`);
  const fonte = document.getElementById('fonte'), b = document.createElement('b');
  b.textContent = 'Fonte:';
  fonte.append(b, ` folhas do mapa-fractal exportadas em ${dados.formato} (${dados.fonte}).`);
  const carregador = new THREE.TextureLoader();
  let prontas = 0;
  const texturas = await Promise.all(dados.placas.map(p => carregador.loadAsync(base + p.arquivo).then(t => {
    progresso(++prontas, dados.placas.length);
    return t;
  })));
  dados.placas.forEach((p, i) => placas.push(criarPlaca(p, i, texturas[i])));
  ampliacoes = dados.ampliacoes || [];
  mural = dados.mural || null;
  aviso.classList.add('pronto');
  montarLista();
  montarAmpliacoes();
  aplicarForma();
  destacar();
  dispor();
  Object.assign(orb, { az: meta.az, pol: meta.pol, raio: meta.raio * 1.25 });
  for (const p of placas) p.grupo.position.copy(p.pos);
}

new ResizeObserver(redimensionar).observe(canvas);
redimensionar();
requestAnimationFrame(quadro);
carregar().catch(erro => {
  aviso.classList.add('erro');
  document.getElementById('aviso-txt').textContent = `Não foi possível abrir as folhas (${erro.message}). Rode o gerar_placas.py e abra o visor pelo servir.py.`;
});
