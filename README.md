# Nuvio Guide

Addon esportivo para Nuvio/Stremio com catálogos, metadados de partidas e suporte ao recurso nativo `stream`.

## Recursos

- Ao Vivo Agora!, Jogos de Hoje e Jogos de Amanhã.
- Metadados de partidas com equipes, competição, horário, estádio, pôster e canais.
- Arquivos de stream por partida; sem fontes cadastradas, resposta `{ "streams": [] }`.

## Como funciona

O manifesto declara `catalog`, `meta` e `stream` para o tipo `channel`. O build gera `addon/stream/channel/{metaId}.json` usando exatamente o mesmo ID publicado no catálogo/meta. O builder relaciona os canais aos IDs em `config/channel-mappings.json` e consulta `config/stream-sources.json` para obter URLs diretas. Cada stream contém `url`, `name` e `title`.

**Atenção:** IDs `tv:fenix:...` identificam canais no Fenix TV; não são URLs de vídeo. O addon estático não consegue convertê-los em streams sem um serviço externo. Para disponibilizar reprodução, cadastre URLs diretas HTTP(S) reais no arquivo de fontes. Nunca use o ID do canal como valor de `url`.

Exemplo ilustrativo (URL fictícia, substitua por uma fonte direta funcional):
```json
{
  "version": 1,
  "sources": {
    "tv:fenix:espn": [
      {"name":"ESPN","title":"ESPN • transmissão principal","url":"https://servidor-exemplo.invalid/live/espn.m3u8"}
    ]
  }
}
```
A configuração inicial tem `sources` vazio; os arquivos são válidos, mas não exibem opções reproduzíveis até o cadastro de URLs reais.

## Teste experimental de embeds do Rei dos Canais\n\nO comando `npm run sync:rei-dos-canais` consulta a API pública e gera `config/stream-sources.json`, relacionando nomes de canais da API aos IDs já existentes em `config/channel-mappings.json`. O gerador não cria canais no catálogo e só publica fontes para canais que já aparecem nas partidas.\n\n**Limitação importante:** a API documenta `embed_url` como endereço para iframe. O comando o marca no título como `Embed`; isso não garante que o player nativo do Nuvio consiga reproduzi-lo. O teste no aplicativo deve confirmar essa compatibilidade. Não converta esses endereços em URLs diretas de mídia sem confirmação do provedor.\n\n## Publicação e desenvolvimento

- `addon/catalog/channel/`: catálogos.
- `addon/meta/channel/`: metadados.
- `addon/stream/channel/`: streams por partida.
- `addon/posters/`: artes.

Hospedagem estática é suficiente. Requer Node.js 20+.

```bash
npm ci
npm test
npm run validate:events
npm run build:addon-catalogs
```


A branch `feat/reidoscanais-embed-stream-test` executa automaticamente a sincronização, os testes e a geração dos recursos do addon sempre que recebe um push. O manifesto dessa branch é destinado exclusivamente ao teste no aplicativo Nuvio.
