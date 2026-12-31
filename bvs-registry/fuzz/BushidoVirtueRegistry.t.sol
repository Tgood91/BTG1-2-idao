// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC5805} from "@openzeppelin/contracts/interfaces/IERC5805.sol";
import {BushidoVirtueRegistryMultisig as Registry} from "../contracts/base/BushidoVirtueRegistryMultisig.sol";

/// @dev Every account holds a fixed vote count, so the fuzzer exercises the registry and not the token.
contract FixedVotes {
    uint256 public votes;

    function set(uint256 v) external {
        votes = v;
    }

    function CLOCK_MODE() external pure returns (string memory) {
        return "mode=timestamp";
    }

    function getVotes(address) external view returns (uint256) {
        return votes;
    }

    function getPastVotes(address, uint256) external view returns (uint256) {
        return votes;
    }
}

contract BushidoVirtueRegistryFuzz is Test {
    uint256 constant KEY = 0xB0B;
    uint256 constant START = 1_750_000_000;
    address constant TRADER = address(0x7EAD);
    address recorder;
    FixedVotes token;
    Registry reg;

    function setUp() public {
        vm.chainId(8453);
        vm.warp(START);
        recorder = vm.addr(KEY);
        token = new FixedVotes();
        address[] memory recorders = new address[](1);
        recorders[0] = recorder;
        reg = new Registry(address(0x5AFE), recorders, IERC5805(address(token)));
    }

    function _virtues(uint256 seed) internal pure returns (Registry.Virtues memory) {
        return Registry.Virtues(
            uint8(seed % 11),
            uint8((seed >> 32) % 11),
            uint8((seed >> 64) % 11),
            uint8((seed >> 96) % 11),
            uint8((seed >> 128) % 11)
        );
    }

    function _honor(Registry.Virtues memory v) internal pure returns (uint256) {
        return (uint256(v.gi) + v.yu + v.jin + v.rei + v.makoto) * 200;
    }

    function _trade(uint256 seed, bytes32 txHash) internal view returns (Registry.Trade memory) {
        return Registry.Trade(
            TRADER, address(1), address(2), 3, 4, _virtues(seed), txHash, reg.nonces(TRADER), block.timestamp
        );
    }

    function _sign(uint256 key, Registry.Trade memory t) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, reg.hashTrade(t));
        return abi.encodePacked(r, s, v);
    }

    function _record(uint256 seed, bytes32 txHash) internal returns (uint256 honor) {
        Registry.Trade memory t = _trade(seed, txHash);
        reg.recordTrade(t, recorder, _sign(KEY, t));
        return _honor(t.virtues);
    }

    function _decay(uint256 honor, uint256 elapsed) internal pure returns (uint256) {
        uint256 loss = (elapsed / 1 weeks) * 100;
        return honor > loss ? honor - loss : 0;
    }

    function testFuzz_honorIsAverageScaledTo100(uint256 seed) public view {
        Registry.Virtues memory v = _virtues(seed);
        assertEq(reg.tradeHonorBps(v), _honor(v));
        assertLe(reg.tradeHonorBps(v), 10_000);
    }

    function testFuzz_rejectsVirtueAbove10(uint8 bad, uint256 seed, uint8 which) public {
        bad = uint8(bound(bad, 11, 255));
        Registry.Virtues memory v = _virtues(seed);
        which %= 5;
        if (which == 0) v.gi = bad;
        else if (which == 1) v.yu = bad;
        else if (which == 2) v.jin = bad;
        else if (which == 3) v.rei = bad;
        else v.makoto = bad;
        vm.expectRevert(Registry.VirtueOutOfRange.selector);
        reg.tradeHonorBps(v);
    }

    function testFuzz_weightFormulaAndCap(uint208 tokens, uint256 honor) public view {
        uint256 w = reg.weigh(tokens, honor);
        assertGe(w, tokens);
        assertLe(w, uint256(tokens) * 2);
        uint256 capped = honor > 10_000 ? 10_000 : honor;
        assertEq(w, uint256(tokens) + uint256(tokens) * capped / 10_000);
        assertEq(reg.weigh(0, honor), 0);
    }

    function testFuzz_votesAfterTradeAndDecay(uint256 seed, uint32 elapsed, uint208 tokens) public {
        token.set(tokens);
        uint256 honor = _record(seed, "a");
        vm.warp(START + elapsed);
        assertEq(reg.honorBps(TRADER), _decay(honor, elapsed));
        assertEq(reg.getVotes(TRADER), uint256(tokens) + uint256(tokens) * _decay(honor, elapsed) / 10_000);
    }

    function testFuzz_threeTradesMatchModel(uint256[3] memory seeds, uint24[3] memory gaps) public {
        uint256 average; // decay is only the time since the last trade: it never enters the average
        uint256 time = START;
        for (uint256 i; i < 3; ++i) {
            time += gaps[i];
            vm.warp(time);
            if (i > 0) assertEq(reg.honorBps(TRADER), _decay(average, gaps[i]));
            average = (average * i + _record(seeds[i], bytes32(i))) / (i + 1);
            assertEq(reg.honorBps(TRADER), average);
        }
    }

    function testFuzz_snapshotNeverChanges(uint256 a, uint256 b, uint24 gap, uint24 at, uint24 later) public {
        token.set(1000 ether);
        _record(a, "a");
        uint256 end = START + uint256(gap) + 1;
        uint256 snapshot = bound(at, START, end - 1);
        vm.warp(end);
        uint256 beforeTrade = reg.getPastVotes(TRADER, snapshot);
        _record(b, "b");
        vm.warp(end + later);
        assertEq(reg.getPastVotes(TRADER, snapshot), beforeTrade);
    }

    function testFuzz_onlyTheRecorderKeyWorks(uint256 key, uint256 seed) public {
        key = bound(key, 1, 2 ** 255);
        vm.assume(key != KEY);
        Registry.Trade memory t = _trade(seed, "a");
        bytes memory sig = _sign(key, t);
        vm.expectRevert(Registry.InvalidSignature.selector);
        reg.recordTrade(t, recorder, sig);
        vm.expectRevert(abi.encodeWithSelector(Registry.SignerNotRecorder.selector, vm.addr(key)));
        reg.recordTrade(t, vm.addr(key), sig);
    }

    function testFuzz_tamperingBreaksSignature(uint256 seed, uint256 other, uint256 amount, address trader) public {
        Registry.Trade memory t = _trade(seed, "a");
        bytes memory sig = _sign(KEY, t);
        bytes32 signedHash = reg.hashTrade(t);
        t.virtues = _virtues(other);
        t.outputAmount = amount;
        if (trader != address(0)) t.trader = trader;
        vm.assume(reg.hashTrade(t) != signedHash);
        vm.expectRevert(Registry.InvalidSignature.selector);
        reg.recordTrade(t, recorder, sig);
    }

    function testFuzz_noReplay(uint256 seed, uint256 wrongNonce) public {
        Registry.Trade memory t = _trade(seed, "a");
        bytes memory sig = _sign(KEY, t);
        reg.recordTrade(t, recorder, sig);
        vm.expectRevert(abi.encodeWithSelector(Registry.TradeAlreadyRecorded.selector, TRADER, bytes32("a")));
        reg.recordTrade(t, recorder, sig);
        vm.assume(wrongNonce != 1);
        t.txHash = "b";
        t.nonce = wrongNonce;
        sig = _sign(KEY, t);
        vm.expectRevert(abi.encodeWithSignature("InvalidAccountNonce(address,uint256)", TRADER, 1));
        reg.recordTrade(t, recorder, sig);
    }
}
