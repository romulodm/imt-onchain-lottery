# Verificação determinística com IMT *on-chain* em loterias descentralizadas

Artefato de pesquisa que acompanha o artigo **"Verificação determinística com
*Incremental Merkle Tree* on-chain em loterias descentralizadas"**
(CBlockchain 2026) e sua versão estendida submetida à **iSys — Journal of
Information Systems**.

O repositório contém os contratos inteligentes das quatro implementações
comparadas, os *benchmarks* que produzem cada número do artigo, os
indexadores de eventos usados na reconstrução *off-chain* e os *scripts* que
geram as figuras.

---

## O problema, em cinco linhas

Registrar cada participação individualmente na EVM é economicamente inviável em
larga escala. A alternativa usual é comprimir o conjunto de participantes em uma
árvore de Merkle *off-chain* e guardar apenas a raiz *on-chain* — o que devolve
ao operador a liberdade de submeter **qualquer** raiz, reintroduzindo o ponto
único de confiança que a descentralização pretendia dispensar.

O contrato mantém uma *Incremental Merkle Tree* (IMT) *on-chain* que
registra um compromisso criptográfico a cada compra e deriva a raiz `r_IMT`
dessas inserções. O resgate do prêmio e a devolução verificam a prova de
inclusão diretamente contra `r_IMT`: nenhuma raiz é submetida por ninguém.
Omissão, substituição de endereço, fabricação e reordenação de compras deixam de
ser *detectáveis a posteriori* e passam a ser **inexprimíveis**, sem janela de
disputa, monitoramento externo ou depósito de garantia. `commitMerkleRoot`
continua disponível como publicação opcional: aceita apenas `r_IMT` e nenhuma
função depende dela.

> **Nota de nomenclatura.** O contrato de referência se chamava `LotteryFraudProof`
> no artigo do evento; foi renomeado para `LotteryIMT`, porque não há prova de
> fraude no mecanismo.

---

## As quatro implementações comparadas

| Contrato | Estratégia | Estado *on-chain* | Confiança exigida no *commit* |
|---|---|---|---|
| `core/LotteryIMT.sol` | IMT *on-chain* (**este trabalho**) | fronteira de `D` nós; nós nulos no *bytecode* | nenhuma: a raiz é derivada pelo contrato |
| `baselines/Lottery.sol` | Merkle *off-chain* (arquitetura base) | apenas a raiz, `O(1)` | operador pode submeter raiz inválida |
| `baselines/LotteryArray.sol` | `array` explícito | endereço por bilhete, `O(T)` | nenhuma: estado explícito |
| `baselines/LotteryIndexed.sol` | `mapping` explícito | endereço por bilhete, `O(T)` | nenhuma: estado explícito |

`baselines/LotteryMerkle.sol` é uma variante Merkle com uma folha por bilhete,
mantida pelos testes de fábrica e fora das comparações do artigo.
`core/IncrementalMerkleTree.sol` é o núcleo reutilizável; `experiments/` traz o
*harness* do núcleo (E3, E5, E6), o acumulador por cadeia de *hash* (E8) e a
instanciação em *airdrop* (E10). `mocks/` traz o coordenador VRF simulado e um
destinatário que recusa ETH, usado nos testes.

---

## Estrutura

```
contracts/
  core/         núcleo da IMT on-chain e a loteria que o usa (D = 32)
  baselines/    as três implementações de comparação
  factories/    fábricas usadas nos testes de integração
  mocks/        coordenador VRF simulado
test/
  unit/         testes funcionais e de segurança
  benchmarks/   experimentos que produzem os dados do artigo
experiments/    um diretório por experimento, com objetivo, comando e saída
data/raw/       CSVs brutos versionados
figures/        figuras do artigo + scripts que as geram
subgraph/       indexadores de eventos (base da reconstrução off-chain)
docs/           reprodutibilidade e registros de decisão de projeto (ADR)
```

---

## Como reproduzir

```bash
npm ci
npm run compile
npm test              # testes funcionais (inclui a loteria com IMT on-chain e o airdrop)
npm run bench:all     # os dois estudos de caso de camada 1
npm run exp:optimizer # E2: reexecuta o estudo 2 com runs 200, 1000, 10000 e 0
npm run exp:all       # E3 a E10
npm run figures       # regenera as figuras (FIG_LANG=en gera em inglês)
```

Nenhuma chave, conta ou acesso a rede pública é necessário para reproduzir os
resultados: tudo roda na rede local `hardhat`. O arquivo `.env` só é necessário
para implantar em redes públicas e verificar o código-fonte em explorador de
blocos. O experimento em redes de camada 2 (E1) não foi executado.

`@chainlink/contracts` está fixado em 1.4.0: a 1.5.0 importa
`@openzeppelin/contracts@4.9.6` com a versão no caminho, o que o Hardhat 2 não
resolve (erro HH411).

O mapa completo **seção do artigo → comando → arquivo de saída** está em
[`docs/reproducibility.md`](docs/reproducibility.md).

### Otimizador do compilador

Os resultados principais usam o otimizador **desativado**, de modo a isolar o
comportamento estrutural de cada implementação. A variável `OPTIMIZER_RUNS`
controla esse regime em qualquer comando; `npm run exp:optimizer` percorre as
quatro configurações, grava `data/raw/optimizer.csv` e termina em `runs = 0`,
deixando `gas_buyers.csv` e os artefatos no estado de referência.

---

## Ambiente de referência

| Item | Versão |
|---|---|
| Hardhat | 2.29.1 |
| Solidity | 0.8.28 |
| Node.js | ≥ 20 (medições com 22) |
| Hardware | AMD Ryzen 5 5500, 16 GB RAM |
| SO | Ubuntu 22.04 |

Custos em *gas* são determinísticos na EVM e não dependem do hardware; o
hardware afeta apenas os tempos de execução e de reconstrução *off-chain*.

---

## Segurança

- **Nunca** versione o `.env`. Ele está no `.gitignore`; use `.env.example` como
  modelo.
- Use apenas chaves privadas descartáveis, de contas sem fundos reais, e
  exclusivamente em redes de teste.
- Os contratos deste repositório são **artefatos de pesquisa**. Não passaram por
  auditoria de segurança e não devem ser implantados em rede principal.

---

## Licença e citação

Código sob [MIT](LICENSE). Dados e figuras sob CC BY 4.0.
Para citar, veja [`CITATION.cff`](CITATION.cff).
