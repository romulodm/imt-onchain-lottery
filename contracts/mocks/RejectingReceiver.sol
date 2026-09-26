// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

interface ILotteryBuy {
    function buyTickets(uint256 count) external payable;
    function withdraw() external;
}

/// @notice Test helper: a participant that refuses ETH until told otherwise.
/// @dev    Used to check that a hostile payee is credited instead of making
///         claimPrize/refund revert (ADR-0002).
contract RejectingReceiver {
    bool public accept;

    function setAccept(bool a) external {
        accept = a;
    }

    function buy(address lottery, uint256 count) external payable {
        ILotteryBuy(lottery).buyTickets{value: msg.value}(count);
    }

    function withdrawFrom(address lottery) external {
        ILotteryBuy(lottery).withdraw();
    }

    receive() external payable {
        require(accept, "RejectingReceiver: refused");
    }
}
