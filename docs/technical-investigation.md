# Investigação técnica

## Objetivo desta etapa

Antes de implementar a integração, confirmar como o Nuvio expõe suas APIs para addons e como a fonte de programação entrega os dados. Não presumir endpoints nem formatos.

## Nuvio

Investigar no código-fonte e na documentação:

- Manifesto e estrutura exigidos para um addon.
- APIs disponíveis para enumerar addons instalados e obter a ordem configurada.
- APIs para consultar catálogos/fontes de addons.
- Forma oficial de iniciar a reprodução usando o player nativo.
- Compatibilidade com TVs e limitações de runtime.

**Critério:** só implementar a descoberta de fontes depois de comprovar as APIs e os contratos reais.

## Futebol na TV

Fonte inicial escolhida: https://www.futebolnatv.com.br/

Verificar:

- HTML inicial e conteúdo renderizado.
- Requisições de rede necessárias para carregar a programação.
- Campos reais disponíveis: equipes, competição, horário, canais e status.
- Como a página representa eventos ao vivo, encerrados, adiados e cancelados.
- Fuso horário e consistência dos horários.

Não assumir que existe API pública. Registrar exemplos reais anonimizados e testes de parsing.

## Regras de produto

- Fuso de classificação: `America/Sao_Paulo`.
- Home: `AO VIVO`, `PARTIDAS DE HOJE`, `AMANHÃ`.
- Não declarar um evento ao vivo apenas porque o horário previsto chegou.
- Não exibir um canal como fonte disponível sem localizar uma transmissão correspondente em addon instalado.
- Preservar a ordem dos addons configurada no Nuvio.
- Usar o player nativo; o Guide não hospeda streams.


## Resultado: integração com Nuvio (01/12/2026)

### Fontes oficiais consultadas

- Documentação oficial do protocolo: https://nuvio.tv/docs/addon-protocol
- Código oficial: https://github.com/NuvioMedia/NuvioMobile
- Branch inspecionada: `cmp-rewrite`

### O que foi confirmado no código

1. Addons instalados são mantidos no estado local do aplicativo por `AddonRepository`. O repositório mantém a lista ordenada e permite mover addons.
2. `StreamsRepository` lê a lista de addons habilitados, filtra os que declaram suporte ao recurso `stream` e solicita as fontes aos addons compatíveis.
3. Os grupos de fontes são organizados levando em conta a ordem dos addons instalados. A documentação oficial também declara que as fontes são agrupadas por addon e seguem a ordem do usuário.
4. Plugins são uma integração separada dos addons. O runtime de plugin recebe funções de host específicas; no código inspecionado, `HostFunctions` expõe ID do scraper, configurações, chave TMDB e argumentos da chamada. Não foi encontrada nessa interface uma função pública para listar addons instalados, consultar os streams já retornados por eles ou acionar o player.
5. O protocolo de addon comum é HTTP: o Nuvio solicita recursos declarados no manifesto. O contrato não oferece ao addon remoto uma API para inspecionar o estado local do aplicativo ou chamar diretamente o player.

### Conclusão técnica atual

Um addon remoto padrão, sozinho, não consegue cumprir a exigência central de descobrir automaticamente todos os addons instalados e seus streams. O protocolo não entrega essa visibilidade ao serviço remoto.

Um plugin local também não está comprovado como solução: o runtime observado não expõe a lista de addons nem os resultados de reprodução. Não devemos implementar essa suposição.

### Caminhos a investigar

- Verificar se há uma API/bridge interna adicional para plugins nas plataformas de TV, incluindo WebOS e Tizen.
- Verificar se o Nuvio possui deep link ou ação documentada para abrir um item de stream no player nativo.
- Se não houver API pública, considerar uma integração oficial/feature request ao Nuvio para expor, de forma controlada, os grupos de streams encontrados para um evento e uma ação nativa de reprodução.
- Manter o projeto modular: coleta e apresentação dos eventos podem avançar independentemente; o módulo de descoberta/reprodução de fontes fica bloqueado até existir contrato comprovado.

**Não implementar scraping dos addons, leitura de armazenamento privado, chamadas internas não documentadas ou URLs inventadas.**
