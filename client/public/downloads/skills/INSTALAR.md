# Como instalar as skills

## Regra geral

1. Baixe o ZIP da skill.
2. Extraia o ZIP.
3. Copie a **pasta** da skill (a que contém `SKILL.md`) para o diretório de skills do agente.
4. Reinicie/recarregue o agente.
5. Teste com um pedido pequeno.

Não instale o ZIP como se fosse a skill. Não renomeie a pasta sem atualizar o `name` do `SKILL.md`.

## AionUi

No AionUi, copiar a pasta para o disco não basta: é preciso importar/registrar.

1. Localize o `aioncore.exe` da instalação em uso.
2. Copie a pasta para `<data-dir>/config/skills/<slug>` (ou para o caminho que `config skills paths` indicar).
3. Importe a pasta seguindo o procedimento oficial de importação.
4. Confirme com `config skills list`. Se a skill aparecer no disco e não no app, o problema é registro/importação.

## Hermes

Copie a pasta para a pasta de skills do Hermes (referência: `C:\Users\<user>\AppData\Local\hermes\skills\<slug>`) e reinicie. Confira se aparece na lista.

## Outros agentes

Use o instalador oficial do agente ou copie a pasta para o diretório de skills, mantendo `SKILL.md` e subpastas. Se o agente exigir nome de pasta igual ao `name`, use o `slug`.

## Teste de fumaça

Peça um caso pequeno e real. Confira se a skill aciona, se o formato de saída é o esperado e se os dados foram os fornecidos. Se não acionar, reinicie, confira pasta/registro e teste um gatilho mais direto.

## Licença

O pacote está liberado para uso, com crédito aos autores e fontes. Se uma skill declarar MIT, mantenha o aviso de licença; para as demais, o uso é livre com créditos. Este material não substitui uma licença legal.
