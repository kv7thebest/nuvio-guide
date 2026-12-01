# Nuvio Guide

Guia de eventos esportivos e organizador de fontes para o Nuvio.

## Coleta inicial de futebol

A primeira versão do coletor acessa diretamente as páginas públicas do Futebol na TV:

- `/jogos-aovivo`
- `/jogos-hoje`
- `/jogos-amanha`

O GitHub Actions está configurado para executar a coleta a cada cinco minutos e também manualmente (`workflow_dispatch`). Os dados normalizados são publicados em `data/events.json`.

### Desenvolvimento local

Requer Node.js 20 ou superior.

```bash
npm install
npm run collect:events
npm test
```

O coletor preserva o feed anterior e falha se não conseguir extrair nenhum evento, evitando publicar acidentalmente uma agenda vazia. A extração HTML inicial é experimental e precisa ser validada contra as páginas reais; status individuais, placares e estados de adiamento/encerramento ainda não estão confirmados pela fonte.

## Integração com fontes dos addons

A descoberta de fontes dos addons é um requisito central da aplicação e será implementada após a inspeção dos addons provedores que serão fornecidos. O Guide deve exibir somente fontes efetivamente retornadas por esses addons e respeitar a ordem configurada no Nuvio.
