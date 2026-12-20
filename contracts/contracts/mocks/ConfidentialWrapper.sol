// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ERC7984ObserverAccess} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ObserverAccess.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

/// @notice ERC-7984 confidential wrapper (shield / unshield) around an ERC-20, the same design as
///         Zama's production confidential wrappers such as cUSDT.
///         With observer access, a holder can name one auditor who can read their balance and every
///         transfer in or out, without making anything public.
contract ConfidentialWrapper is ZamaMultiChainConfig, ERC7984ERC20Wrapper, ERC7984ObserverAccess {
    constructor(
        IERC20 underlying_,
        string memory name_,
        string memory symbol_
    ) ERC7984(name_, symbol_, "") ERC7984ERC20Wrapper(underlying_) {}

    function _update(
        address from,
        address to,
        euint64 amount
    ) internal virtual override(ERC7984ERC20Wrapper, ERC7984ObserverAccess) returns (euint64) {
        return super._update(from, to, amount);
    }

    function decimals() public view virtual override(ERC7984, ERC7984ERC20Wrapper) returns (uint8) {
        return super.decimals();
    }

    function supportsInterface(
        bytes4 interfaceId
    ) public view virtual override(ERC7984, ERC7984ERC20Wrapper) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
