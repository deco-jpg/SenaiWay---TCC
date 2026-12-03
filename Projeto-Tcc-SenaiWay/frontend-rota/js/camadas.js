/**
 * Troca entre "Satélite" (ortofoto) e "Mapa" (desenho em vetor), como no Google Maps.
 *  - O botão de camadas abre um pequeno menu com uma miniatura de cada opção.
 *  - A escolha fica salva (localStorage) e vale na próxima visita.
 *  - O mapa em vetor só é baixado quando alguém abre o menu ou já o tinha escolhido.
 *  - As cores do mapa em vetor mudam com o tema (variáveis --vet-* do CSS).
 */
import { buscarMapaVetorial, urlImagem } from "./api.js";

const CHAVE = "rotas-campus-camada";
const CAMADAS = ["satelite", "mapa"];

function lerSalva() {
  try {
    const v = localStorage.getItem(CHAVE);
    return CAMADAS.includes(v) ? v : null;
  } catch {
    return null; // armazenamento bloqueado (modo privado etc.)
  }
}

function salvar(nome) {
  try { localStorage.setItem(CHAVE, nome); } catch { /* sem problema */ }
}

/**
 * @param {object} p
 * @param {import("./mapa.js").Mapa} p.mapa
 * @param {{largura:number, altura:number, arquivo:string}} p.imagem  metadados de GET /mapa
 * @param {HTMLElement} p.botao  botão que abre o menu
 * @param {HTMLElement} p.menu   contêiner do menu (com botões [data-camada])
 * @param {(texto:string) => void} p.avisar  mostra um aviso rápido (toast)
 */
export function iniciarCamadas({ mapa, imagem, botao, menu, avisar }) {
  const opcoes = [...menu.querySelectorAll("[data-camada]")];
  let vetorial = null; // promessa do download do SVG (só uma vez)

  const garantirVetorial = () => {
    vetorial ??= buscarMapaVetorial()
      .then((texto) => { mapa.carregarVetorial(texto); montarMiniatura(); })
      .catch((e) => { vetorial = null; throw e; });
    return vetorial;
  };

  // --- miniaturas: um recorte do campus (perto da Recepção e da Cantina)
  const LADO = 520, X0 = 140, Y0 = 1340;
  const miniaturaFoto = menu.querySelector(".miniatura-satelite");
  miniaturaFoto.style.backgroundImage = `url("${urlImagem(imagem.arquivo)}")`;
  miniaturaFoto.style.backgroundSize = `${(imagem.largura / LADO) * 100}% ${(imagem.altura / LADO) * 100}%`;
  miniaturaFoto.style.backgroundPosition =
    `${(X0 / (imagem.largura - LADO)) * 100}% ${(Y0 / (imagem.altura - LADO)) * 100}%`;
  function montarMiniatura() {
    menu.querySelector(".miniatura-mapa").replaceChildren(mapa.miniaturaVetorial(X0, Y0, LADO));
  }

  // --- escolha da camada
  const marcar = (nome) => {
    for (const o of opcoes) o.setAttribute("aria-checked", String(o.dataset.camada === nome));
  };

  async function escolher(nome, { persistir = true } = {}) {
    if (nome === "mapa") {
      try {
        await garantirVetorial(); // só troca depois de baixar: nada de tela vazia
      } catch {
        avisar("Não consegui carregar o mapa simples. Mantive o satélite.");
        nome = "satelite";
      }
    }
    mapa.definirCamada(nome);
    marcar(nome);
    if (persistir) salvar(nome);
  }

  // --- abrir/fechar o menu
  const aberto = () => !menu.hidden;
  function abrir() {
    menu.hidden = false;
    botao.setAttribute("aria-expanded", "true");
    garantirVetorial().catch(() => {}); // para a miniatura do mapa aparecer
    menu.querySelector('[aria-checked="true"]')?.focus();
  }
  function fechar({ devolverFoco = false } = {}) {
    menu.hidden = true;
    botao.setAttribute("aria-expanded", "false");
    if (devolverFoco) botao.focus();
  }

  botao.addEventListener("click", () => (aberto() ? fechar() : abrir()));
  for (const o of opcoes) {
    o.addEventListener("click", async () => {
      fechar({ devolverFoco: true });
      await escolher(o.dataset.camada);
    });
  }
  menu.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); fechar({ devolverFoco: true }); }
  });
  document.addEventListener("pointerdown", (e) => {
    if (aberto() && !menu.contains(e.target) && !botao.contains(e.target)) fechar();
  });

  // camada lembrada da última visita (sem salvar de novo)
  escolher(lerSalva() ?? "satelite", { persistir: false });
}
