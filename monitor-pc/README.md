# PEPPACORP Monitor PC

Mantém o **ciclo de monitoramento** rodando no PC, sem parar, e mostra uma **tela de acompanhamento em PHP**.

A captura do chat é a do sistema de sempre: o **seu Chrome, com a extensão PEPPACORP Monitor**, rodando o ciclo da página do PEPPACORP (o mesmo formato de busca, as mesmas janelas minimizadas). Nada é controlado por automação, então o Comprasnet enxerga o mesmo navegador de sempre. Este app só cuida de manter isso de pé:

```
 vigia (Node)  ── abre o seu Chrome na página do ciclo e reabre se fechar
               ── impede o Windows de suspender
               ── lê o Supabase a cada 20 s ──► estado/estado.json ──► painel (PHP)
 Chrome + extensão ── ciclo da página ──► Comprasnet ──► /api/monitoramento/ingest ──► Supabase
```

## Instalar (uma vez)

1. **Requisitos:** Windows, Google Chrome com a extensão PEPPACORP Monitor instalada e o PEPPACORP logado como **administrador** nele, e [Node.js](https://nodejs.org) 20+. O PHP o `iniciar.cmd` baixa sozinho (cópia portátil, na pasta `php`) se não houver.
2. Rode **`iniciar.cmd`**. Na primeira vez ele cria o `config.json` e abre o bloco de notas: confira o `servidor` (o endereço real do PEPPACORP) e o `perfil` do Chrome (veja abaixo). Rode o `iniciar.cmd` de novo.
3. Ele abre a tela em `http://127.0.0.1:8080` e o Chrome na página do ciclo. **Na primeira vez**, clique em **Iniciar ciclo** nessa página. Depois disso o ciclo volta sozinho sempre que a página abrir.
4. Para abrir tudo ao ligar o PC: **`registrar-inicializacao.cmd`**.

### Qual `perfil` do Chrome?

É o perfil onde a extensão está instalada. O padrão é `Default`. Para conferir, abra `chrome://version` no Chrome certo e veja "Caminho do perfil": o último nome da pasta (`Default`, `Profile 1`…) é o valor. Para usar o Edge, ponha `"navegador": "edge"`.

## Como usa

- A tela mostra: Chrome aberto ou não, compras monitoradas, capturadas na última hora, mensagens gravadas na última hora, nunca capturadas, a última captura e uma tabela com cada compra (situação, mensagens e data da última captura), mais o registro do vigia.
- **Pausar / Retomar:** o vigia deixa de reabrir o Chrome. **Não para o ciclo que já está rodando na página:** para isso use o botão Parar na própria página do ciclo.
- **Abrir página do ciclo:** abre a página no seu Chrome (o ciclo retoma sozinho se estava ligado).
- **Sem capturas há 45 min** com o Chrome aberto: a tela avisa (a aba do ciclo pode ter fechado). Com `"reabrir_se_inativo": true` o vigia abre a página sozinho; só ligue depois de publicar a versão nova do servidor (ela impede dois ciclos ao mesmo tempo).
- O alarme sonoro e o pop-up continuam vindo da extensão.

## Ficar ininterrupto

- O vigia reabre o Chrome se ele for fechado, e o `iniciar.cmd` reabre o vigia se o processo cair.
- Enquanto o vigia roda, o Windows **não suspende** (a tela pode apagar).
- Deixe a sessão do Windows aberta (sem logoff): o Chrome precisa de uma sessão de usuário.

## Cuidados

- **Um ciclo só.** Não deixe o ciclo ligado em outro navegador ou computador ao mesmo tempo: as mesmas compras abririam em dobro e o Comprasnet recusa acessos em excesso. (Na mesma máquina, a versão nova do servidor já trava para um ciclo por navegador.)
- Captcha e login do gov.br continuam sendo feitos por você, no Chrome, como sempre.
- O `config.json` não guarda senhas nem chaves. A leitura do Supabase usa o `.env.local` do projeto (`supabase_env`).

## Teste

`npm run teste` testa o vigia com um navegador e um Supabase **de mentira** (abre o ciclo quando o Chrome fecha, respeita Pausar e Retomar, calcula o resumo da tela, avisa a falta de capturas). Ele **não** abre o seu Chrome de verdade nem toca no Comprasnet.

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `vigia/vigia.mjs` | Programa principal: vigia o Chrome e alimenta a tela |
| `vigia/navegador.mjs` | Acha o Chrome/Edge, confere se está aberto e abre a página do ciclo |
| `vigia/banco.mjs` | Lê as compras e a contagem de mensagens no Supabase |
| `vigia/estado.mjs`, `vigia/acordado.ps1` | Arquivos de estado e comandos da tela; manter o Windows acordado |
| `painel/index.php`, `painel/api.php` | Tela de acompanhamento |
| `estado/` | Gerada em execução: `estado.json`, `log.txt`, comandos |
