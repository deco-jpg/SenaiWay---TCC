/**
 * Compartilhar rota.
 * O link da rota é a própria URL do app com ?origem=..&destino=..(&acessivel=true):
 * quem abre vê a mesma rota. Não precisa de nada no back-end.
 */

export function montarLinkRota({ origem, destino, acessivel }) {
  const p = new URLSearchParams({ origem, destino });
  if (acessivel) p.set("acessivel", "true");
  return `${location.origin}${location.pathname}?${p}`;
}

/**
 * Tenta a folha de compartilhamento do celular (WhatsApp, e-mail, etc.).
 * Ela só existe em HTTPS (ou localhost) e em alguns navegadores.
 * @returns {"compartilhado" | "cancelado" | "usar-dialogo"}
 */
export async function compartilharNativo({ titulo, texto, url }) {
  if (!navigator.share) return "usar-dialogo";
  try {
    await navigator.share({ title: titulo, text: texto, url });
    return "compartilhado";
  } catch (e) {
    return e?.name === "AbortError" ? "cancelado" : "usar-dialogo";
  }
}

/** Copia o texto; se o navegador não deixar (ex.: http fora do localhost), usa o método antigo. */
export async function copiarTexto(texto, campo) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch { /* cai no plano B */ }
  try {
    campo.focus();
    campo.select();
    campo.setSelectionRange(0, texto.length);
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

/** true se o endereço do app é local (outras pessoas não conseguem abrir o link). */
export function enderecoLocal() {
  const h = location.hostname;
  return (
    h === "localhost" || h === "127.0.0.1" || h === "::1" ||
    /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.endsWith(".local")
  );
}
