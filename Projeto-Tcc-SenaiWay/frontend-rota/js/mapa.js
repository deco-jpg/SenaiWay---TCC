/**
 * Desenho do mapa e da rota com SVG.
 *
 * Ideia principal:
 * O <svg> recebe viewBox="0 0 LARGURA ALTURA", exatamente o tamanho em pixels da
 * ortofoto. Assim, as coordenadas que vêm da API (x, y em pixels da imagem) podem
 * ser usadas DIRETAMENTE, sem nenhuma conta de escala: o navegador estica o SVG
 * para caber na tela e leva imagem + rota juntas.
 *
 *   API: { x: 394, y: 1840 }   ->   <circle cx="394" cy="1840">
 *
 * Zoom e arraste = mudar o viewBox:
 * viewBox="x y w h" é a "janela" da imagem que aparece na tela.
 *   - diminuir w/h  -> aproxima (zoom in)
 *   - mudar x/y     -> arrasta
 * Nada é redesenhado; só a janela muda.
 *
 * Camadas (de baixo para cima):
 *   <image>         ortofoto
 *   #camada-vetorial  mapa em vetor (prédios e áreas verdes), alternativa à foto
 *   #camada-rota    linha da rota (+ faixa invisível de toque em cada trecho)
 *   #camada-pinos   destinos, origem, destino e o "caminhante" animado
 */

import { rotuloObstaculo } from "./tipos.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, pai = null) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (pai) pai.appendChild(e);
  return e;
}

/**
 * `d` de um caminho de linhas retas com só a fração `frac` (0 a 1) do comprimento total,
 * contada do primeiro ponto. Usada na animação "desenhando" da rota.
 */
export function caminhoParcial(pontos, frac) {
  const trechos = pontos.slice(1).map((p, i) => Math.hypot(p.x - pontos[i].x, p.y - pontos[i].y));
  let restante = trechos.reduce((s, n) => s + n, 0) * Math.max(0, Math.min(1, frac));
  let d = `M${pontos[0].x} ${pontos[0].y}`;
  for (let i = 0; i < trechos.length; i++) {
    const a = pontos[i], b = pontos[i + 1];
    if (restante >= trechos[i]) {
      d += ` L${b.x} ${b.y}`;
      restante -= trechos[i];
    } else {
      const k = trechos[i] ? restante / trechos[i] : 0;
      d += ` L${a.x + (b.x - a.x) * k} ${a.y + (b.y - a.y) * k}`;
      break;
    }
  }
  return d;
}

export class Mapa {
  /**
   * @param {SVGSVGElement} svg
   * @param {{largura:number, altura:number}} imagem  metadados de GET /mapa
   * @param {string} urlImagem
   */
  constructor(svg, imagem, urlImagem) {
    this.svg = svg;
    this.W = imagem.largura;
    this.H = imagem.altura;
    this.vb = { x: 0, y: 0, w: this.W, h: this.H };
    this.maxLargura = this.W;   // zoom-out máximo: a janela nunca fica mais larga que a foto
    this.obterFolga = null;     // () => ({topo, base}): pixels de tela cobertos por painéis
    this.pinos = []; // grupos que mantêm tamanho fixo na tela
    this.animacao = null;
    this.aoTocarDestino = null; // callback(idDoDestino)
    this.aoTocarObstaculo = null; // callback(idDoObstaculo)
    this.aoTocarTrecho = null; // callback(indiceDoTrecho): 0 = do 1º ao 2º ponto da rota
    this.rotaPontos = null; // pontos da rota desenhada (para achar o trecho tocado)
    this.trechoDestaque = null;

    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.innerHTML = "";
    const foto = el("image", { href: urlImagem, class: "camada-satelite", x: 0, y: 0, width: this.W, height: this.H }, svg);
    // o mapa só aparece quando a foto carregou (sem piscar o fundo)
    const mostrar = () => svg.classList.add("pronto");
    foto.addEventListener("load", mostrar);
    foto.addEventListener("error", mostrar);
    this.camadaVetorial = el("g", { id: "camada-vetorial", class: "camada-vetorial" }, svg); // vazia até carregarVetorial()
    this.camadaRota = el("g", { id: "camada-rota" }, svg);
    this.camadaObstaculos = el("g", { id: "camada-obstaculos" }, svg);
    this.camadaPinos = el("g", { id: "camada-pinos" }, svg);
    this.camadaDestaque = el("g", { id: "camada-destaque" }, svg);

    // vista inicial: a foto preenche a tela toda (como "cover"), sem bordas vazias
    const r = svg.getBoundingClientRect();
    if (r.width && r.height) {
      const e = Math.min(this.W / r.width, this.H / r.height);
      const w = r.width * e, h = r.height * e;
      this.vb = { x: (this.W - w) / 2, y: (this.H - h) / 2, w, h };
    }

    this.#ativarGestos();
    new ResizeObserver(() => this.#aoRedimensionar()).observe(svg);
    this.#aplicarViewBox();
  }

  /** Girou o celular / mudou o tamanho da janela: refaz a janela sem deixar faixas vazias. */
  #aoRedimensionar() {
    const r = this.svg.getBoundingClientRect();
    if (r.width && r.height) {
      const cx = this.vb.x + this.vb.w / 2, cy = this.vb.y + this.vb.h / 2;
      const w = this.vb.w, h = (w * r.height) / r.width;
      this.vb = this.#limitar({ x: cx - w / 2, y: cy - h / 2, w, h });
    }
    this.#aplicarViewBox();
  }

  // ---------------------------------------------------------------- viewBox

  /** Quantas unidades do SVG cabem em 1 pixel da tela (muda com o zoom). */
  get unidadesPorPixel() {
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return 1;
    // "meet": vale a maior das duas razões
    return Math.max(this.vb.w / r.width, this.vb.h / r.height);
  }

  #aplicarViewBox() {
    const { x, y, w, h } = this.vb;
    this.svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
    // Pinos com tamanho constante na tela: escala inversa ao zoom.
    const k = this.unidadesPorPixel;
    for (const p of this.pinos) {
      p.g.setAttribute("transform", `translate(${p.x} ${p.y}) scale(${k})`);
    }
  }

  /**
   * Mantém a janela dentro da foto.
   * Painéis (cabeçalho e painel de baixo) cobrem parte da tela: essa parte PODE
   * passar da borda da foto, mas a área realmente visível nunca sai dela.
   * Isso permite centralizar um bloco que está perto da borda.
   * @param {number} maxW  maior largura permitida (zoom-out máximo)
   */
  #limitar(vb, maxW = this.maxLargura) {
    const r = this.svg.getBoundingClientRect();
    const { topo = 0, base = 0 } = this.obterFolga?.() ?? {};
    const minW = 120; // zoom máximo (~10 m de largura na tela)
    const prop = vb.h / vb.w;
    let w = Math.max(vb.w, minW);
    let h = w * prop;
    const kUnid = (w_, h_) => (r.width && r.height ? Math.max(w_ / r.width, h_ / r.height) : 1);

    // centro da área visível (fora dos painéis): é ele que deve ficar parado
    const k0 = kUnid(w, h);
    const cx = vb.x + w / 2;
    const cy = vb.y + (topo * k0 + h - base * k0) / 2;

    // zoom-out mínimo: a área visível não pode ser maior que a foto
    const hv = h - (topo + base) * k0;
    let f = Math.min(1, maxW / w);
    if (hv > 0) f = Math.min(f, this.H / hv);
    w *= f; h *= f;

    const k = kUnid(w, h);
    const ft = topo * k, fb = base * k;
    let x = cx - w / 2;
    let y = cy - (ft + h - fb) / 2;

    // "Mapa fixo": se a foto inteira cabe num eixo, ela fica parada (centralizada)
    // nesse eixo; só dá para arrastar o que sobra para fora da tela.
    const hv2 = h - ft - fb; // altura da área visível
    if (w >= this.W) x = (this.W - w) / 2;
    else x = Math.min(Math.max(x, 0), this.W - w);
    if (hv2 >= this.H) y = (this.H - hv2) / 2 - ft;
    else y = Math.min(Math.max(y, -ft), this.H - h + fb);
    return { x, y, w, h };
  }

  /** Anima o viewBox até o retângulo alvo. */
  #animarPara(alvo, ms = 600) {
    cancelAnimationFrame(this._rafCamera);
    const de = { ...this.vb };
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const passo = (agora) => {
      const t = Math.min((agora - t0) / ms, 1);
      const e = ease(t);
      for (const k of ["x", "y", "w", "h"]) this.vb[k] = de[k] + (alvo[k] - de[k]) * e;
      this.#aplicarViewBox();
      if (t < 1) this._rafCamera = requestAnimationFrame(passo);
    };
    this._rafCamera = requestAnimationFrame(passo);
  }

  /**
   * Enquadra um conjunto de pontos na área visível.
   * @param {{x:number,y:number}[]} pontos
   * @param {{topo?:number, base?:number}} folga  pixels de tela cobertos por painéis
   * @param {{animar?:boolean}} opcoes  animar=false posiciona a câmera na hora
   * @returns {boolean} true se todos os pontos couberam na área visível
   */
  enquadrar(pontos, folga = {}, { animar = true } = {}) {
    const r = this.svg.getBoundingClientRect();
    const topo = folga.topo ?? 0;
    const base = folga.base ?? 0;
    const xs = pontos.map((p) => p.x);
    const ys = pontos.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);

    // Margens em PIXELS DE TELA: lateral cobre os botões do mapa (44px + 16px),
    // vertical cobre o pino de chegada (~40px acima do ponto).
    const margemX = 64, margemY = 48;
    const telaW = Math.max(r.width - 2 * margemX, 80);
    const telaH = Math.max(r.height - topo - base - 2 * margemY, 80);
    const escala = Math.max((maxX - minX) / telaW, (maxY - minY) / telaH, 0.4);
    const w = r.width * escala;
    const h = r.height * escala;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // desloca o centro para compensar painéis de tamanhos diferentes
    const deslocY = ((base - topo) / 2) * escala;
    // coube? (a janela pedida não passa da largura da foto nem da altura visível)
    const coube = w <= this.W + 0.5 && h - (topo + base) * escala <= this.H + 0.5;
    const alvo = this.#limitar({ x: cx - w / 2, y: cy - h / 2 + deslocY, w, h });
    this.#irPara(alvo, animar);
    return coube;
  }

  #irPara(alvo, animar) {
    if (animar) return this.#animarPara(alvo);
    cancelAnimationFrame(this._rafCamera);
    Object.assign(this.vb, alvo);
    this.#aplicarViewBox();
  }

  /**
   * Leva o ponto (x, y) para o meio da faixa livre da tela (descontados os painéis), sem mexer no zoom.
   * Guarda a câmera de antes; `restaurarCamera()` volta a ela.
   */
  centralizarEm(x, y, { topo = 0, base = 0 } = {}) {
    const r = this.svg.getBoundingClientRect();
    const k = this.unidadesPorPixel;
    this._cameraAntes ??= { ...this.vb };
    const yTela = topo + Math.max(r.height - topo - base, 40) / 2;
    this.#irPara(this.#limitar({ ...this.vb, x: x - (r.width / 2) * k, y: y - yTela * k }), true);
  }

  restaurarCamera() {
    if (!this._cameraAntes) return;
    const alvo = this._cameraAntes;
    this._cameraAntes = null;
    this.#irPara(alvo, true);
  }

  verTudo({ animar = true } = {}) {
    const r = this.svg.getBoundingClientRect();
    // "cover": preenche a tela inteira com a foto, sem faixas vazias nos lados
    const escala = Math.min(this.W / r.width, this.H / r.height);
    const w = r.width * escala, h = r.height * escala;
    this.#irPara(this.#limitar({ x: (this.W - w) / 2, y: (this.H - h) / 2, w, h }), animar);
  }

  // --------------------------------------------------------------- gestos

  /** Arrastar (1 dedo / mouse), pinça (2 dedos) e roda do mouse. */
  #ativarGestos() {
    const svg = this.svg;
    const toques = new Map();
    let ultimo = null; // estado do gesto anterior

    const paraSvg = (cx, cy) => {
      // converte coordenada da tela -> coordenada do SVG (pixels da imagem)
      const pt = svg.createSVGPoint();
      pt.x = cx; pt.y = cy;
      return pt.matrixTransform(svg.getScreenCTM().inverse());
    };

    const estadoAtual = () => {
      const pts = [...toques.values()];
      if (pts.length === 1) return { cx: pts[0].x, cy: pts[0].y, dist: null };
      const [a, b] = pts;
      return {
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        dist: Math.hypot(a.x - b.x, a.y - b.y),
      };
    };

    svg.addEventListener("pointerdown", (e) => {
      svg.setPointerCapture(e.pointerId);
      toques.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ultimo = estadoAtual();
      cancelAnimationFrame(this._rafCamera);
      this._moveu = false;
    });

    svg.addEventListener("pointermove", (e) => {
      if (!toques.has(e.pointerId)) return;
      toques.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const agora = estadoAtual();
      const k = this.unidadesPorPixel;

      // arrastar: move a janela no sentido contrário ao dedo
      const dx = (agora.cx - ultimo.cx) * k;
      const dy = (agora.cy - ultimo.cy) * k;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) this._moveu = true;
      let vb = { ...this.vb, x: this.vb.x - dx, y: this.vb.y - dy };

      // pinça: escala em torno do ponto médio dos dedos
      if (agora.dist && ultimo.dist) {
        const fator = ultimo.dist / agora.dist;
        vb = this.#zoomEm(vb, paraSvg(agora.cx, agora.cy), fator);
      }
      this.vb = this.#limitar(vb);
      this.#aplicarViewBox();
      ultimo = agora;
    });

    const soltar = (e) => {
      toques.delete(e.pointerId);
      ultimo = toques.size ? estadoAtual() : null;
      // Toque sem arrastar = clique. (Com setPointerCapture o evento "click"
      // chega no <svg>, não no pino; por isso descobrimos o pino pela posição.)
      if (e.type === "pointerup" && !this._moveu && !toques.size) {
        const sob = document.elementFromPoint(e.clientX, e.clientY);
        const obstaculo = sob?.closest(".obstaculo");
        if (obstaculo && this.aoTocarObstaculo) return this.aoTocarObstaculo(obstaculo.dataset.id);
        const alvo = sob?.closest(".destino");
        if (alvo && this.aoTocarDestino) return this.aoTocarDestino(alvo.dataset.id);
        const trecho = sob?.closest(".trecho-toque");
        if (trecho && this.aoTocarTrecho) this.aoTocarTrecho(Number(trecho.dataset.i));
      }
    };
    svg.addEventListener("pointerup", soltar);
    svg.addEventListener("pointercancel", soltar);

    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const fator = Math.exp(e.deltaY * 0.0015);
        this.vb = this.#limitar(this.#zoomEm(this.vb, paraSvg(e.clientX, e.clientY), fator));
        this.#aplicarViewBox();
      },
      { passive: false },
    );
  }

  /** Zoom mantendo o ponto `p` (coordenada SVG) parado sob o dedo/cursor. */
  #zoomEm(vb, p, fator) {
    return {
      x: p.x - (p.x - vb.x) * fator,
      y: p.y - (p.y - vb.y) * fator,
      w: vb.w * fator,
      h: vb.h * fator,
    };
  }

  // ---------------------------------------------------------------- pinos

  /** Cria um grupo posicionado em (x,y) cujo conteúdo é desenhado em pixels de tela. */
  #pino(x, y, camada) {
    const g = el("g", { class: "pino" }, camada);
    const p = { g, x, y };
    this.pinos.push(p);
    g.setAttribute("transform", `translate(${x} ${y}) scale(${this.unidadesPorPixel})`);
    return g;
  }

  #removerPinos(camada) {
    this.pinos = this.pinos.filter((p) => p.g.parentNode !== camada);
    camada.innerHTML = "";
  }

  /** Desenha todos os destinos (blocos com a letra; locais com o nome). */
  desenharDestinos(destinos) {
    this.#removerPinos(this.camadaPinos);
    for (const d of destinos) {
      const g = this.#pino(d.x, d.y, this.camadaPinos);
      g.classList.add("destino", d.tipo);
      g.dataset.id = d.id;
      if (d.tipo === "bloco") {
        el("circle", { r: 13 }, g);
        const t = el("text", { y: 4.5 }, g);
        t.textContent = d.id;
      } else {
        el("circle", { r: 6 }, g);
        const t = el("text", { x: 10, y: 4, class: "rotulo" }, g);
        t.textContent = d.nome;
      }
    }
  }

  /** Desenha os obstáculos reportados (triângulo de alerta no meio do trecho). */
  desenharObstaculos(obstaculos) {
    this.#removerPinos(this.camadaObstaculos);
    for (const o of obstaculos) {
      const g = this.#pino(o.x, o.y, this.camadaObstaculos);
      g.classList.add("obstaculo");
      g.dataset.id = o.id;
      el("title", {}, g).textContent = rotuloObstaculo(o);
      el("circle", { r: 13 }, g);
      el("text", { y: 5.5 }, g).textContent = "!";
    }
  }

  /** Marca "você está aqui". */
  marcarOrigem(ponto) {
    this.#removerPinos(this.camadaDestaque);
    if (!ponto) return;
    const g = this.#pino(ponto.x, ponto.y, this.camadaDestaque);
    g.classList.add("origem");
    el("circle", { r: 22, class: "pulso" }, g);
    el("circle", { r: 10, class: "miolo" }, g);
  }

  // ----------------------------------------------------------------- rota

  /**
   * Desenha a rota: a linha "se escreve" da origem ao destino e depois
   * um ponto fica percorrendo o trajeto em loop.
   * @param {{x:number,y:number}[]} pontos  sequência de GET /rotas
   */
  desenharRota(pontos) {
    this.limparRota();
    const d = pontos.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");

    // vector-effect: espessura fixa na tela, independente do zoom
    const comum = { d, fill: "none", "vector-effect": "non-scaling-stroke",
                    "stroke-linecap": "round", "stroke-linejoin": "round" };
    const borda = el("path", { ...comum, class: "rota-borda" }, this.camadaRota);
    const linha = el("path", { ...comum, class: "rota-linha" }, this.camadaRota);

    // Faixa de toque: um traço invisível e bem mais largo que a linha, um por trecho.
    // Tocar nele abre o "reportar problema" daquele trecho (aoTocarTrecho).
    this.rotaPontos = pontos;
    pontos.slice(1).forEach((p, i) => {
      const a = pontos[i];
      el("path", { ...comum, d: `M${a.x} ${a.y} L${p.x} ${p.y}`, class: "trecho-toque", "data-i": i },
        this.camadaRota);
    });

    // Animação "desenhando": a cada quadro o traço recebe só o pedaço do caminho já percorrido.
    // (Não usa stroke-dasharray: com non-scaling-stroke ele é medido em pixels de tela e a rota
    // aparecia como um tracejado com buracos enquanto se formava.)
    const reduzir = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduzir) {
      borda.setAttribute("d", d);
      linha.setAttribute("d", d);
    } else {
      const DURACAO = 1400; // ms
      const inicio = performance.now();
      const quadro = (agora) => {
        const x = Math.min(1, (agora - inicio) / DURACAO);
        const suave = x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2; // ease-in-out
        const parcial = caminhoParcial(pontos, suave);
        borda.setAttribute("d", parcial);
        linha.setAttribute("d", parcial);
        this.animacaoTraco = x < 1 ? requestAnimationFrame(quadro) : null;
      };
      quadro(inicio);
    }

    // Pino de destino (último ponto)
    const fim = pontos[pontos.length - 1];
    const gFim = this.#pino(fim.x, fim.y, this.camadaDestaque);
    gFim.classList.add("chegada");
    el("path", { d: "M0 0 C-4 -10 -14 -16 -14 -26 A14 14 0 1 1 14 -26 C14 -16 4 -10 0 0Z" }, gFim);
    el("circle", { cy: -26, r: 5.5, class: "furo" }, gFim);

    // "Caminhante": ponto que percorre a rota (usa o comprimento real do path)
    const medidor = el("path", { d, fill: "none", stroke: "none" }, this.camadaRota);
    const total = medidor.getTotalLength();
    const gCam = this.#pino(pontos[0].x, pontos[0].y, this.camadaDestaque);
    gCam.classList.add("caminhante");
    el("circle", { r: 7 }, gCam);
    const pino = this.pinos[this.pinos.length - 1];

    const duracao = Math.min(Math.max(total * 4, 2500), 7000); // ms
    const t0 = performance.now() + 1400; // começa depois do traço
    const passo = (agora) => {
      const t = ((agora - t0) % (duracao + 800)) / duracao;
      if (agora >= t0 && t <= 1) {
        const p = medidor.getPointAtLength(total * t);
        pino.x = p.x; pino.y = p.y;
        gCam.style.opacity = 1;
      } else {
        gCam.style.opacity = 0;
      }
      gCam.setAttribute("transform", `translate(${pino.x} ${pino.y}) scale(${this.unidadesPorPixel})`);
      this.animacao = requestAnimationFrame(passo);
    };
    this.animacao = requestAnimationFrame(passo);
  }

  // ---------------------------------------------------------------- camadas (satélite / mapa)

  /**
   * Desenha o mapa em vetor a partir do texto de um SVG com os caminhos #verde e #predios
   * (e, opcionalmente, #fora: a área de fora do campus, que fica esmaecida como na foto).
   * As cores vêm do CSS (classes vet-*), então o tema escuro funciona sem recarregar nada.
   * Só lê esses caminhos: o resto do arquivo é ignorado.
   */
  carregarVetorial(texto) {
    const doc = new DOMParser().parseFromString(texto, "image/svg+xml");
    const caminho = (id) => doc.querySelector(`[id="${id}"]`)?.getAttribute("d");
    const verde = caminho("verde");
    const predios = caminho("predios");
    const fora = caminho("fora");
    if (!verde && !predios) throw new Error("SVG do mapa sem os caminhos 'verde' e 'predios'.");
    const g = this.camadaVetorial;
    g.replaceChildren();
    el("rect", { class: "vet-fundo", width: this.W, height: this.H }, g);
    if (verde) el("path", { class: "vet-verde", d: verde, "fill-rule": "evenodd" }, g);
    if (predios) el("path", { class: "vet-predios", d: predios, "fill-rule": "evenodd" }, g);
    if (fora) el("path", { class: "vet-fora", d: fora, "fill-rule": "evenodd" }, g); // por cima de tudo
  }

  /** "satelite" (foto) ou "mapa" (vetor). O CSS liga/desliga as camadas pelo data-camada. */
  definirCamada(nome) {
    this.svg.dataset.camada = nome === "mapa" ? "mapa" : "satelite";
  }

  /** Cópia da camada em vetor, recortada num quadrado (x, y, lado), para usar de miniatura. */
  miniaturaVetorial(x, y, lado) {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", `${x} ${y} ${lado} ${lado}`);
    s.setAttribute("preserveAspectRatio", "xMidYMid slice");
    s.setAttribute("aria-hidden", "true");
    for (const n of this.camadaVetorial.children) s.appendChild(n.cloneNode(true));
    return s;
  }

  /** Realça um trecho da rota (índice como em aoTocarTrecho) enquanto a pessoa reporta nele. */
  destacarTrecho(i) {
    this.limparDestaqueTrecho();
    const a = this.rotaPontos?.[i];
    const b = this.rotaPontos?.[i + 1];
    if (!a || !b) return;
    const comum = { d: `M${a.x} ${a.y} L${b.x} ${b.y}`, fill: "none", "vector-effect": "non-scaling-stroke",
                    "stroke-linecap": "round" };
    this.trechoDestaque = el("g", { class: "trecho-destaque" }, this.camadaRota);
    el("path", { ...comum, class: "trecho-destaque-borda" }, this.trechoDestaque);
    el("path", { ...comum, class: "trecho-destaque-linha" }, this.trechoDestaque);
  }

  limparDestaqueTrecho() {
    this.trechoDestaque?.remove();
    this.trechoDestaque = null;
  }

  limparRota() {
    cancelAnimationFrame(this.animacao);
    cancelAnimationFrame(this.animacaoTraco);
    this.camadaRota.innerHTML = "";
    this.rotaPontos = null;
    this.trechoDestaque = null;
    this._cameraAntes = null;
    // mantém a origem; remove chegada e caminhante
    for (const p of [...this.pinos]) {
      if (p.g.classList.contains("chegada") || p.g.classList.contains("caminhante")) {
        p.g.remove();
        this.pinos.splice(this.pinos.indexOf(p), 1);
      }
    }
  }
}
