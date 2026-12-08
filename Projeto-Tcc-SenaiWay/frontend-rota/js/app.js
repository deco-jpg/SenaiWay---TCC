/**
 * Fluxo da tela:
 *
 *   1. QR code abre  .../?origem=A        -> lê a origem da URL
 *   2. Carrega GET /mapa e GET /blocos   -> desenha a foto e os destinos
 *   3. Usuário escolhe o destino         -> GET /rotas?origem=A&destino=L
 *   4. Desenha a rota, enquadra e lista os passos
 *
 * A URL é atualizada (?origem=A&destino=L) para a rota poder ser compartilhada
 * e para o botão "voltar" do celular funcionar.
 */
import {
  buscarDestinos, buscarMapa, buscarObstaculos, buscarRota,
  reportarObstaculo, responderObstaculo, urlImagem,
} from "./api.js";
import { Mapa } from "./mapa.js";
import {
  guardarLocal, haQuanto, lerLocais, mesclarAvisos, obstaculoNoTrecho, obstaculosDaRota,
  responderLocal, sincronizarLocal,
} from "./obstaculos.js";
import { TIPOS, iconeSvg, rotuloObstaculo } from "./tipos.js";
import { iniciarCamadas } from "./camadas.js";
import { iniciarTema } from "./tema.js";
import { compartilharNativo, copiarTexto, enderecoLocal, montarLinkRota } from "./compartilhar.js";

const $ = (id) => document.getElementById(id);

const estado = {
  mapa: null, // instância de Mapa
  imagem: null, // GET /mapa
  destinos: [], // GET /blocos
  origem: null, // id
  destino: null, // id
  rota: null, // GET /rotas
  obstaculos: [], // GET /obstaculos (todos os ativos)
  respondidos: new Set(), // obstáculos que esta pessoa já respondeu/dispensou nesta visita
};

// ------------------------------------------------------------------ início

async function iniciar() {
  const params = new URLSearchParams(location.search);
  try {
    [estado.imagem, estado.destinos, estado.obstaculos] = await Promise.all([
      buscarMapa(),
      buscarDestinos(),
      buscarObstaculos().catch(() => []), // servidor sem obstáculos: o resto funciona igual
    ]);
  } catch (e) {
    return mostrarErro(e.message);
  }

  estado.mapa = new Mapa($("mapa"), estado.imagem, urlImagem(estado.imagem.arquivo));
  estado.mapa.obterFolga = folgas;
  iniciarCamadas({ mapa: estado.mapa, imagem: estado.imagem, botao: $("btn-camadas"), menu: $("menu-camadas"), avisar: toast });
  estado.mapa.desenharDestinos(estado.destinos);
  estado.mapa.desenharObstaculos(estado.obstaculos);
  estado.mapa.aoTocarObstaculo = aoTocarObstaculo;
  estado.mapa.aoTocarTrecho = aoTocarTrecho;
  renderizarTiposDeProblema();
  renderizarLegenda();
  estado.mapa.aoTocarDestino = (id) => {
    if (!estado.origem) return definirOrigem(id);
    if (id !== estado.origem) escolherDestino(id);
  };

  renderizarLista($("lista-destinos"), "", (id) => escolherDestino(id));
  $("acessivel").checked = params.get("acessivel") === "true";

  const origem = params.get("origem")?.toUpperCase();
  if (origem && acharDestino(origem)) {
    definirOrigem(origem, { silencioso: true });
    focarOrigem({ animar: false }); // já abre perto da origem, sem animação
    const destino = params.get("destino")?.toUpperCase();
    if (destino && acharDestino(destino)) escolherDestino(destino, { animar: false });
  } else {
    estado.mapa.verTudo({ animar: false });
    abrirDialogoOrigem();
  }
}

// ---------------------------------------------------------------- origem

function definirOrigem(id, { silencioso = false } = {}) {
  estado.origem = id;
  const o = acharDestino(id);
  $("nome-origem").textContent = o.nome;
  estado.mapa.marcarOrigem(o);
  renderizarLista($("lista-destinos"), $("busca").value, (d) => escolherDestino(d));
  atualizarUrl();
  if (estado.destino && estado.destino !== id) return escolherDestino(estado.destino);
  if (!silencioso) focarOrigem();
}

function focarOrigem({ animar = true } = {}) {
  const o = acharDestino(estado.origem);
  if (!o) return;
  // mostra a origem com uma vizinhança de ~60 m ao redor
  const r = 60 / estado.imagem.metros_por_pixel;
  estado.mapa.enquadrar(
    [{ x: o.x - r, y: o.y - r }, { x: o.x + r, y: o.y + r }],
    folgas(),
    { animar },
  );
}

function abrirDialogoOrigem() {
  renderizarLista($("lista-origens"), "", (id) => {
    $("dlg-origem").close();
    definirOrigem(id);
  }, { ignorarOrigem: false });
  $("dlg-origem").showModal();
}

// ------------------------------------------------------------------ rota

async function escolherDestino(id, { animar = true } = {}) {
  if (!estado.origem) return abrirDialogoOrigem();
  estado.destino = id;
  atualizarUrl();
  esconderErro();
  $("carregando").hidden = false;

  try {
    [estado.rota] = await Promise.all([
      buscarRota(estado.origem, id, $("acessivel").checked),
      atualizarObstaculos(),
    ]);
  } catch (e) {
    $("carregando").hidden = true;
    estado.mapa.limparRota();
    voltarParaEscolhaMantendoDestino();
    // destino só alcançável por escada: explica e oferece a rota com escadas
    if (e.status === 422 && $("acessivel").checked && (await existeRotaComEscadas(id))) {
      return mostrarSemRotaAcessivel(id);
    }
    return mostrarErro(e.message);
  }
  $("carregando").hidden = true;

  mostrarTelaRota();
  estado.mapa.desenharRota(estado.rota.pontos);
  mostrarDicaRota();
  // espera o painel mudar de altura antes de enquadrar
  requestAnimationFrame(() => enquadrarRota({ animar }));
  // depois de a pessoa ver a rota, pergunta sobre os obstáculos que ela passa
  const rotaAtual = estado.rota;
  setTimeout(() => estado.rota === rotaAtual && perguntarSobreObstaculosDaRota(), 1200);
}

/** Há rota normal (com escadas) até o destino? Usado quando a rota acessível não existe. */
async function existeRotaComEscadas(id) {
  try {
    await buscarRota(estado.origem, id, false);
    return true;
  } catch {
    return false;
  }
}

function mostrarSemRotaAcessivel(id) {
  const nome = acharDestino(id)?.nome ?? "esse destino";
  $("texto-sem-acessivel").textContent = `Não há rota acessível até ${nome}: o acesso tem escadas.`;
  $("dlg-sem-acessivel").showModal();
}

/** Falhou ao calcular: volta ao painel de escolha sem esquecer qual destino foi pedido. */
function voltarParaEscolhaMantendoDestino() {
  esconderDicaRota();
  estado.rota = null;
  $("tela-rota").hidden = true;
  $("tela-escolha").hidden = false;
  $("btn-rota").hidden = true;
  expandirPainel();
}

/**
 * Mostra a rota inteira. No celular, se ela não couber com o painel aberto,
 * o painel recolhe sozinho (a alça continua visível) para a rota aparecer
 * por completo sem afastar o mapa além da foto.
 */
function enquadrarRota({ animar = true } = {}) {
  if (!estado.rota) return;
  const coube = estado.mapa.enquadrar(estado.rota.pontos, folgas(), { animar });
  const celular = !matchMedia("(min-width: 900px)").matches;
  if (!coube && celular && !painel.classList.contains("recolhido")) {
    recolherPainel();
    estado.mapa.enquadrar(estado.rota.pontos, folgas(), { animar });
  }
}
// ------------------------------------------------------- painel deslizante

const painel = $("painel");
const cabecaPainel = $("cabeca-painel");
const alcaPainel = $("alca-painel");

const ehDesktop = () => matchMedia("(min-width: 900px)").matches;
const estaRecolhido = () => painel.classList.contains("recolhido");

/** Altura (px) da faixa que sobra com o painel recolhido: cabeça = alça + resumo de uma linha. */
let alturaFaixa = 76;
function medirFaixa() {
  if (!estaRecolhido()) return;
  alturaFaixa = Math.ceil(parseFloat(getComputedStyle(painel).paddingTop) + cabecaPainel.offsetHeight);
  painel.style.setProperty("--peek", `${alturaFaixa}px`);
}

/**
 * Mede o painel agora e de novo no quadro seguinte: ao trocar de tela o conteúdo ainda está
 * sendo montado (tamanho provisório) e o ResizeObserver não avisa quando ele volta ao tamanho
 * anterior; sem a 2ª medida os botões do mapa ficavam parcialmente cobertos pelo painel.
 */
let quadroAlturaPainel = 0;
function atualizarAlturaPainel() {
  medirAlturaPainel();
  cancelAnimationFrame(quadroAlturaPainel);
  quadroAlturaPainel = requestAnimationFrame(medirAlturaPainel);
}

function medirAlturaPainel() {
  medirFaixa();
  const altura = estaRecolhido() ? Math.min(alturaFaixa, painel.offsetHeight) : painel.offsetHeight;
  document.documentElement.style.setProperty("--altura-painel", `${altura}px`);
}

/** Texto da faixa recolhida: o destino/tempo da rota ou, na tela de escolha, a pergunta. */
function atualizarResumoMini() {
  const r = estado.rota;
  $("resumo-mini").textContent = r
    ? `${acharDestino(r.destino).nome} · ${Math.max(1, Math.round(r.tempo_estimado_min))} min · ${Math.round(r.distancia_m)} m`
    : "Para onde você vai?";
}

function recolherPainel() {
  if (ehDesktop()) return;
  atualizarResumoMini();

  painel.classList.add("recolhido");
  painel.scrollTop = 0; // a faixa mostra sempre o topo (alça + resumo), nunca um pedaço rolado
  alcaPainel.setAttribute("aria-expanded", "false");
  alcaPainel.setAttribute("aria-label", "Expandir painel da rota");

  atualizarAlturaPainel();
}

function expandirPainel() {
  painel.classList.remove("recolhido");
  alcaPainel.setAttribute("aria-expanded", "true");
  alcaPainel.setAttribute("aria-label", "Recolher painel da rota");

  atualizarAlturaPainel();
}

/**
 * Arrastar a cabeça do painel: ele acompanha o dedo e, ao soltar, vai para o lado mais próximo
 * (ou para onde a "chicotada" apontar). Um toque simples, sem arrastar, alterna entre aberto e recolhido.
 */
let arrasto = null; // { y0, t0, recolhido, moveu, pos }

cabecaPainel.addEventListener("pointerdown", (e) => {
  if (ehDesktop() || e.button > 0) return;
  arrasto = { y0: e.clientY, t0: performance.now(), recolhido: estaRecolhido(), moveu: false, pos: 0 };
  cabecaPainel.setPointerCapture(e.pointerId);
});

cabecaPainel.addEventListener("pointermove", (e) => {
  if (!arrasto) return;
  const dy = e.clientY - arrasto.y0;
  if (!arrasto.moveu && Math.abs(dy) < 6) return; // ainda é um toque
  arrasto.moveu = true;
  const maximo = Math.max(0, painel.offsetHeight - alturaFaixa); // quanto o painel pode descer
  arrasto.pos = Math.min(maximo, Math.max(0, (arrasto.recolhido ? maximo : 0) + dy));
  painel.style.transition = "none";
  painel.style.transform = `translateY(${arrasto.pos}px)`;
});

function soltarPainel(e, cancelado) {
  if (!arrasto) return;
  const a = arrasto;
  arrasto = null;
  painel.style.transition = ""; // volta a animar o encaixe
  painel.style.transform = "";
  if (cancelado) return;

  if (!a.moveu) {            // toque: alterna
    (a.recolhido ? expandirPainel : recolherPainel)();
    return;
  }
  const dy = e.clientY - a.y0;
  const velocidade = dy / Math.max(1, performance.now() - a.t0); // px/ms; > 0 = descendo
  const meio = Math.max(0, painel.offsetHeight - alturaFaixa) / 2;
  const desceu = Math.abs(velocidade) > 0.4 ? velocidade > 0 : a.pos > meio;
  (desceu ? recolherPainel : expandirPainel)();
}

cabecaPainel.addEventListener("pointerup", (e) => soltarPainel(e, false));
cabecaPainel.addEventListener("pointercancel", (e) => soltarPainel(e, true));

alcaPainel.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  (estaRecolhido() ? expandirPainel : recolherPainel)();
});

function mostrarTelaRota() {
  const r = estado.rota;
  $("tela-escolha").hidden = true;
  $("tela-rota").hidden = false;
  expandirPainel();
  $("btn-rota").hidden = false;
  $("rota-destino").textContent = acharDestino(r.destino).nome;
  $("rota-tempo").textContent = Math.max(1, Math.round(r.tempo_estimado_min));
  atualizarResumoMini();
  $("rota-dist").textContent = Math.round(r.distancia_m);
  $("selo-acessivel").hidden = !$("acessivel").checked;
  // rota normal que passa por escada (campo "acessivel" vem da API)
  $("aviso-escadas").hidden = r.acessivel !== false;
  renderizarObstaculosDaRota();

  const passos = r.passos?.length ? r.passos.map((t) => ({ texto: t })) : passosAPartirDosPontos(r);
  const ol = $("passos");
  ol.innerHTML = "";
  passos.forEach((p, i) => {
    const li = document.createElement("li");
    if (i === 0) li.className = "inicio";
    if (i === passos.length - 1) li.className = "fim";
    li.innerHTML = `<span>${escapar(p.texto)}</span>${p.metros ? `<small>${p.metros} m</small>` : ""}`;
    ol.appendChild(li);
  });
}

/**
 * Enquanto o back-end não preenche "passos" (desafio gerar_passos), montamos
 * uma lista simples a partir dos nomes das passagens.
 * Convenção do mapa.json: passagens se chamam "Trecho (detalhe)".
 * "Via principal (Bloco A)" e "Via principal (Recepção)" viram um passo só:
 * "Siga por Via principal", com a soma das distâncias.
 */
function passosAPartirDosPontos(rota) {
  const mpp = estado.imagem.metros_por_pixel;
  const pts = rota.pontos;
  const base = (nome) => nome.replace(/\s*\(.*\)\s*$/, "");
  const passos = [{ texto: `Saia de ${pts[0].nome}` }];

  for (let i = 1; i < pts.length - 1; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) * mpp;
    const nome = base(pts[i].nome);
    const anterior = passos[passos.length - 1];
    if (anterior.via === nome) anterior.m += seg;
    else passos.push({ via: nome, m: seg });
  }
  const ultimoSeg = pts.length > 1
    ? Math.hypot(pts.at(-1).x - pts.at(-2).x, pts.at(-1).y - pts.at(-2).y) * mpp : 0;
  if (passos.length > 1) passos[passos.length - 1].m += ultimoSeg;

  return [
    passos[0],
    ...passos.slice(1).map((p) => ({ texto: `Siga por ${p.via}`, metros: Math.round(p.m) })),
    { texto: `Chegada: ${pts.at(-1).nome}` },
  ];
}

function voltarParaEscolha() {
  esconderDicaRota();
  esconderErro();
  estado.destino = null;
  estado.rota = null;
  estado.mapa.limparRota();
  $("tela-rota").hidden = true;
  $("tela-escolha").hidden = false;
  expandirPainel();
  $("btn-rota").hidden = true;
  atualizarUrl();
  requestAnimationFrame(() => focarOrigem());
}

// ----------------------------------------------------------------- lista

function renderizarLista(container, filtro, aoEscolher, { ignorarOrigem = true } = {}) {
  const termo = normalizar(filtro);
  const itens = estado.destinos.filter(
    (d) => (!ignorarOrigem || d.id !== estado.origem) &&
      (!termo || normalizar(`${d.nome} ${d.id}`).includes(termo)),
  );
  container.innerHTML = "";
  if (!itens.length) {
    container.innerHTML = `<p class="vazio">Nada encontrado.</p>`;
    return;
  }
  for (const grupo of [["bloco", "Blocos"], ["local", "Locais"]]) {
    const doGrupo = itens.filter((d) => d.tipo === grupo[0]);
    if (!doGrupo.length) continue;
    const h = document.createElement("h3");
    h.textContent = grupo[1];
    container.appendChild(h);
    const wrap = document.createElement("div");
    wrap.className = `itens ${grupo[0]}`;
    for (const d of doGrupo) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "item";
      b.innerHTML = d.tipo === "bloco"
        ? `<span class="letra">${escapar(d.id)}</span><span>${escapar(d.nome)}</span>`
        : `<span>${escapar(d.nome)}</span>`;
      b.title = d.nome;
      b.addEventListener("click", () => aoEscolher(d.id));
      wrap.appendChild(b);
    }
    container.appendChild(wrap);
  }
}

// ------------------------------------------------------------ utilidades

const acharDestino = (id) => estado.destinos.find((d) => d.id === id);
const normalizar = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const escapar = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Pixels de tela cobertos pelo cabeçalho e pelo painel (no celular). */
function folgas() {
  const desktop = matchMedia("(min-width: 900px)").matches;
  return {
    topo: $("topo").offsetHeight + 16,
    // painel recolhido: só a cabeça (alça + resumo) cobre o mapa
    base: desktop ? 0
      : painel.classList.contains("recolhido") ? Math.min(alturaFaixa, painel.offsetHeight)
      : painel.offsetHeight,
  };
}

function atualizarUrl() {
  const p = new URLSearchParams();
  if (estado.origem) p.set("origem", estado.origem);
  if (estado.destino) p.set("destino", estado.destino);
  if ($("acessivel").checked) p.set("acessivel", "true");
  history.replaceState(null, "", `${location.pathname}?${p}`);
}

function mostrarErro(msg) {
  $("erro").textContent = msg;
  $("erro").hidden = false;
}
function esconderErro() {
  $("erro").hidden = true;
}

// ----------------------------------------------------------- compartilhar

function dadosCompartilhamento() {
  const r = estado.rota;
  if (!r) return null;
  const origem = acharDestino(r.origem), destino = acharDestino(r.destino);
  const acessivel = $("acessivel").checked;
  const min = Math.max(1, Math.round(r.tempo_estimado_min));
  return {
    url: montarLinkRota({ origem: r.origem, destino: r.destino, acessivel }),
    titulo: `Rota: ${origem.nome} → ${destino.nome}`,
    texto: `Rota no campus SENAI: de ${origem.nome} até ${destino.nome} ` +
      `(${Math.round(r.distancia_m)} m, cerca de ${min} min a pé${acessivel ? ", sem escadas" : ""}).`,
  };
}

async function aoCompartilhar() {
  const dados = dadosCompartilhamento();
  if (!dados) return;
  const resultado = await compartilharNativo(dados);
  if (resultado === "usar-dialogo") abrirDialogoCompartilhar(dados);
}

function abrirDialogoCompartilhar(dados) {
  $("compartilhar-resumo").textContent = dados.texto;
  $("link-rota").value = dados.url;
  $("btn-whatsapp").href = `https://wa.me/?text=${encodeURIComponent(`${dados.texto}\n${dados.url}`)}`;
  $("btn-copiar").textContent = "Copiar link";
  $("aviso-copia").textContent = "";
  $("aviso-local").hidden = !enderecoLocal();
  $("dlg-compartilhar").showModal();
  $("link-rota").select();
}

// ------------------------------------------------------------- avisos rápidos

let timerToast;
function toast(mensagem) {
  const el = $("toast");
  el.textContent = mensagem;
  el.hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => { el.hidden = true; }, 4500);
}

// ------------------------------------------------------------- obstáculos

/** Busca os obstáculos ativos e redesenha os marcadores. Nunca falha: erro = mantém o que já tinha. */
async function atualizarObstaculos() {
  try {
    // o servidor manda; a cópia guardada neste aparelho só entra se o servidor não conhece o aviso
    estado.obstaculos = mesclarAvisos(await buscarObstaculos(), lerLocais());
  } catch {
    return;
  }
  estado.mapa?.desenharObstaculos(estado.obstaculos);
  if (estado.rota) renderizarObstaculosDaRota();
}

function renderizarObstaculosDaRota() {
  const lista = $("obstaculos-rota");
  const obstaculos = obstaculosDaRota(estado.rota, estado.obstaculos);
  lista.innerHTML = obstaculos
    .map((o) => `<li><strong>⚠️ Problema no caminho</strong>${escapar(rotuloObstaculo(o))}` +
      `<small>Reportado ${haQuanto(o.criado_em)}</small></li>`)
    .join("");
  lista.hidden = !obstaculos.length;
}

// --- pergunta "ainda existe?"

let filaPerguntas = [];
let perguntaAtual = null;

function perguntarSobreObstaculosDaRota() {
  if (document.querySelector("dialog[open]")) return; // não atropela outra janela aberta
  const ids = obstaculosDaRota(estado.rota, estado.obstaculos)
    .filter((o) => !estado.respondidos.has(o.id))
    .map((o) => o.id);
  if (ids.length) perguntarObstaculos(ids);
}

/** Toque num marcador "!" do mapa. */
function aoTocarObstaculo(id) {
  if (estado.respondidos.has(id)) {
    const o = estado.obstaculos.find((x) => x.id === id);
    return toast(o ? `${rotuloObstaculo(o)}. Você já respondeu sobre ele nesta visita.` : "Você já respondeu sobre este obstáculo.");
  }
  perguntarObstaculos([id]);
}

function perguntarObstaculos(ids) {
  if ($("dlg-confirmar-obstaculo").open) return; // já tem uma pergunta na tela
  filaPerguntas = [...ids];
  proximaPergunta();
}

function proximaPergunta() {
  const dlg = $("dlg-confirmar-obstaculo");
  while (filaPerguntas.length) {
    const id = filaPerguntas.shift();
    const o = estado.obstaculos.find((x) => x.id === id);
    if (!o) continue; // já saiu do mapa
    perguntaAtual = o;
    $("texto-confirmar").textContent = rotuloObstaculo(o);
    $("meta-confirmar").textContent = `Reportado ${haQuanto(o.criado_em)}.`;
    if (!dlg.open) dlg.showModal();
    return;
  }
  perguntaAtual = null;
  if (dlg.open) dlg.close();
}

/** Responde no servidor; se ele já esqueceu o aviso (404) mas há cópia neste aparelho, vale a cópia. */
async function responderAviso(id, aindaExiste) {
  try {
    const r = await responderObstaculo(id, aindaExiste);
    sincronizarLocal(id, r);
    return r;
  } catch (e) {
    const local = e.status === 404 ? responderLocal(id, aindaExiste) : null;
    if (!local) throw e;
    return local;
  }
}

async function responderPergunta(aindaExiste) {
  const o = perguntaAtual;
  if (!o) return;
  estado.respondidos.add(o.id);
  const botoes = [$("btn-obs-sim"), $("btn-obs-nao"), $("btn-obs-pular")];
  botoes.forEach((b) => { b.disabled = true; });
  try {
    const r = await responderAviso(o.id, aindaExiste);
    toast(aindaExiste ? "Obrigado! Registramos que o obstáculo continua."
      : r.removido ? "Obrigado! O obstáculo saiu do mapa."
        : "Obrigado! Se mais alguém confirmar que ele sumiu, sai do mapa.");
    await atualizarObstaculos();
  } catch (e) {
    toast(e.message);
    await atualizarObstaculos();
  } finally {
    botoes.forEach((b) => { b.disabled = false; });
    proximaPergunta();
  }
}

// --- reportar (toque num trecho da rota)

let trechoEmReporte = null; // { indice, de, para } enquanto o pop-up está aberto

/** Monta, uma vez, os botões de tipo de problema (radios, para funcionar com teclado e leitor de tela). */
function renderizarTiposDeProblema() {
  $("tipos-grade").innerHTML = TIPOS.map((t) =>
    `<label class="tipo${t.id === "outro" ? " tipo-largo" : ""}">` +
    `<input type="radio" name="tipo-obstaculo" value="${t.id}">` +
    `<span>${iconeSvg(t.id, 20)}<b>${escapar(t.rotulo)}</b></span></label>`).join("");
}

const tipoEscolhido = () => document.querySelector('input[name="tipo-obstaculo"]:checked')?.value;

/** "Outro" pede a descrição; os demais deixam os detalhes opcionais. */
function atualizarRotuloDetalhes() {
  const obrigatorio = tipoEscolhido() === "outro";
  $("obstaculo-rotulo-detalhes").textContent = obrigatorio ? "Descreva o problema (obrigatório)" : "Detalhes (opcional)";
}

/** Toque numa parte da rota desenhada: abre o "reportar problema" daquele trecho. */
function aoTocarTrecho(indice) {
  const pontos = estado.rota?.pontos;
  const a = pontos?.[indice];
  const b = pontos?.[indice + 1];
  if (!a || !b || document.querySelector("dialog[open]")) return;
  esconderDicaRota();

  // já existe um aviso neste trecho: em vez de duplicar, pergunta se ele ainda existe
  const existente = obstaculoNoTrecho(estado.obstaculos, a.id, b.id);
  if (existente) return aoTocarObstaculo(existente.id);

  trechoEmReporte = { indice, de: a.id, para: b.id };
  estado.mapa.destacarTrecho(indice);
  const metros = Math.max(1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) * estado.imagem.metros_por_pixel));
  $("obstaculo-trecho").textContent = `${a.nome} → ${b.nome} (≈ ${metros} m)`;
  document.querySelectorAll('input[name="tipo-obstaculo"]').forEach((r) => { r.checked = false; });
  atualizarRotuloDetalhes();
  $("obstaculo-descricao").value = "";
  $("obstaculo-contador").textContent = "0/200";
  $("obstaculo-erro").hidden = true;
  const dlg = $("dlg-obstaculo");
  dlg.showModal();
  // no celular o pop-up cobre a parte de baixo: leva o trecho tocado para a faixa livre, acima dele
  if (!matchMedia("(min-width: 900px)").matches) {
    estado.mapa.centralizarEm((a.x + b.x) / 2, (a.y + b.y) / 2,
      { topo: $("topo").offsetHeight + 8, base: dlg.offsetHeight });
  }
}

async function enviarObstaculo() {
  if (!trechoEmReporte) return;
  const { de, para } = trechoEmReporte;
  const tipo = tipoEscolhido();
  const descricao = $("obstaculo-descricao").value.trim();
  const erro = $("obstaculo-erro");
  const problema = !tipo ? "Escolha o que está acontecendo."
    : tipo === "outro" && descricao.length < 3 ? "Descreva o problema com pelo menos 3 letras." : "";
  if (problema) {
    erro.textContent = problema;
    erro.hidden = false;
    return;
  }
  erro.hidden = true;
  const botao = $("btn-enviar-obstaculo");
  botao.disabled = true;
  try {
    const criado = await reportarObstaculo(de, para, tipo, descricao);
    guardarLocal(criado); // cópia neste aparelho: o aviso não some ao recarregar se o servidor o esquecer
    estado.respondidos.add(criado.id); // quem avisou não precisa responder à própria pergunta
    $("dlg-obstaculo").close();
    toast("Obrigado! O aviso foi registrado e aparece no mapa.");
    await atualizarObstaculos();
  } catch (e) {
    erro.textContent = e.message;
    erro.hidden = false;
  } finally {
    botao.disabled = false;
  }
}

// dica passageira "Toque na rota para reportar um problema"
let timerDicaRota;
function mostrarDicaRota() {
  clearTimeout(timerDicaRota);
  $("dica-rota").hidden = false;
  timerDicaRota = setTimeout(esconderDicaRota, 7000);
}
function esconderDicaRota() {
  clearTimeout(timerDicaRota);
  $("dica-rota").hidden = true;
}

// ---------------------------------------------------------------- legenda

function renderizarLegenda() {
  const preencher = (ul, tipo) => {
    ul.innerHTML = "";
    for (const d of estado.destinos.filter((x) => x.tipo === tipo)) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.innerHTML = (tipo === "bloco"
        ? `<span class="letra">${escapar(d.id)}</span>`
        : `<span class="ponto-local" aria-hidden="true"></span>`) +
        `<span class="legenda-textos"><strong>${escapar(d.nome)}</strong>` +
        `${d.descricao ? `<small>${escapar(d.descricao)}</small>` : ""}</span>`;
      b.addEventListener("click", () => focarEm(d.id));
      li.appendChild(b);
      ul.appendChild(li);
    }
  };
  preencher($("legenda-blocos"), "bloco");
  preencher($("legenda-locais"), "local");
  $("legenda-locais").previousElementSibling.hidden = !$("legenda-locais").children.length;
}

/** Fecha a legenda e leva o mapa até o bloco/local escolhido. */
function focarEm(id) {
  const d = acharDestino(id);
  $("dlg-legenda").close();
  if (!d) return;
  const r = 300;
  estado.mapa.enquadrar([{ x: d.x - r, y: d.y - r }, { x: d.x + r, y: d.y + r }], folgas());
}

// --------------------------------------------------------------- eventos

$("busca").addEventListener("input", (e) =>
  renderizarLista($("lista-destinos"), e.target.value, (id) => escolherDestino(id)));
$("acessivel").addEventListener("change", () => {
  atualizarUrl();
  if (estado.destino) escolherDestino(estado.destino);
});
$("btn-trocar").addEventListener("click", voltarParaEscolha);
$("btn-ajuda").addEventListener("click", () => $("dlg-ajuda").showModal());
$("btn-legenda").addEventListener("click", () => $("dlg-legenda").showModal());
$("btn-enviar-obstaculo").addEventListener("click", enviarObstaculo);
$("btn-cancelar-obstaculo").addEventListener("click", () => $("dlg-obstaculo").close());
$("tipos-grade").addEventListener("change", atualizarRotuloDetalhes);
// ao fechar o pop-up (enviar, cancelar, Esc, ×) o trecho deixa de ficar realçado
$("dlg-obstaculo").addEventListener("close", () => {
  estado.mapa?.limparDestaqueTrecho();
  estado.mapa?.restaurarCamera();
  trechoEmReporte = null;
});
$("obstaculo-descricao").addEventListener("input", (e) => {
  $("obstaculo-contador").textContent = `${e.target.value.length}/200`;
});
$("btn-obs-sim").addEventListener("click", () => responderPergunta(true));
$("btn-obs-nao").addEventListener("click", () => responderPergunta(false));
$("btn-obs-pular").addEventListener("click", () => {
  if (perguntaAtual) estado.respondidos.add(perguntaAtual.id);
  proximaPergunta();
});
// Esc na pergunta: dispensa esta e as demais desta vez
$("dlg-confirmar-obstaculo").addEventListener("cancel", () => {
  if (perguntaAtual) estado.respondidos.add(perguntaAtual.id);
  filaPerguntas = [];
  perguntaAtual = null;
});
// voltou para a aba/app: pega os avisos que outras pessoas fizeram
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && estado.mapa) atualizarObstaculos();
});
$("btn-compartilhar").addEventListener("click", aoCompartilhar);
$("btn-copiar").addEventListener("click", async () => {
  const ok = await copiarTexto($("link-rota").value, $("link-rota"));
  $("btn-copiar").textContent = ok ? "Copiado ✓" : "Copiar link";
  $("aviso-copia").textContent = ok
    ? "Link copiado! É só colar na conversa."
    : "Não consegui copiar sozinho. Toque no link, segure e escolha “Copiar”.";
});
$("btn-fechar-sem-acessivel").addEventListener("click", () => $("dlg-sem-acessivel").close());
$("btn-ver-escadas").addEventListener("click", () => {
  $("dlg-sem-acessivel").close();
  if (!estado.destino) return;
  $("acessivel").checked = false;
  atualizarUrl();
  escolherDestino(estado.destino);
});
iniciarTema($("btn-tema"));
$("btn-origem").addEventListener("click", abrirDialogoOrigem);
$("btn-tudo").addEventListener("click", () => estado.mapa?.verTudo());
// a dica "Toque na rota…" some assim que a pessoa mexe no mapa ou abre o menu de camadas
$("mapa").addEventListener("pointerdown", esconderDicaRota);
$("btn-camadas").addEventListener("click", esconderDicaRota);
$("btn-rota").addEventListener("click", () => enquadrarRota());

// Os botões do mapa ficam sempre logo acima do painel (que muda de altura).
new ResizeObserver(atualizarAlturaPainel).observe(painel);

atualizarAlturaPainel();

iniciar();
