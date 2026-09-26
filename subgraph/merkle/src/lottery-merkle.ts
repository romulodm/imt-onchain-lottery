import {
  TicketsPurchased as TicketsPurchasedEvent,
  MerkleRootCommitted as MerkleRootCommittedEvent,
  RandomFulfilled as RandomFulfilledEvent,
  WinnerClaimed as WinnerClaimedEvent,
  LotteryClosed as LotteryClosedEvent
} from "../generated/templates/LotteryMerkle/LotteryMerkle"

import {
  TicketsPurchased,
  MerkleRootCommitted,
  RandomFulfilled,
  WinnerClaimed,
  OwnershipTransferred,
  LotteryClosed
} from "../generated/schema"

// Handler de Tickets Purchased
export function handleTicketsPurchased(event: TicketsPurchasedEvent): void {
  let entity = new TicketsPurchased(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )

  // Atribuindo os parâmetros do evento à entidade
  entity.buyer = event.params.buyer
  entity.startIndex = event.params.startIndex
  entity.ticketCount = event.params.ticketCount
  entity.totalTicketsAfter = event.params.totalTicketsAfter

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash
  entity.contractAddress = event.address

  // Salvando a entidade
  entity.save()
}

// Handler de Merkle Root Committed
export function handleMerkleRootCommitted(
  event: MerkleRootCommittedEvent
): void {
  let entity = new MerkleRootCommitted(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )
  entity.merkleRoot = event.params.merkleRoot

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash
  entity.contractAddress = event.address

  // Salvando a entidade
  entity.save()
}

// Handler de Random Fulfilled
export function handleRandomFulfilled(event: RandomFulfilledEvent): void {
  let entity = new RandomFulfilled(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )
  entity.randomWord = event.params.randomWord
  entity.winnerIndex = event.params.winnerIndex

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash
  entity.contractAddress = event.address

  // Salvando a entidade
  entity.save()
}

// Handler de Winner Claimed
export function handleWinnerClaimed(event: WinnerClaimedEvent): void {
  let entity = new WinnerClaimed(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )
  entity.winner = event.params.winner
  entity.amount = event.params.amount

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash
  entity.contractAddress = event.address

  // Salvando a entidade
  entity.save()
}

// Handler de LotteryClosed
export function handleLotteryClosed(event: LotteryClosedEvent): void {
  let entity = new LotteryClosed(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  )

  // Dados de transação e bloco
  entity.blockNumber = event.block.number
  entity.blockTimestamp = event.block.timestamp
  entity.transactionHash = event.transaction.hash
  entity.contractAddress = event.address

  // Salvando a entidade
  entity.save()
}
