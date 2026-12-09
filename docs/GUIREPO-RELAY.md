# GuiRepo TV relay opcional

1. Crie um Cloudflare Worker e cole o conteúdo de `deploy/guirepo-relay-worker.js`.
2. Publique o Worker. A rota deve aceitar os caminhos Stremio `/manifest.json`, `/catalog/...` e `/stream/...`.
3. No repositório GitHub, abra **Settings → Secrets and variables → Actions → New repository secret**.
4. Crie `GUIREPO_RELAY_URL` com a URL HTTPS pública do Worker, por exemplo `https://meu-guirepo-relay.workers.dev` (sem caminho adicional).
5. Execute o workflow **Update sports events**. Sem esse secret, o coletor acessa o addon diretamente.

O Worker é restrito a GET e aos três prefixos de rota do addon; ele não aceita um hostname de destino arbitrário. Ele encaminha a resposta upstream sem modificar o JSON. O relay não garante bypass de bloqueio por IP: se o próprio Cloudflare/Worker upstream limitar a origem do relay, será necessário usar uma origem autorizada pelo mantenedor do GuiRepo TV.
