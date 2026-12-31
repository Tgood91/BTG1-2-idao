// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC5805} from "@openzeppelin/contracts/interfaces/IERC5805.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {Checkpoints} from "@openzeppelin/contracts/utils/structs/Checkpoints.sol";
import {BushidoVirtueAccessControl} from "./BushidoVirtueAccessControl.sol";

/// @title BushidoVirtueRegistryMultisig (BVS)
/// @notice Records recorder-signed trades, turns them into an honor score, and weights votes by honor.
///
/// - Honor: average of five 0-10 virtues, scaled to 0-100. Across trades it is a running mean.
/// - Decay: 1 honor point (out of 100) per full week since the trader's last recorded trade, floor 0. It is a penalty
///   for being idle: the next recorded trade ends it, so trading rarely but well does not wear honor down.
/// - Votes: tokens x (1 + honor / 100), so at most 2.0x. No tokens, no votes.
///
/// @dev Honor is stored in basis points (88 honor = 8800) so that averages do not lose whole points to rounding.
contract BushidoVirtueRegistryMultisig is BushidoVirtueAccessControl, EIP712, Nonces {
    using Checkpoints for Checkpoints.Trace208;

    struct Virtues {
        uint8 gi; // Righteousness
        uint8 yu; // Courage
        uint8 jin; // Benevolence
        uint8 rei; // Respect
        uint8 makoto; // Honesty
    }

    struct Trade {
        address trader;
        address fromToken;
        address toToken;
        uint256 inputAmount;
        uint256 outputAmount;
        Virtues virtues;
        bytes32 txHash;
        uint256 nonce; // must equal nonces(trader)
        uint256 deadline; // last timestamp at which the signature may be used
    }

    uint8 public constant MAX_VIRTUE = 10;
    uint256 public constant BPS = 10_000;
    /// @notice Honor points (0-100 scale) lost per full 7 days without a recorded trade.
    uint256 public constant VIRTUE_DECAY_PER_WEEK = 1;
    uint256 private constant BPS_PER_HONOR_POINT = 100;

    bytes32 public constant VIRTUES_TYPEHASH =
        keccak256("Virtues(uint8 gi,uint8 yu,uint8 jin,uint8 rei,uint8 makoto)");
    bytes32 public constant TRADE_TYPEHASH = keccak256(
        "Trade(address trader,address fromToken,address toToken,uint256 inputAmount,uint256 outputAmount,Virtues virtues,bytes32 txHash,uint256 nonce,uint256 deadline)Virtues(uint8 gi,uint8 yu,uint8 jin,uint8 rei,uint8 makoto)"
    );

    /// @notice Governance token whose vote history is weighted by honor.
    IERC5805 public immutable votingToken;

    mapping(address trader => uint256) public tradeCount;
    /// @notice A source transaction can be scored only once per trader, even if it is signed again.
    mapping(address trader => mapping(bytes32 txHash => bool)) public isRecorded;
    /// @dev Key: time of the trade. Value: honor in bps in the low 16 bits, the same time above them.
    mapping(address trader => Checkpoints.Trace208) private _honorHistory;

    event TradeRecorded(
        address indexed trader,
        bytes32 indexed txHash,
        address indexed signer,
        address fromToken,
        address toToken,
        uint256 inputAmount,
        uint256 outputAmount,
        Virtues virtues,
        uint256 nonce,
        uint256 newHonorBps
    );

    error VirtueOutOfRange();
    error InvalidTrader();
    error TradeAlreadyRecorded(address trader, bytes32 txHash);
    error SignatureExpired(uint256 deadline);
    error SignerNotRecorder(address signer);
    error InvalidSignature();
    error TokenClockNotTimestamp();
    error TimepointNotInPast(uint256 timepoint);

    /// @param admin The Safe that administers roles.
    /// @param recorders The Safe and/or wallet keys that sign trades. Any one of them is enough.
    /// @param token An ERC20Votes token on the timestamp clock, e.g. WrappedRunesVotes.
    constructor(address admin, address[] memory recorders, IERC5805 token)
        BushidoVirtueAccessControl(admin, recorders)
        EIP712("BushidoVirtueRegistry", "1")
    {
        // Honor history is keyed by timestamp. A block-number token would silently read the wrong snapshot.
        if (keccak256(bytes(token.CLOCK_MODE())) != keccak256("mode=timestamp")) revert TokenClockNotTimestamp();
        votingToken = token;
    }

    // --------------------------------------------------------------------- trades

    /// @notice Records a trade signed by a recorder. Anyone may submit it; the signature is what counts.
    function recordTrade(Trade calldata t, address signer, bytes calldata signature) external {
        if (t.trader == address(0)) revert InvalidTrader();
        if (block.timestamp > t.deadline) revert SignatureExpired(t.deadline);
        if (!hasRole(RECORDER_ROLE, signer)) revert SignerNotRecorder(signer);
        uint256 honorOfTrade = tradeHonorBps(t.virtues);
        if (isRecorded[t.trader][t.txHash]) revert TradeAlreadyRecorded(t.trader, t.txHash);
        _useCheckedNonce(t.trader, t.nonce);
        if (!_isValidRecorderSignature(signer, hashTrade(t), signature)) revert InvalidSignature();

        isRecorded[t.trader][t.txHash] = true;
        uint256 newHonor = _addToAverage(t.trader, honorOfTrade);

        emit TradeRecorded(
            t.trader,
            t.txHash,
            signer,
            t.fromToken,
            t.toToken,
            t.inputAmount,
            t.outputAmount,
            t.virtues,
            t.nonce,
            newHonor
        );
    }

    /// @dev Averages the stored score, not the decayed one. Otherwise every gap between trades would be lost for good,
    /// and a patient trader with many good trades would still sink towards 0.
    function _addToAverage(address trader, uint256 honorOfTrade) private returns (uint256 newHonor) {
        uint256 count = tradeCount[trader]++;
        uint256 average = uint16(_honorHistory[trader].latest());
        newHonor = (average * count + honorOfTrade) / (count + 1);
        _honorHistory[trader].push(uint48(block.timestamp), uint208((block.timestamp << 16) | newHonor));
    }

    /// @dev True if `signature` is from `signer`: either its own key (ECDSA) or its code (ERC-1271, e.g. a Safe).
    /// ECDSA is tried first on purpose. An EIP-7702 wallet has delegate code, so checking code first would send its
    /// key's ordinary signature to a delegate that may not implement ERC-1271, and reject a signature the owner of
    /// the address really made. ERC-1271 is a staticcall, so it cannot re-enter to change state.
    function _isValidRecorderSignature(address signer, bytes32 digest, bytes calldata signature)
        private
        view
        returns (bool)
    {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err == ECDSA.RecoverError.NoError && recovered == signer) return true;
        return signer.code.length > 0 && SignatureChecker.isValidERC1271SignatureNow(signer, digest, signature);
    }

    /// @notice The EIP-712 digest a recorder signs. It is bound to this contract and this chain.
    function hashTrade(Trade calldata t) public view returns (bytes32) {
        bytes32 virtuesHash = keccak256(
            abi.encode(
                VIRTUES_TYPEHASH, t.virtues.gi, t.virtues.yu, t.virtues.jin, t.virtues.rei, t.virtues.makoto
            )
        );
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    TRADE_TYPEHASH,
                    t.trader,
                    t.fromToken,
                    t.toToken,
                    t.inputAmount,
                    t.outputAmount,
                    virtuesHash,
                    t.txHash,
                    t.nonce,
                    t.deadline
                )
            )
        );
    }

    // --------------------------------------------------------------------- honor

    /// @notice Honor of one trade in bps: 9,8,8,9,10 -> 8800 (honor 88).
    function tradeHonorBps(Virtues calldata v) public pure returns (uint256) {
        if (
            v.gi > MAX_VIRTUE || v.yu > MAX_VIRTUE || v.jin > MAX_VIRTUE || v.rei > MAX_VIRTUE
                || v.makoto > MAX_VIRTUE
        ) revert VirtueOutOfRange();
        uint256 sum = uint256(v.gi) + v.yu + v.jin + v.rei + v.makoto; // 0-50
        return (sum * BPS) / 50;
    }

    /// @notice Current honor in bps (0-10000), decay included.
    function honorBps(address trader) public view returns (uint256) {
        return _decayed(_honorHistory[trader].latest(), block.timestamp);
    }

    /// @notice Current honor on the 0-100 scale, rounded down.
    function honorOf(address trader) external view returns (uint256) {
        return honorBps(trader) / BPS_PER_HONOR_POINT;
    }

    /// @notice Honor in bps as it stood at a past timestamp.
    function pastHonorBps(address trader, uint256 timepoint) public view returns (uint256) {
        if (timepoint >= block.timestamp) revert TimepointNotInPast(timepoint);
        return _decayed(_honorHistory[trader].upperLookupRecent(uint48(timepoint)), timepoint);
    }

    function _decayed(uint208 packed, uint256 timepoint) private pure returns (uint256) {
        if (packed == 0) return 0; // no trade yet
        uint256 honor = uint16(packed);
        uint256 lastTradeAt = packed >> 16;
        uint256 loss = ((timepoint - lastTradeAt) / 1 weeks) * VIRTUE_DECAY_PER_WEEK * BPS_PER_HONOR_POINT;
        return honor > loss ? honor - loss : 0;
    }

    // --------------------------------------------------------------------- votes

    /// @notice tokens x (1 + honor / 100), rounded down.
    function weigh(uint256 tokens, uint256 honorInBps) public pure returns (uint256) {
        return tokens + Math.mulDiv(tokens, Math.min(honorInBps, BPS), BPS);
    }

    /// @notice Current voting weight. For display: a governor must use getPastVotes.
    function getVotes(address account) external view returns (uint256) {
        return weigh(votingToken.getVotes(account), honorBps(account));
    }

    /// @notice Voting weight at a proposal's snapshot. Both tokens and honor are read at `timepoint`.
    function getPastVotes(address account, uint256 timepoint) external view returns (uint256) {
        return weigh(votingToken.getPastVotes(account, timepoint), pastHonorBps(account, timepoint));
    }
}
