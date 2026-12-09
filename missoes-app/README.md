# Missões a Dois 🎯

App para Android em que um manda o outro em **missões secundárias na vida real** — com
marcador no mapa de **Criciúma e Içara (SC)**, objetivo, distância ao vivo e recompensa.

## Como funciona

1. Cada um instala o app e coloca o nome no **Perfil**.
2. Quem pede toca em **Nova missão**: escreve a missão (ex.: *Traga um café pra mim*),
   escolhe o tipo, marca o local no mapa (ou busca o endereço / usa "onde estou")
   e a recompensa.
3. **Enviar missão** abre o compartilhamento do Android — manda pelo WhatsApp.
4. Quem recebe copia a mensagem, abre o app → **Receber** → cola. A missão aparece no mapa
   com o aviso **NOVA MISSÃO**.
5. **Aceitar missão** mostra a distância ao vivo e a linha até o local; **Rota ↗** abre o
   Google Maps. Chegando a ~120 m o celular vibra e o botão **Concluir** acende.
6. Missão cumprida = **+100 pontos ❤** e uma tela de comemoração. **Avisar** manda o
   código de volta; ao colar em **Receber**, a missão fica como cumprida no celular de quem pediu.

Não tem servidor nem login: as missões viajam dentro do próprio texto da mensagem
(códigos `MAD1.…` e `MADOK.…`) e ficam salvas no celular.

## Baixar o APK

Todo push que mexe em `missoes-app/` roda o workflow **Missões a Dois - APK Android**
no GitHub Actions, que gera o `missoes-a-dois.apk` e publica em
**Releases → Missões a Dois (última versão)** (e também como artefato da execução).
Baixe no celular e instale (autorize "fontes desconhecidas").

## Rodando localmente

Requer Node 24+ (o Capacitor 9 exige).

```sh
npm i
npm run dev            # versão web em http://localhost:5173 (abre no celular pela rede)
npm run android:sync   # build + copia para o projeto Android
npm run android:open   # abre no Android Studio (Run ▶ para instalar no celular)
```

## Stack

- Vite + TypeScript, sem framework
- Leaflet com mapa OpenStreetMap/CARTO, travado na região de Criciúma + Içara
- Busca de endereço: Nominatim (OpenStreetMap)
- Capacitor 9 (Android): geolocalização, compartilhamento e vibração
