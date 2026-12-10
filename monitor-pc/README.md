# PEPPACORP Monitor PC

Sistema **à parte** que roda o **ciclo de monitoramento** no PC, sem parar, com uma **tela de acompanhamento em PHP**.

Nenhuma página do PEPPACORP precisa ficar aberta no Chrome. O ciclo (qual compra atualizar, quando, em que ordem) roda aqui. O **Chrome só abre as páginas do Comprasnet** que este programa manda abrir, e a **extensão PEPPACORP Monitor** captura o chat delas e grava no banco, como sempre. Nada é controlado por automação (sem Playwright/CDP), então o Comprasnet enxerga o mesmo navegador de sempre.

```
 Monitor PC (Node)  ── fila, vagas, tempos (o ciclo) ──► ponte local ws://127.0.0.1:8787
        │                                                      │
        │                                                      ▼
        │                                      extensão PEPPACORP Monitor (no seu Chrome)
        │                                        abre/fecha as páginas do Comprasnet
        │                                        captura o chat ──► /api/monitoramento/ingest ──► Supabase
        ├── liga o Chrome (minimizado, em branco) se estiver fechado
        ├── impede o Windows de suspender
        └── lê o Supabase a cada 20 s ──► estado/estado.json ──► painel (PHP)
```

## Instalar (uma vez)

1. **Requisitos:** Windows, Google Chrome com a extensão **PEPPACORP Monitor v1.3.0 ou mais nova** (pasta `extension` do projeto; veja "Atualizar a extensão") e [Node.js](https://nodejs.org) 22+. O PHP o `iniciar.cmd` baixa sozinho (cópia portátil, na pasta `php`) se não houver.
2. Entre no Comprasnet (gov.br) nesse Chrome, uma vez, para a sessão ficar guardada.
3. Rode **`iniciar.cmd`**. Na primeira vez ele cria o `config.json` e abre o bloco de notas: confira o `perfil` do Chrome (veja abaixo). Rode o `iniciar.cmd` de novo.
4. Ele abre a tela em `http://127.0.0.1:8080` e liga o ciclo. Se o Chrome estiver fechado, liga um Chrome minimizado e em branco só para a extensão ter onde rodar.
5. Para abrir tudo ao ligar o PC: **`registrar-inicializacao.cmd`**.

### Atualizar a extensão

A extensão da pasta `extension` (v1.3.0+) é a que se conecta ao Monitor PC. Depois de copiar os arquivos para a pasta onde ela está instalada, abra `chrome://extensions` e clique em **recarregar** na extensão. A tela do Monitor PC mostra "Extensão conectada" assim que ela se conecta (em até 30 s).

### Qual `perfil` do Chrome?

É o perfil onde a extensão está instalada. O padrão é `Default`. Para conferir, abra `chrome://version` no Chrome certo e veja "Caminho do perfil": o último nome da pasta (`Default`, `Profile 1`…) é o valor. Para usar o Edge, ponha `"navegador": "edge"`. Se a extensão estiver nos dois (Chrome e Edge), o Monitor PC obedece só o navegador configurado.

## Como usa

- A tela mostra: se o ciclo está rodando, a extensão conectada, o Chrome, a volta do ciclo, quantas compras já foram feitas e quantas estão abertas agora, compras monitoradas, capturadas na última hora, mensagens gravadas na última hora, uma tabela com **o que o ciclo está fazendo com cada compra** (abrindo, capturando, captcha, recusada pelo portal…) e a data da última captura, mais o registro do Monitor PC.
- **Parar ciclo / Iniciar ciclo:** para o ciclo e fecha no Chrome as páginas do Comprasnet que ele abriu; a escolha fica lembrada mesmo se o PC reiniciar.
- **Captcha e login do gov.br** continuam sendo feitos por você, no Chrome. Quando o portal pede verificação, a extensão mostra a janela e avisa; a tela mostra "Resolva o captcha no Chrome" na compra. Se o Comprasnet recusar o acesso em duas das últimas compras (sessão expirada), o ciclo avisa e espera 2 min antes de tentar de novo.
- O alarme sonoro e o pop-up continuam vindo da extensão.

### O ciclo (mesmos tempos do antigo ciclo da página)

- 6 vagas: 2 janelas minimizadas × 3 abas, uma abertura a cada 4 s. Quando uma compra termina (ou é pulada), a vaga dela já abre a próxima: uma compra lenta não segura as outras.
- Cada compra tem 1 min para o portal responder e 5 min para importar o chat; depois a página é fechada.
- **Prioridades.** O ciclo escolhe sempre a compra mais atrasada *para a sua prioridade*:
  - **Alta:** favoritas e compras em que o nome da empresa foi citado (alerta de "Menção" nos últimos 7 dias). Revistas a cada ~5 min.
  - **Chat ativo:** com mensagem nova nas últimas 6 h. Revistas a cada ~8 min.
  - **As demais:** a cada ~60 min.
  - Compras nunca capturadas vão primeiro; compras cadastradas agora passam na frente.
  - Esses tempos são o *alvo*. A capacidade é de ~3 a 4 compras por minuto (6 vagas); se houver mais prioritárias que isso, o ciclo divide o tempo entre os grupos na mesma proporção, sem deixar nenhum parado. Dá para ajustar no `config.json`: `revisita_alta_min`, `revisita_ativa_min`, `revisita_demais_min`, `mencao_dias`.
- Uma mesma compra nunca é aberta de novo antes de 1 min.

## Rodar em outro computador (servidor / VPN)

O Monitor PC não depende do computador de origem: dá para deixá-lo num servidor Windows ligado direto. O jeito mais fácil é o **instalador**, que leva tudo junto (Node, PHP com o runtime do Visual C++, a extensão do Chrome e as chaves do banco).

### Gerar o instalador (no computador de origem)

```
cd monitor-pc
node instalador\montar.mjs
```

Cria, em `C:\PEPPACORP-Instalador` (fora do projeto de propósito):

- `PEPPACORP-MonitorPC-Setup.exe`: aplicativo único (auto-extraível), é só copiar para o servidor e abrir;
- `PEPPACORP-MonitorPC-Instalador.zip`: o mesmo conteúdo em ZIP (extraia e rode `INSTALAR.cmd`), caso o antivírus barre o .exe.

> **O pacote contém a chave de serviço do Supabase.** Não coloque no git, no Drive, em e-mail nem em link público; apague depois de instalar.

### Instalar (no servidor)

1. Abra o `.exe` (ou o `INSTALAR.cmd` do ZIP). Não precisa ser administrador. Ele instala em `C:\PEPPACORP\MonitorPC`, confere o Windows (10 ou Server 2016+), instala o Chrome se faltar e roda uma **verificação** item por item.
2. Siga a tela da extensão: o Chrome abre em `chrome://extensions`; ligue o *Modo do desenvolvedor*, clique em *Carregar sem compactação* e cole o caminho (já copiado). Depois, na página do PEPPACORP, clique em **Conectar extensão**. A extensão do outro PC não vale: ela fica guardada no Chrome de cada computador.
3. Entre no Comprasnet (gov.br) nesse Chrome, uma vez.
4. Abra o atalho **PEPPACORP Monitor PC** da Área de Trabalho. Para subir sozinho ao ligar o servidor, responda *S* na pergunta do instalador e configure o login automático do usuário. Acesse por Área de Trabalho Remota e **desconecte** (não faça "Sair"): o Chrome precisa da sessão aberta.
5. **Desligue o Monitor PC do computador antigo** (botão "Parar ciclo" e feche o `iniciar.cmd`): dois ciclos ao mesmo tempo abrem as mesmas compras em dobro e o Comprasnet recusa acessos em excesso.

Se algo não funcionar, abra **Verificar Monitor PC** (ou `diagnostico.cmd`): ele mostra o que está OK e o que falhou (Windows, Node, chaves, Supabase, Chrome, extensão, PHP, painel, portas), com a dica de como resolver. Instalar de novo por cima atualiza os arquivos e mantém o `config.json`, as chaves e o histórico; `desinstalar.cmd` remove tudo.

O painel só responde dentro do próprio servidor (`127.0.0.1`, sem senha, por segurança): abrir `http://127.0.0.1:8080` no *seu* computador não funciona; use a Área de Trabalho Remota. Se a porta 8080 estiver ocupada, troque `painel_porta`. Em servidor sem tela, ponha `"abrir_painel": false` no `config.json`.

### Instalar à mão (sem o instalador)

Copie a pasta `monitor-pc` (pode apagar `perfil`), instale [Node.js](https://nodejs.org) 22+, Google Chrome e o *Visual C++ Redistributable 2015-2022 x64* (<https://aka.ms/vs/17/release/vc_redist.x64.exe>; sem ele o PHP do painel não abre). Crie `monitor-pc\.env.local` com duas linhas (as mesmas do `.env.local` do projeto):

```
NEXT_PUBLIC_SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

Depois siga os passos 2 a 5 acima, trocando o atalho por `iniciar.cmd` (e `registrar-inicializacao.cmd` para abrir ao entrar no Windows). Se o painel não abrir, o `iniciar.cmd` explica o motivo e o monitoramento segue sem ele (log em `estado\painel.log`).

## Ficar ininterrupto

- O Monitor PC religa o Chrome se ele for fechado, e o `iniciar.cmd` reabre o Monitor PC se o processo cair.
- Se o Monitor PC reiniciar, a extensão reconecta sozinha (tenta a cada 30 s).
- Enquanto ele roda, o Windows **não suspende** (a tela pode apagar).
- Deixe a sessão do Windows aberta (sem logoff): o Chrome precisa de uma sessão de usuário.

## Cuidados

- **Um ciclo só.** Não deixe o ciclo ligado em outro lugar ao mesmo tempo (o botão "Iniciar ciclo" da página do PEPPACORP, ou outro PC): as mesmas compras abririam em dobro e o Comprasnet recusa acessos em excesso. Com o Monitor PC conectado, a extensão recusa o ciclo da página e mostra um aviso.
- A ponte só aceita conexão deste PC (127.0.0.1) e só da extensão do navegador, nunca de uma página da web. Se a porta 8787 estiver ocupada, troque `porta_extensao` no `config.json` e, na extensão, grave a mesma porta (`chrome.storage.local.set({peppa_pc_porta: NNNN})` no console do service worker).
- O `config.json` não guarda senhas nem chaves. A leitura do Supabase usa o `.env.local` do projeto (`supabase_env`) ou, se ele não existir, o `.env.local` dentro da pasta do Monitor PC.

## Teste

`npm run teste` testa tudo com uma extensão, um navegador e um Supabase **de mentira** (a ponte WebSocket é de verdade): conexão e recusa de páginas da web, ordem da fila e vagas, captcha, portal que não responde, recusas, extensão desconectada, parar e ligar, a tela. Ele **não** abre o seu Chrome de verdade nem toca no Comprasnet.

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `vigia/vigia.mjs` | Programa principal: liga o ciclo, vigia o Chrome e a extensão, alimenta a tela |
| `vigia/ciclo.mjs` | O ciclo: fila, vagas, tempos, recusas (porte do antigo `cicloAdmin.ts`) |
| `vigia/ponte.mjs` | Servidor local (WebSocket) onde a extensão se conecta; comandos abrir/fechar e andamento da captura |
| `vigia/navegador.mjs` | Acha o Chrome/Edge, confere se está aberto e o liga minimizado |
| `vigia/banco.mjs` | Lê as compras e a contagem de mensagens no Supabase |
| `vigia/estado.mjs`, `vigia/acordado.ps1` | Arquivos de estado e comandos da tela; manter o Windows acordado |
| `vigia/verificar.mjs`, `diagnostico.cmd` | Verificação item por item deste computador (Windows, chaves, Supabase, Chrome, PHP, painel, portas) |
| `instalador/` | Gera o instalador (`montar.mjs`) e o que vai dentro dele (`instalar.ps1`, `INSTALAR.cmd`, `LEIA-ME.txt`) |
| `desinstalar.cmd` | Remove o Monitor PC deste computador |
| `painel/index.php`, `painel/api.php` | Tela de acompanhamento |
| `estado/` | Gerada em execução: `estado.json`, `log.txt`, comandos |
