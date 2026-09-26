import { LotteryCreated as LotteryCreatedEvent } from "../generated/LotteryFactory/LotteryFactory"
import { LotteryCreated } from "../generated/schema"
import { LotteryMerkle } from "../generated/templates"

export function handleLotteryCreated(event: LotteryCreatedEvent): void {
  // Criando a entidade para registrar a loteria criada
  let entity = new LotteryCreated(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )

  // Atribuindo os parâmetros do evento à entidade
  entity.lottery = event.params.lottery // Endereço da nova loteria
  entity.index = event.params.index     // Índice da loteria

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash

  // Salvando a entidade
  entity.save()

  // Registrando o contrato LotteryMerkle usando o template
  LotteryMerkle.create(event.params.lottery)
}
