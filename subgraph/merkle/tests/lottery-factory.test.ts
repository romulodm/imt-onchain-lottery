import {
  assert,
  describe,
  test,
  clearStore,
  beforeAll,
  afterAll
} from "matchstick-as/assembly/index"
import { Address, BigInt } from "@graphprotocol/graph-ts"
import { LotteryCreated } from "../generated/schema"
import { LotteryCreated as LotteryCreatedEvent } from "../generated/LotteryFactory/LotteryFactory"
import { handleLotteryCreated } from "../src/lottery-factory"
import { createLotteryCreatedEvent } from "./lottery-factory-utils"

// Tests structure (matchstick-as >=0.5.0)
// https://thegraph.com/docs/en/subgraphs/developing/creating/unit-testing-framework/#tests-structure

describe("Describe entity assertions", () => {
  beforeAll(() => {
    let lottery = Address.fromString(
      "0x0000000000000000000000000000000000000001"
    )
    let index = BigInt.fromI32(234)
    let newLotteryCreatedEvent = createLotteryCreatedEvent(lottery, index)
    handleLotteryCreated(newLotteryCreatedEvent)
  })

  afterAll(() => {
    clearStore()
  })

  // For more test scenarios, see:
  // https://thegraph.com/docs/en/subgraphs/developing/creating/unit-testing-framework/#write-a-unit-test

  test("LotteryCreated created and stored", () => {
    assert.entityCount("LotteryCreated", 1)

    // 0xa16081f360e3847006db660bae1c6d1b2e17ec2a is the default address used in newMockEvent() function
    assert.fieldEquals(
      "LotteryCreated",
      "0xa16081f360e3847006db660bae1c6d1b2e17ec2a-1",
      "lottery",
      "0x0000000000000000000000000000000000000001"
    )
    assert.fieldEquals(
      "LotteryCreated",
      "0xa16081f360e3847006db660bae1c6d1b2e17ec2a-1",
      "index",
      "234"
    )

    // More assert options:
    // https://thegraph.com/docs/en/subgraphs/developing/creating/unit-testing-framework/#asserts
  })
})
