// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {
    AccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";

/// @title BushidoVirtueAccessControl
/// @notice Who may administer the registry, and whose signature makes a trade valid.
/// @dev The admin should be the Safe. Handing admin over takes two steps and a delay, so a typo cannot lose it.
/// The admin is NOT made a recorder automatically: include the Safe in `recorders` if it should sign trades.
/// Any ONE recorder's signature is enough. After deployment the admin adds or removes recorders with
/// grantRole / revokeRole.
abstract contract BushidoVirtueAccessControl is AccessControlDefaultAdminRules {
    /// @notice Holders may sign trades: the Safe (ERC-1271) or a backend key (ECDSA). Never a trader.
    bytes32 public constant RECORDER_ROLE = keccak256("RECORDER_ROLE");

    uint48 public constant ADMIN_TRANSFER_DELAY = 2 days;

    error InvalidRecorder(address recorder);

    constructor(address admin, address[] memory recorders) AccessControlDefaultAdminRules(ADMIN_TRANSFER_DELAY, admin) {
        if (recorders.length == 0) revert InvalidRecorder(address(0));
        for (uint256 i; i < recorders.length; ++i) {
            if (recorders[i] == address(0)) revert InvalidRecorder(address(0));
            _grantRole(RECORDER_ROLE, recorders[i]);
        }
    }
}
