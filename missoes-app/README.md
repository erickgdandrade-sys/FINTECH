# Missões a Dois 🎯

App para Android em que um manda o outro em **missões secundárias na vida real** — com
marcador no mapa de **Criciúma e Içara (SC)**, objetivo, distância ao vivo e recompensa.

## Como funciona

1. Cada um cria a conta com **usuário e senha** (aba Criar conta).
2. Em **Casal**, digita o usuário do outro. Quando os dois se adicionam, ficam vinculados ❤.
3. **Nova** cria uma **tarefa** (ex.: pagar a conta de luz) ou uma **missão no mapa**
   (ex.: trazer um café, com local marcado em Criciúma/Içara), pra você ou pro seu amor,
   com prazo, tipo e recompensa.
4. Tudo é sincronizado na hora: o outro recebe notificação, vê o card **NOVA MISSÃO**
   no mapa e a tarefa na lista. Aceitar, concluir e cancelar também avisam o outro.
   A aba **Atividade** mostra o histórico do casal.
5. Missão aceita mostra distância ao vivo e a linha até o local; **Rota ↗** abre o Google
   Maps. A ~120 m o celular vibra e libera o **Concluir**. Cumprir = +100 pontos ❤.

### Lembretes de tarefas com prazo

Agendados no próprio celular (funcionam com o app fechado e sem internet):

- **5 dias antes até a véspera:** 1 lembrete por dia, às 09:00
- **No dia:** de 2 em 2 horas (08h, 10h, 12h…) até 1h antes
- **Última hora:** de 15 em 15 minutos (60, 45, 30, 15 min) e na hora

Para chegarem no minuto certo, permita "alarmes exatos" (aba Casal → Notificações).

### Avisos com o app fechado

Sem Firebase: um serviço em segundo plano confere a cada ~15 min o que o outro fez e
mostra a notificação. O Android pode atrasar esse intervalo para economizar bateria. Se o
celular for muito agressivo nisso (Xiaomi, Samsung…), desligue a otimização de bateria
para o app. Com o app aberto, os avisos chegam na hora.

### Sons e ícones

- Efeitos sonoros próprios, gerados por síntese em `scripts/make-sfx.mjs` (nova missão, aceitar,
  missão cumprida, chegada ao local, cancelar, vínculo do casal e toques). As notificações do
  Android também têm som próprio (lembrete e atividade). Dá para desligar em Casal → Sons.
- Ícones: [Phosphor Icons](https://phosphoricons.com) (licença MIT), lista em `src/icons.ts`.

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
- Supabase (login, banco, tempo real) — ver `supabase/`
- Leaflet com mapa OpenStreetMap, travado na região de Criciúma + Içara
- Busca de endereço: Nominatim (OpenStreetMap)
- Capacitor 9 (Android): geolocalização, notificações locais, serviço em 2º plano e vibração
