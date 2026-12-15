# Nuvio Guide

Addon de guia esportivo para instalações padrão do Nuvio/Stremio, focado exclusivamente em **catálogos, agenda esportiva e metadados de partidas e canais**.

## Recursos

- Catálogo **Ao Vivo Agora!**.
- Catálogo **Jogos de Hoje**.
- Catálogo **Jogos de Amanhã**.
- Metadados de partidas com equipes, competição, horário, estádio, status, pôster e canais associados.
- Links de canal nos metadados com `name` e `category: "channel"`; quando mapeados, incluem também `ids` com a lista ordenada de IDs da configuração.
- Sem resolução, consulta ou entrega de streams.

## Manifesto e publicação

O manifesto estático é `addon/manifest.json`. O addon declara somente os recursos Stremio `catalog` e `meta`, ambos do tipo `channel`.

Os arquivos publicados ficam em:

- `addon/catalog/channel/` — listas de partidas.
- `addon/meta/channel/` — metadados individuais.
- `addon/posters/` — artes das partidas.

O projeto pode ser servido como conteúdo estático. Não requer Cloudflare Worker, Wrangler, endpoint de streaming ou serviço de resolução externo.

## Dados de canais e tabela de IDs

Os nomes de canais recebidos pela grade são preservados nos eventos e publicados como metadados. A tabela de tradução é `config/channel-mappings.json`.

Formato previsto:

```json
{
  "version": 1,
  "mappings": {
    "ESPN": ["tv:fenix:espn"]
  }
}
```

As chaves representam os nomes exibidos na grade esportiva; os valores são listas ordenadas de IDs informados pelo usuário. A busca ignora diferenças de caixa e acentuação. O builder anexa esses IDs aos links de canal nos metadados, mas não faz chamadas ao addon externo, não resolve reprodução e não armazena manifesto, URL base, token ou endpoint. O manifesto continua declarando somente `catalog` e `meta`.

## Desenvolvimento

Requer Node.js 20 ou superior.

```bash
npm ci
npm test
npm run validate:events
npm run collect:events
npm run enrich:team-logos
npm run build:addon-catalogs
```

- `data/events.json` contém os eventos coletados.
- `data/retained-channel-events.json` preserva a identidade e os nomes de canais associados a partidas.
- `scripts/build-addon-catalogs.js` gera manifesto, catálogos, metadados e pôsteres.

## Variáveis de ambiente

Este addon não exige variáveis de ambiente de provedores de TV ou de resolução de streams. As credenciais usadas pelas fontes de coleta de eventos/IA continuam sendo independentes e devem permanecer configuradas somente se os respectivos recursos forem utilizados.
