import { newMockEvent } from "matchstick-as"
import { ethereum, Address, BigInt } from "@graphprotocol/graph-ts"
import { LotteryCreated } from "../generated/LotteryFactory/LotteryFactory"

export function createLotteryCreatedEvent(
  lottery: Address,
  index: BigInt
): LotteryCreated {
  let lotteryCreatedEvent = changetype<LotteryCreated>(newMockEvent())

  lotteryCreatedEvent.parameters = new Array()

  lotteryCreatedEvent.parameters.push(
    new ethereum.EventParam("lottery", ethereum.Value.fromAddress(lottery))
  )
  lotteryCreatedEvent.parameters.push(
    new ethereum.EventParam("index", ethereum.Value.fromUnsignedBigInt(index))
  )

  return lotteryCreatedEvent
}
