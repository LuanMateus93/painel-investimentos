# Painel de investimentos para Obsidian

Um painel que acompanha a carteira dentro do [Obsidian](https://obsidian.md): ações, FIIs, ETFs, BDRs, cripto e renda fixa. Cada ativo é uma nota com uma tabela de compras e vendas, e o painel calcula o resto.

![Resumo da carteira](prints/carteira.png)

*Todos os prints usam uma carteira fictícia, que vem junto no repositório.*

## O que ele faz

- **Renda variável:** preço médio, resultado, variação do dia e lucro das vendas. Cripto é convertida de dólar para reais.
- **Renda fixa:** valor de CDB, LCI, LCA e Tesouro pela taxa contratada, com CDI, Selic e IPCA reais.
- **Tesouro Prefixado e IPCA+:** também mostra quanto você receberia vendendo hoje.
- **Imposto:** estima o IR de cada ativo, com a isenção mensal de ações e cripto, a tabela regressiva e o IOF da renda fixa.
- **Proventos:** dividendos, JCP e rendimentos recebidos e a receber.
- **Destaques e mercado:** o que mais mexeu na carteira, notícias, juros, moedas, índices e commodities.

Para lançar uma compra ou venda, basta clicar no ativo. O painel grava a operação na nota dele.

| | |
|---|---|
| ![Janela de um ativo](prints/ativo.png) | ![Evolução da carteira e resultado por ativo](prints/evolucao.png) |

<details>
<summary><b>Ver mais prints</b></summary>

**Tabela de ativos**

![Tabela de ativos](prints/ativos.png)

**Proventos**

![Proventos por mês](prints/proventos.png)

**Distribuição**

![Distribuição da carteira](prints/distribuicao.png)

**Mercado**

![Juros, moedas e índices](prints/mercado.png)

</details>

## Como instalar

1. No Obsidian, instale os plugins da comunidade **Dataview** e **Stonks**.
2. Nas opções do Dataview, ative **Enable JavaScript queries**.
3. Copie a pasta [`Investimentos`](Investimentos) para a raiz do seu vault.
4. Abra a nota `Investimentos`. O painel aparece com a carteira de exemplo.
5. Clique em **Apagar exemplos** e cadastre os seus ativos em **+ Novo ativo**.

Se colocar a pasta em outro lugar, ajuste o caminho no começo da nota:

```js
await dv.view("Investimentos/investimentos")
```

## Como funciona

```
Investimentos/
  Investimentos.md   nota do painel, com as regras de IR
  investimentos.js   o código do painel
  Ativos/            uma nota por ativo, com as operações
```

O painel lê as notas da pasta `Ativos`, busca os dados de mercado e monta tudo na hora. Suas operações ficam só no seu vault.

| Dado | Fonte |
|---|---|
| Cotações e histórico | Yahoo Finance, pelo plugin Stonks |
| CDI, Selic e IPCA | Banco Central |
| Taxas do Tesouro Direto | Tesouro Transparente |
| Proventos | B3 e Yahoo Finance |
| Notícias | Google Notícias |

O código é JavaScript puro, sem bibliotecas: os gráficos são SVG montados pelo próprio script. Ele fica num arquivo só para a instalação ser copiar uma pasta.

## Limitações

- No celular, o Obsidian bloqueia parte das buscas. Proventos, taxas do Tesouro e notícias podem não carregar, e a renda fixa pode usar as taxas de referência da nota.
- O IR é uma estimativa e não desconta prejuízos anteriores.
- O painel serve para acompanhamento e não é recomendação de investimento.
