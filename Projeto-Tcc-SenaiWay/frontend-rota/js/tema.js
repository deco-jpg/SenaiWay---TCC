/**
 * Tema claro/escuro.
 *  - 1ª visita: segue o tema do celular/computador (prefers-color-scheme).
 *  - Ao tocar no botão: troca e lembra a escolha (localStorage).
 * O atributo data-tema no <html> liga as variáveis de cor do CSS.
 * (O index.html já aplica o tema salvo antes de desenhar, para não piscar.)
 */
const CHAVE = "rotas-campus-tema";
const COR_BARRA = { claro: "#0b4f9c", escuro: "#1f242a" };

function lerSalvo() {
  try {
    const v = localStorage.getItem(CHAVE);
    return v === "claro" || v === "escuro" ? v : null;
  } catch {
    return null; // armazenamento bloqueado (modo privado etc.)
  }
}

function salvar(tema) {
  try { localStorage.setItem(CHAVE, tema); } catch { /* sem problema */ }
}

export function temaAtual() {
  return document.documentElement.dataset.tema === "escuro" ? "escuro" : "claro";
}

function aplicar(tema) {
  document.documentElement.dataset.tema = tema;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", COR_BARRA[tema]);
}

export function iniciarTema(botao) {
  const sistema = matchMedia("(prefers-color-scheme: dark)");
  aplicar(lerSalvo() ?? (sistema.matches ? "escuro" : "claro"));

  const atualizarBotao = () => {
    const escuro = temaAtual() === "escuro";
    const texto = escuro ? "Usar tema claro" : "Usar tema escuro";
    botao.title = texto;
    botao.setAttribute("aria-label", texto);
  };

  // se a pessoa nunca escolheu, acompanha o sistema quando ele mudar
  sistema.addEventListener("change", (e) => {
    if (lerSalvo()) return;
    aplicar(e.matches ? "escuro" : "claro");
    atualizarBotao();
  });

  botao.addEventListener("click", () => {
    const novo = temaAtual() === "escuro" ? "claro" : "escuro";
    aplicar(novo);
    salvar(novo);
    atualizarBotao();
  });

  atualizarBotao();
}
