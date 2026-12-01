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
