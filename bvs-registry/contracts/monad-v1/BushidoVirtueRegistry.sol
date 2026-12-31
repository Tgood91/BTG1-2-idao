// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Counters.sol";

/**
 * @title BushidoVirtueRegistry
 * @notice Immutable audit trail for virtue-aligned trades on Base
 * @dev Records virtue scores, honor progression, and mints honor badges
 */
contract BushidoVirtueRegistry is ERC721Enumerable, Ownable {
    using Counters for Counters.Counter;

    // ─────────────────────────────────────────────────────────────
    // TYPES & STORAGE
    // ─────────────────────────────────────────────────────────────

    /**
     * @dev Virtue scores: 0-10 per virtue
     */
    struct VirtueScores {
        uint8 gi;       // Righteousness (execution fidelity)
        uint8 yu;       // Courage (position conviction)
        uint8 jin;      // Benevolence (liquidity depth)
        uint8 rei;      // Respect (slippage control)
        uint8 makoto;   // Sincerity (chain clarity)
    }

    /**
     * @dev Immutable trade record with virtue alignment
     */
    struct Trade {
        bytes32 tradeHash;      // keccak256(abi.encode(...)) for verification
        address trader;         // Executor of trade
        address fromToken;      // Input token
        address toToken;        // Output token
        uint256 inputAmount;    // Input amount (wei)
        uint256 outputAmount;   // Output amount (wei)
        VirtueScores virtues;   // Virtue alignment scores
        uint256 timestamp;      // Block timestamp
        bytes32 txHash;         // Transaction hash
        string chainName;       // Chain executed on (e.g., "base", "arbitrum")
    }

    /**
     * @dev Honor tier definition
     */
    enum HonorTier {
        TSURANO,           // Tier 0: Honor 0-59
        SAMURAI,           // Tier 1: Honor 60-74
        BUSHIDO_MASTER,    // Tier 2: Honor 75-89
        SHOGUN             // Tier 3: Honor 90-100
    }

    /**
     * @dev NFT metadata for honor badges
     */
    struct HonorBadge {
        HonorTier tier;
        uint256 awardedAt;
        string sealUri;  // SVG URI for Zen circle seal
        uint256 honorScore;
    }

    // ─────────────────────────────────────────────────────────────
    // STATE VARIABLES
    // ─────────────────────────────────────────────────────────────

    Counters.Counter private _tokenIdCounter;
    
    // Trader address → honor score (0-100)
    mapping(address => uint256) public honorScores;
    
    // Trader address → virtue scores (cumulative average)
    mapping(address => VirtueScores) public traderVirtues;
    
    // Trader address → trade count
    mapping(address => uint256) public tradeCount;
    
    // Trader address → trade history (index → Trade)
    mapping(address => mapping(uint256 => Trade)) public trades;
    
    // Trader address → honor tier
    mapping(address => HonorTier) public honorTiers;
    
    // Trader address → honor badge tokenIds (for NFT minting)
    mapping(address => uint256[]) public honorBadges;
    
    // Token ID → HonorBadge metadata
    mapping(uint256 => HonorBadge) public badgeMetadata;

    // Configuration
    address public virtueController;  // Can submit trades (dashboard backend)
    uint256 public virtueDecayPerDay;  // Reduce scores over time (future)
    
    // Leaderboard
    address[] public topTraders;
    mapping(address => uint256) public leaderboardIndex;

    // ─────────────────────────────────────────────────────────────
    // EVENTS
    // ─────────────────────────────────────────────────────────────

    event TradeRecorded(
        address indexed trader,
        bytes32 indexed tradeHash,
        address fromToken,
        address toToken,
        uint256 inputAmount,
        uint256 outputAmount,
        uint8 dominantVirtue,
        uint256 timestamp
    );

    event VirtueScoreUpdated(
        address indexed trader,
        uint8 gi,
        uint8 yu,
        uint8 jin,
        uint8 rei,
        uint8 makoto,
        uint256 newHonorScore
    );

    event HonorTierAchieved(
        address indexed trader,
        HonorTier tier,
        uint256 tokenId,
        uint256 timestamp
    );

    event VirtueControllerSet(address indexed controller);

    // ─────────────────────────────────────────────────────────────
    // INITIALIZATION
    // ─────────────────────────────────────────────────────────────

    constructor() ERC721("Bushido Honor", "HONOR") {
        virtueController = msg.sender;
        virtueDecayPerDay = 1; // 1 point per day decay (configurable)
    }

    /**
     * @dev Set address authorized to submit trades
     */
    function setVirtueController(address _controller) external onlyOwner {
        require(_controller != address(0), "Invalid controller");
        virtueController = _controller;
        emit VirtueControllerSet(_controller);
    }

    // ─────────────────────────────────────────────────────────────
    // RECORD TRADE
    // ─────────────────────────────────────────────────────────────

    /**
     * @notice Record a virtue-aligned trade on-chain
     * @param trader Address executing the trade
     * @param fromToken Input token address
     * @param toToken Output token address
     * @param inputAmount Input amount (wei)
     * @param outputAmount Output amount (wei)
     * @param virtues Virtue scores for this trade
     * @param txHash Hash of the source transaction
     * @param chainName Name of the chain ("base", "arbitrum", etc)
     */
    function recordTrade(
        address trader,
        address fromToken,
        address toToken,
        uint256 inputAmount,
        uint256 outputAmount,
        VirtueScores calldata virtues,
        bytes32 txHash,
        string calldata chainName
    ) external {
        require(msg.sender == virtueController, "Only controller can record trades");
        require(trader != address(0), "Invalid trader");
        require(_isValidVirtueScore(virtues), "Invalid virtue scores (must be 0-10)");

        // Create immutable trade record
        bytes32 tradeHash = keccak256(abi.encode(
            trader,
            fromToken,
            toToken,
            inputAmount,
            outputAmount,
            virtues.gi,
            virtues.yu,
            virtues.jin,
            virtues.rei,
            virtues.makoto,
            block.timestamp,
            txHash
        ));

        Trade memory trade = Trade({
            tradeHash: tradeHash,
            trader: trader,
            fromToken: fromToken,
            toToken: toToken,
            inputAmount: inputAmount,
            outputAmount: outputAmount,
            virtues: virtues,
            timestamp: block.timestamp,
            txHash: txHash,
            chainName: chainName
        });

        // Store trade
        uint256 tradeIdx = tradeCount[trader];
        trades[trader][tradeIdx] = trade;
        tradeCount[trader]++;

        // Update trader virtue averages
        _updateVirtueAverages(trader, virtues);

        // Determine dominant virtue
        uint8 dominant = _getDominantVirtue(virtues);

        emit TradeRecorded(
            trader,
            tradeHash,
            fromToken,
            toToken,
            inputAmount,
            outputAmount,
            dominant,
            block.timestamp
        );

        // Check for honor tier achievement
        _checkTierAchievement(trader);
    }

    // ─────────────────────────────────────────────────────────────
    // VIRTUE CALCULATIONS
    // ─────────────────────────────────────────────────────────────

    /**
     * @notice Update cumulative virtue averages for a trader
     */
    function _updateVirtueAverages(address trader, VirtueScores memory virtues) internal {
        VirtueScores storage current = traderVirtues[trader];
        uint256 count = tradeCount[trader]; // Before increment

        // Running average: new_avg = (old_avg * count + new_value) / (count + 1)
        current.gi = uint8(((uint256(current.gi) * count) + virtues.gi) / (count + 1));
        current.yu = uint8(((uint256(current.yu) * count) + virtues.yu) / (count + 1));
        current.jin = uint8(((uint256(current.jin) * count) + virtues.jin) / (count + 1));
        current.rei = uint8(((uint256(current.rei) * count) + virtues.rei) / (count + 1));
        current.makoto = uint8(((uint256(current.makoto) * count) + virtues.makoto) / (count + 1));

        // Calculate honor score (average of all 5 virtues)
        uint256 newHonor = (
            uint256(current.gi) +
            uint256(current.yu) +
            uint256(current.jin) +
            uint256(current.rei) +
            uint256(current.makoto)
        ) / 5;

        // Cap at 100
        honorScores[trader] = newHonor > 100 ? 100 : newHonor;

        emit VirtueScoreUpdated(
            trader,
            current.gi,
            current.yu,
            current.jin,
            current.rei,
            current.makoto,
            honorScores[trader]
        );
    }

    /**
     * @notice Determine which virtue is dominant (highest score)
     */
    function _getDominantVirtue(VirtueScores memory virtues) internal pure returns (uint8) {
        uint8 max = virtues.gi;
        if (virtues.yu > max) max = virtues.yu;
        if (virtues.jin > max) max = virtues.jin;
        if (virtues.rei > max) max = virtues.rei;
        if (virtues.makoto > max) max = virtues.makoto;
        return max;
    }

    /**
     * @notice Validate virtue scores (0-10 range)
     */
    function _isValidVirtueScore(VirtueScores calldata virtues) internal pure returns (bool) {
        return virtues.gi <= 10 && virtues.yu <= 10 && virtues.jin <= 10 && 
               virtues.rei <= 10 && virtues.makoto <= 10;
    }

    // ─────────────────────────────────────────────────────────────
    // HONOR TIER PROGRESSION
    // ─────────────────────────────────────────────────────────────

    /**
     * @notice Check if trader achieved new honor tier and mint badge
     */
    function _checkTierAchievement(address trader) internal {
        uint256 honor = honorScores[trader];
        HonorTier currentTier = honorTiers[trader];

        HonorTier newTier;
        bool tierUp = false;

        if (honor >= 90 && currentTier != HonorTier.SHOGUN) {
            newTier = HonorTier.SHOGUN;
            tierUp = true;
        } else if (honor >= 75 && currentTier != HonorTier.BUSHIDO_MASTER && currentTier != HonorTier.SHOGUN) {
            newTier = HonorTier.BUSHIDO_MASTER;
            tierUp = true;
        } else if (honor >= 60 && currentTier == HonorTier.TSURANO) {
            newTier = HonorTier.SAMURAI;
            tierUp = true;
        }

        if (tierUp) {
            honorTiers[trader] = newTier;
            _mintHonorBadge(trader, newTier, honor);
        }
    }

    /**
     * @notice Mint NFT badge for honor tier achievement
     */
    function _mintHonorBadge(address trader, HonorTier tier, uint256 honor) internal {
        uint256 tokenId = _tokenIdCounter.current();
        _tokenIdCounter.increment();

        // Generate seal URI based on tier
        string memory sealUri = _generateSealUri(tier);

        HonorBadge memory badge = HonorBadge({
            tier: tier,
            awardedAt: block.timestamp,
            sealUri: sealUri,
            honorScore: honor
        });

        badgeMetadata[tokenId] = badge;
        honorBadges[trader].push(tokenId);

        _safeMint(trader, tokenId);

        emit HonorTierAchieved(trader, tier, tokenId, block.timestamp);
    }

    /**
     * @notice Generate SVG seal URI for honor tier
     */
    function _generateSealUri(HonorTier tier) internal pure returns (string memory) {
        // Tier icons: Tsurano (📍), Samurai (🏯), Bushido Master (⛩), Shogun (🗡)
        // In production, store SVGs on IPFS and return URIs
        if (tier == HonorTier.TSURANO) {
            return "ipfs://QmTsuranoSeal";
        } else if (tier == HonorTier.SAMURAI) {
            return "ipfs://QmSamuraiSeal";
        } else if (tier == HonorTier.BUSHIDO_MASTER) {
            return "ipfs://QmBushidoMasterSeal";
        } else {
            return "ipfs://QmShogunSeal";
        }
    }

    // ─────────────────────────────────────────────────────────────
    // VIEW FUNCTIONS (QUERIES)
    // ─────────────────────────────────────────────────────────────

    /**
     * @notice Get trader's current honor tier
     */
    function getHonorTier(address trader) external view returns (HonorTier) {
        return honorTiers[trader];
    }

    /**
     * @notice Get trader's virtue scores
     */
    function getVirtueScores(address trader) 
        external 
        view 
        returns (VirtueScores memory) 
    {
        return traderVirtues[trader];
    }

    /**
     * @notice Get specific trade record
     */
    function getTrade(address trader, uint256 index) 
        external 
        view 
        returns (Trade memory) 
    {
        require(index < tradeCount[trader], "Trade index out of bounds");
        return trades[trader][index];
    }

    /**
     * @notice Get all trades for a trader (paginated)
     */
    function getTradeHistory(address trader, uint256 offset, uint256 limit) 
        external 
        view 
        returns (Trade[] memory) 
    {
        uint256 total = tradeCount[trader];
        require(offset < total, "Offset out of bounds");

        uint256 count = limit > total - offset ? total - offset : limit;
        Trade[] memory result = new Trade[](count);

        for (uint256 i = 0; i < count; i++) {
            result[i] = trades[trader][offset + i];
        }

        return result;
    }

    /**
     * @notice Get honor badges for trader
     */
    function getHonorBadges(address trader) 
        external 
        view 
        returns (uint256[] memory) 
    {
        return honorBadges[trader];
    }

    /**
     * @notice Get badge metadata
     */
    function getBadgeMetadata(uint256 tokenId) 
        external 
        view 
        returns (HonorBadge memory) 
    {
        return badgeMetadata[tokenId];
    }

    /**
     * @notice Check if address has achieved a tier
     */
    function hasTier(address trader, HonorTier tier) 
        external 
        view 
        returns (bool) 
    {
        return uint8(honorTiers[trader]) >= uint8(tier);
    }

    /**
     * @notice Verify trade authenticity (immutable)
     */
    function verifyTrade(address trader, uint256 index) 
        external 
        view 
        returns (bytes32 expectedHash, bytes32 actualHash, bool isValid) 
    {
        require(index < tradeCount[trader], "Trade not found");
        Trade storage trade = trades[trader][index];

        expectedHash = keccak256(abi.encode(
            trade.trader,
            trade.fromToken,
            trade.toToken,
            trade.inputAmount,
            trade.outputAmount,
            trade.virtues.gi,
            trade.virtues.yu,
            trade.virtues.jin,
            trade.virtues.rei,
            trade.virtues.makoto,
            trade.timestamp,
            trade.txHash
        ));

        actualHash = trade.tradeHash;
        isValid = expectedHash == actualHash;
    }

    // ─────────────────────────────────────────────────────────────
    // ERC721 OVERRIDES
    // ─────────────────────────────────────────────────────────────

    /**
     * @notice Generate tokenURI for honor badge NFT
     */
    function tokenURI(uint256 tokenId) 
        public 
        view 
        override 
        returns (string memory) 
    {
        require(ownerOf(tokenId) != address(0), "Token does not exist");

        HonorBadge memory badge = badgeMetadata[tokenId];
        
        // Return JSON metadata pointing to seal URI
        // In production: construct full metadata JSON
        return badge.sealUri;
    }

    /**
     * @notice Support interface check
     */
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721Enumerable)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
