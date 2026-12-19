# Pedala Brasil 🇧🇷🚴

Treino indoor de ciclismo, no estilo MyWhoosh/Zwift, com **rotas do Brasil**. Conecta ao rolo inteligente
por Bluetooth e simula **subida, descida, vento, rolagem do piso e altitude**.

## Usar online

**https://gabriellanderqa.github.io/pedala-brasil/**: abra no Chrome/Edge (PC ou Android) e conecte o rolo.
Cada push na `main` publica uma nova versão automaticamente (`.github/workflows/pages.yml`).

## Como rodar

```bash
npm install
npm run dev      # abre em http://localhost:5173 (e na rede local, para testar no celular)
npm run build    # gera a versão de produção em dist/
```

> Web Bluetooth exige **HTTPS** (ou `localhost`). Para usar no celular, publique o `dist/` em qualquer
> hospedagem com HTTPS (Netlify, Vercel, GitHub Pages, Cloudflare Pages) e "Adicionar à tela inicial".

| Plataforma | Navegador |
|---|---|
| Windows / macOS / Linux / ChromeOS | Chrome ou Edge |
| Android | Chrome |
| iPhone / iPad | App **Bluefy** (Safari não tem Web Bluetooth); app nativo no roadmap |

## Rolos compatíveis

A conexão detecta o protocolo automaticamente, na ordem:

1. **FTMS** (Fitness Machine Service): padrão da maioria dos rolos atuais. ThinkRider (X7, **XX Pro**, A1…),
   Wahoo KICKR (firmware recente), Tacx, Elite, Saris, Magene, JetBlack, Van Rysel, Zycle etc.
2. **Tacx FE-C via Bluetooth**: Tacx com firmware antigo.
3. **Wahoo legado**: KICKR, Snap e Core antigos (característica proprietária).
4. **Cycling Power**: qualquer rolo ou medidor de potência, só leitura (sem controle de resistência).

Cinta cardíaca Bluetooth (padrão Heart Rate) também é suportada.

## Como a simulação funciona

- **Física** (`src/sim/physics.ts`): a potência dos pedais vira velocidade virtual considerando gravidade,
  rolagem (asfalto ou paralelepípedo), arrasto aerodinâmico pela posição na bike, vento e densidade do ar,
  que cai com a altitude. Nas descidas, a gravidade acelera; há "freio automático" acima de 75 km/h.
- **Rolo (modo SIM)**: a cada segundo são enviados a inclinação (com o ajuste de "realismo"), o vento contra,
  o Crr do piso e o coeficiente de vento. O rolo endurece na subida e alivia na descida.
- **Modo ERG**: potência alvo fixa, para treinos estruturados.
- **Vento**: cada rota tem um vento típico, com direção e rajadas. Opcionalmente usa o **vento real agora**
  no local (Open-Meteo). Muda conforme a direção da estrada, então em cada curva ele pode virar contra ou a favor.

## Rotas

Embutidas (perfil **aproximado**, a partir de pontos-chave de altitude): Serra do Rio do Rastro (SC),
Estrada da Graciosa – descida (PR), Vista Chinesa (RJ), Aterro do Flamengo (RJ), Campos do Jordão (SP),
Volta da USP (SP), Eixo Monumental (DF) e Gramado–Canela (RS).

Para a rota **exata**, importe um **GPX/TCX** com altitude (Strava → rota/atividade → Exportar GPX; Komoot;
RideWithGPS; Garmin). O app calcula distância, inclinação, curvas e direção real (para o vento).

Ao final, envie direto ao Strava (veja abaixo) ou baixe o **.TCX** com potência, cadência, FC e altimetria para enviar ao Strava, Garmin Connect,
TrainingPeaks ou intervals.icu.

## Envio direto ao Strava

No fim do pedal, o botão **Enviar ao Strava** sobe a atividade como *pedal virtual*, com potência,
cadência, FC, altimetria e o traçado da rota no mapa. Na primeira vez, o app pede a autorização no site
do Strava e, na volta, envia o pedal que estava esperando.

O Strava exige uma chave secreta para conectar contas, e ela não pode ficar no site. Por isso existe um
pequeno intermediário em `strava-worker/`, que roda grátis na Vercel (ou no Cloudflare Workers). Configuração:

1. **App no Strava:** em <https://www.strava.com/settings/api>, use (ou crie) um app com
   *Authorization Callback Domain* = `gabriellanderqa.github.io`. Anote o **Client ID** e o **Client Secret**.
   O mesmo app pode servir a outros projetos que usam `localhost` como retorno: o app pede também as
   permissões de leitura (`activity:read_all`, `profile:read_all`) para não reduzir o acesso deles.
2. **Intermediário na Vercel:** em <https://vercel.com/new>, importe este repositório e, antes do *Deploy*:
   - *Project Name*: `pedala-brasil-strava`;
   - *Root Directory*: `strava-worker`;
   - *Framework Preset*: `Other`;
   - *Environment Variables*:
     - `STRAVA_CLIENT_ID`: o Client ID;
     - `STRAVA_CLIENT_SECRET`: o Client Secret;
     - `ALLOWED_ORIGINS`: `https://gabriellanderqa.github.io`.

   O endereço fica algo como `https://pedala-brasil-strava.vercel.app`. Para conferir, abra
   `<endereço>/x` no navegador: deve aparecer `Origem não permitida`, sinal de que está no ar.
   (No Cloudflare Workers: crie um worker, cole `strava-worker/worker.js` e cadastre as mesmas variáveis.)
3. **Site:** o Client ID e o endereço do intermediário ficam em `src/strava/strava.ts`. Para usar outros
   sem mexer no código, crie as variáveis `STRAVA_CLIENT_ID` e `STRAVA_PROXY` no GitHub, em
   *Settings → Secrets and variables → Actions → Variables*.

Para testar localmente: `VITE_STRAVA_CLIENT_ID=... VITE_STRAVA_PROXY=... npm run dev`
(inclua `http://localhost:5173` em `ALLOWED_ORIGINS`; o Strava aceita `localhost` como retorno).

Um app no Strava em modo pessoal aceita só 1 atleta conectado. Para liberar para outras pessoas, é preciso
pedir a revisão do app ao Strava.

## Mundos 3D com dados reais

As 8 rotas do app têm um mundo 3D gerado a partir de dados abertos:

- **Traçado da estrada:** OpenStreetMap (via roteador OSRM), © colaboradores do OpenStreetMap, licença ODbL.
- **Relevo:** AWS Terrain Tiles (SRTM/NASA e outras fontes públicas), ~30 m de resolução.
- **Altimetria da pista:** o relevo suavizado e limitado a uma inclinação máxima por rota (14% na serra). O SRTM mistura a estrada com o
  paredão nos cotovelos, e sem esse ajuste apareceriam rampas impossíveis.

Para gerar ou regenerar um mundo (os arquivos vão para `public/worlds/<id>/`):

```bash
npm run build:world -- rio-do-rastro
```

Novas rotas são cadastradas em `scripts/build-world.mjs`, com os pontos de partida e chegada e o trecho a recortar.
Para gerar todos de uma vez, rode `npm run build:world` sem argumentos.

Cada rota define o tipo de cenário, e o renderizador (`src/world/world3d.ts`, Three.js) monta o ambiente a partir disso:

| Rota | Cenário |
|---|---|
| Serra do Rio do Rastro | Mata Atlântica, araucárias e campos de altitude, defensas no precipício |
| Estrada da Graciosa | calçamento de paralelepípedo no meio da mata |
| Vista Chinesa | mata da Tijuca, com o mar ao fundo |
| Aterro do Flamengo | avenida de mão única, palmeiras, gramados, prédios e mar |
| Campos do Jordão | subida da SP-123 pela Mantiqueira, com araucárias no alto |
| Volta da USP | avenidas do campus, prédios e postes |
| Eixo Monumental | cerrado com ipês, gramados e prédios brancos |
| Gramado – Canela | hortênsias na beira da estrada, chalés e araucárias |

## Estrutura

```
src/ble/        protocolos Bluetooth (ftms, fec, cps/wahoo, manager)
src/sim/        física, vento/clima, gravação + exportação TCX
src/routes/     modelo de rota, rotas brasileiras, importador GPX
src/render/     estrada pseudo-3D (2D) e altimetria
src/world/      mundos 3D com relevo e estrada reais (Three.js)
src/strava/     envio de atividades ao Strava
strava-worker/  intermediário do Strava (Vercel ou Cloudflare Workers)
scripts/        geração dos mundos 3D a partir de OSM + relevo de satélite
src/main.ts     telas, loop de simulação e integração
```

## Roadmap sugerido

- [ ] App nativo (Capacitor + `@capacitor-community/bluetooth-le`) para iOS/Android nas lojas, reaproveitando todo o código
- [ ] ANT+ no PC (pendrive USB, via Electron/WebUSB) para rolos sem Bluetooth
- [ ] Gerar as rotas embutidas a partir de GPX reais (com mapa do trajeto)
- [x] Gráficos 3D (Three.js) com relevo real: protótipo na Serra do Rio do Rastro
- [x] Mundos 3D para todas as rotas do app
- [ ] Mundo 3D para GPX importado
- [ ] Treinos estruturados (importar .zwo/.erg/.mrc) e planos de treino
- [x] Envio direto ao Strava (OAuth)
- [ ] Multiplayer, grupos e eventos; vácuo (drafting) atrás de outros ciclistas
- [ ] Ajuste de inclinação máxima e descidas mais suaves por modelo de rolo
