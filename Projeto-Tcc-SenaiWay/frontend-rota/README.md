# Tela de rota (front de referência)

Implementação completa da parte "mostrar a rota do ponto A ao ponto B".
HTML + CSS + JavaScript puro, sem build. Serve de **referência**: o visual final é o do Figma de vocês (parabéns, ficou legal).

## Rodar

A própria API serve esta pasta em `/`:

```bash
cd senai-mapa-backend
uvicorn app.main:app --reload --host 0.0.0.0
```

- Computador: http://localhost:8000/?origem=A
- Celular (mesma rede Wi-Fi): http://IP-DO-COMPUTADOR:8000/?origem=A
- Rota direta: http://localhost:8000/?origem=REC&destino=N

`--host 0.0.0.0` é o que permite o celular acessar.

## Arquivos

| Arquivo | Responsabilidade |
|---|---|
| `js/api.js` | Todas as chamadas HTTP e as mensagens de erro (404, 422, 501) |
| `js/mapa.js` | Parte principal: SVG, zoom/arraste, pinos e animação da rota |
| `js/app.js` | Estado da tela: lê `?origem`, lista destinos, pede a rota, monta os passos, reporta problemas ao tocar na rota |
| `js/tipos.js` | Tipos de problema do pop-up de reporte (id igual ao `tipo` da API, rótulo e ícone) |
| `js/obstaculos.js` | Funções puras sobre avisos: quais caem na rota, qual está num trecho, "há 5 min"; cópia local dos avisos do próprio aparelho |
| `js/compartilhar.js` | Link da rota e botão de compartilhar |
| `js/tema.js` | Tema claro/escuro |
| `js/camadas.js` | Botão e menu "Tipo de mapa": troca entre satélite e mapa em vetor e lembra a escolha |
| `css/estilo.css` | Visual simples desta referência (no projeto de vocês vale o do Figma) |

## Como a rota aparece na tela (o conceito)

**1. O SVG tem o tamanho da foto.**

```js
svg.setAttribute("viewBox", `0 0 ${mapa.largura} ${mapa.altura}`); // 0 0 1782 3586
```

Agora 1 unidade do SVG = 1 pixel da ortofoto. As coordenadas que a API devolve entram direto, sem conta nenhuma:

```js
// rota.pontos = [{x:394,y:1840}, {x:394,y:1945}, ...]
const d = rota.pontos.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
path.setAttribute("d", d); // "M394 1840 L394 1945 L460 1945 ..."
```

**2. Zoom e arraste só mudam o `viewBox`.**
`viewBox="x y largura altura"` é a janela da foto que aparece. Diminuir a largura aproxima, mudar x/y arrasta. Nada é redesenhado.

**3. Enquadrar a rota.** Pega o menor retângulo que contém todos os pontos, soma uma margem e anima o `viewBox` até ele (`Mapa.enquadrar`).

**4. Animação "desenhando".** Com `pathLength="1"`, o traço inteiro mede 1. Basta animar `stroke-dashoffset` de 1 para 0:

```css
.rota-linha { stroke-dasharray: 1; stroke-dashoffset: 1; transition: stroke-dashoffset 1.4s; }
.rota-linha.visivel { stroke-dashoffset: 0; }
```

**5. Espessura constante.** `vector-effect="non-scaling-stroke"` mantém a linha com 7 px na tela em qualquer zoom. Os pinos usam `scale(unidadesPorPixel)` pelo mesmo motivo.

**6. Ponto caminhando.** `path.getPointAtLength(total * t)` devolve o ponto da rota em `t` (0 a 1). Um `requestAnimationFrame` move a bolinha.

## Levando para o projeto do Figma

Os nomes, cores e layout mudam; a sequência não:

```
ler ?origem  ->  GET /mapa + GET /blocos  ->  desenhar foto e destinos
escolher destino  ->  GET /rotas  ->  path com os pontos  ->  enquadrar  ->  listar passos
```

### Em React (esqueleto)

```jsx
function MapaRota({ mapa, rota }) {
  const d = rota?.pontos.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
  return (
    <svg viewBox={`0 0 ${mapa.largura} ${mapa.altura}`} style={{ width: "100%", height: "100%" }}>
      <image href={`/static/${mapa.arquivo}`} width={mapa.largura} height={mapa.altura} />
      {d && <path d={d} fill="none" stroke="#1a73e8" strokeWidth={7}
                  strokeLinecap="round" strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}
```

Para zoom/arraste no React, guardem o viewBox num `useState` e reaproveitem os métodos `#ativarGestos`, `#zoomEm` e `#limitar` de `mapa.js`, ou usem a biblioteca `react-zoom-pan-pinch` envolvendo o `<svg>`.

Se o front rodar separado (Vite na porta 5173), definam `window.API_BASE = "http://IP:8000"` num `<script>` antes dos módulos do `index.html` (sem isso o front usa a mesma origem da página, que é o certo quando a API serve o front) e confirmem que a origem está em `CORS_ORIGINS` no `.env` da API.

## Desafios para vocês

- **Passos com direção**: implementar `gerar_passos()` no back-end ("vire à direita"). O front já usa `rota.passos` automaticamente quando a lista vem preenchida.
- **Seguir o GPS**: `navigator.geolocation.watchPosition` + conversão de lat/long para pixel (é preciso georreferenciar 2 cantos da ortofoto).
- **Bússola**: girar o mapa com `DeviceOrientationEvent`.
- **Offline**: Service Worker guardando a imagem e o `mapa.json`.

## Recursos da interface

- **Ajuda (botão "?")**: passo a passo de uso, incluindo como escanear o QR code do bloco e o que fazer sem ele.
- **Compartilhar rota**: na tela da rota, abre a folha de compartilhamento do celular (HTTPS) ou, se não houver, um diálogo com o link, "Copiar link" e WhatsApp. O link é a própria URL (`?origem=A&destino=L&acessivel=true`). Só abre para outras pessoas se o sistema estiver publicado (um `localhost` só abre na própria máquina).
- **Tema escuro (botão lua/sol)**: segue o tema do aparelho na primeira visita e guarda a escolha. As cores ficam em variáveis no topo de `css/estilo.css`.
- **Rota acessível**: trechos com escada são marcados com `"acessivel": false` no `mapa.json`. Se o destino só tiver acesso por escada (hoje, o Bloco I), o front explica e oferece "Ver rota com escadas". A rota normal avisa quando passa por escada.
- **Obstáculos reportados**: com a rota aberta, **toque na parte da rota** onde está o problema (cada trecho tem uma faixa de toque larga, invisível). Abre um pop-up com o trecho realçado, as opções do que está acontecendo (obra, passagem bloqueada, obstáculo, piso molhado, piso danificado, acesso comprometido, aglomeração, iluminação ruim, outro) e detalhes opcionais ("Outro" exige a descrição). Se o trecho já tem um aviso, o toque pergunta "ainda existe?" em vez de duplicar. O aviso aparece no mapa como um "!" laranja e na lista da rota. Os tipos ficam em `js/tipos.js`. Quando alguém abre uma rota que passa pelo trecho, o app pergunta "Esse obstáculo ainda existe?"; com **2 respostas "não existe mais" seguidas** ele sai do mapa (uma resposta "ainda existe" zera a contagem). Quem reportou não é perguntado sobre o próprio aviso, e cada pessoa responde uma vez por visita. Os avisos ficam no servidor (`senai-mapa-backend/dados/obstaculos.json`). **Cópia no aparelho:** quem reporta também guarda o aviso no navegador (`localStorage`, por 24 h). Se o servidor esquecer o aviso (hospedagem que reinicia, como a Vercel), ele continua aparecendo para quem o reportou depois de recarregar; o servidor sempre prevalece quando conhece o aviso. Outras pessoas só o veem se o servidor o mantiver.
- **Satélite ou mapa**: o botão de camadas (primeiro da coluna de botões) abre o menu "Tipo de mapa", com uma miniatura de cada opção. "Satélite" é a ortofoto; "Mapa" é o desenho em vetor `mapa_virtualizado.svg` (prédios e áreas verdes; a área fora do campus fica esmaecida, como o borrão da foto), baixado só quando alguém o escolhe ou abre o menu. As cores do mapa em vetor vêm das variáveis `--vet-*` do `css/estilo.css`, com valores para o tema claro e para o escuro, então trocam junto com o tema. A escolha fica salva no aparelho (`localStorage`); se o SVG não carregar, o app avisa e continua no satélite.
- **Legenda**: botão de lista ao lado do mapa. Mostra o significado dos símbolos e os blocos/locais; tocar num item leva o mapa até ele. O texto de cada bloco vem do campo `descricao` do `mapa.json` (ex.: `"descricao": "Administração"`).
- **Aviso de rota inacessível**: aparece como janela no centro da tela, com os botões "Ver rota com escadas" e "Voltar".

