// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20, ERC20Votes} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Votes.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

contract MockVotes is ERC20Votes {
    bool private immutable _timestamps;

    constructor(bool timestamps) ERC20("Mock", "MOCK") EIP712("Mock", "1") {
        _timestamps = timestamps;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function clock() public view override returns (uint48) {
        return _timestamps ? uint48(block.timestamp) : uint48(block.number);
    }

    function CLOCK_MODE() public view override returns (string memory) {
        return _timestamps ? "mode=timestamp" : "mode=blocknumber&from=default";
    }
}
