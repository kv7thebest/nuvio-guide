# Nuvio Guide

Addon de guia esportivo para qualquer instalação padrão do Nuvio, com resolução de reprodução server-side usando exclusivamente o addon Fenix TV.

## Recursos

- Catálogos: Ao Vivo Agora!, Jogos de Hoje e Jogos de Amanhã.
- Metadados esportivos publicados em `addon/`.
- Recurso Stremio `stream/channel/{id}.json`, executado pelo Cloudflare Worker.
- Mapeamento exclusivo dos canais de eventos para os nomes exatos cadastrados em Fenix TV.
- Cache em memória do catálogo Fenix TV com TTL de 5 minutos.
- Nenhuma dependência de fork, bridge ou alteração no aplicativo Nuvio.

## Implantação obrigatória do backend

O GitHub Pages hospeda apenas arquivos estáticos e não executa a rota `/stream`. O manifesto que deve ser instalado no Nuvio é o servido pelo Cloudflare Worker, não o manifesto estático do GitHub Pages.

1. Faça deploy do Worker deste repositório:
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
2. Opcionalmente configure a URL/token como secret (o fallback padrão está no arquivo de configuração de canais):
   ```bash
   npx wrangler secret put FENIXTV_BASE_URL
   ```
   O valor deve ser a Base URL do Fenix TV, sem `/manifest.json`.
3. Instale no Nuvio o endereço do Worker:
   `https://nuvio-guide-fenix.<seu-subdominio>.workers.dev/manifest.json`

O Worker declara `catalog`, `meta` e `stream`; encaminha catálogo/metadados estáticos e resolve streams em tempo real. Ele lê os canais do evento, aplica somente os destinos definidos em `config/tv-addon-mappings.json`, procura esses nomes no catálogo Fenix TV e consulta o endpoint stream de cada item correspondente. Somente URLs HTTP/HTTPS válidas são retornadas.

## Configuração Fenix TV

A URL padrão do manifesto está em `config/tv-addon-mappings.json`. O Worker deriva dela a Base URL quando `FENIXTV_BASE_URL` não estiver definida. Em produção, prefira cadastrar a variável como secret no Cloudflare.

O catálogo Fenix é armazenado em memória por cinco minutos por instância do Worker. Após o TTL, o catálogo é atualizado. A paginação percorre páginas de 100 itens até a última página ou até o limite defensivo de 50.000 itens.

## Desenvolvimento

Requer Node.js 20 ou superior.

```bash
npm ci
npm test
npm run collect:events
npm run build:addon-catalogs
```

Os scripts de coleta atualizam os eventos e os arquivos de catálogo/metadados. A resolução de reprodução não acontece no build: ocorre no Worker a cada solicitação do Nuvio, com cache do catálogo Fenix TV.

## Limites

- A reprodução depende da disponibilidade do Fenix TV e dos links que ele retornar.
- O Worker precisa ser implantado em uma plataforma que execute JavaScript server-side; o repositório sozinho no GitHub Pages não é suficiente.
- O nome/logo do grupo de streams exibido pelo Nuvio será o do Nuvio Guide, pois o Guide é o addon que responde ao recurso `stream`. Os títulos individuais preservam o nome do canal.
