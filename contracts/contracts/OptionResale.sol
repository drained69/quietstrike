// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ConfidentialOptions} from "./ConfidentialOptions.sol";

/// @title  OptionResale
/// @notice Sell an option you hold before it expires, at an encrypted price. An add-on to ConfidentialOptions: it uses
///         only that contract's public functions and has no owner, no fee and no admin function.
///
///         1. The holder calls `list` with an encrypted asking price, then `ConfidentialOptions.transferPosition` to
///            this contract, which holds the option while it is for sale.
///         2. The seller calls `invite`. Invited wallets can read the price, the contract terms and whether the option
///            was already exercised. They cannot read what the seller paid for it.
///         3. A buyer sends the price with `confidentialTransferAndCall` on QUOTE, `data = abi.encode(id)`.
///         4. Anyone relays the KMS-signed result to `settleSale`: the option goes to the buyer and the money to the
///            seller, or the sale reopens. Neither side can end up with both, or with neither.
///
///         An option that was already exercised is worthless, and whether it was is encrypted. So the payment is only
///         accepted if the option is still unexercised, checked on the ciphertext.
///
///         Public: who sells, who is invited, who buys, when, and one bit per payment (accepted or not). The new holder
///         can read everything a holder can, including the original premium.
///
/// @dev    ALWAYS `list` before transferring the option here. ConfidentialOptions has no transfer callback, so this
///         contract cannot tell who sent an option that was never listed, and could not give it back.
contract OptionResale is ZamaMultiChainConfig, ReentrancyGuard, IERC7984Receiver {
    enum Status {
        None, //    never listed, or withdrawn
        Listed, //  has a seller and a price; for sale once this contract holds the option
        Pending, // a buyer paid, waiting for the payment's public decryption
        Sold
    }

    struct Listing {
        address seller;
        address buyer; //     pending buyer, then the final one
        Status status;
        uint64 round; //      grows with every listing, so invitations never carry over to a later one
        euint64 price; //     QUOTE units
        euint64 escrow; //    accepted payment while Pending (an encrypted zero if it was refused)
        ebool purchaseOk; //  paid in full AND not exercised; publicly decryptable
    }

    ConfidentialOptions public immutable OPTIONS;
    IERC7984 public immutable QUOTE;

    mapping(uint256 id => Listing) private _listings;
    mapping(uint256 id => mapping(uint64 round => mapping(address buyer => bool))) private _invited;

    event Listed(uint256 indexed id, address indexed seller);
    event Invited(uint256 indexed id, address indexed buyer);
    event SaleRequested(uint256 indexed id, address indexed buyer, bytes32 purchaseOkHandle);
    event Sold(uint256 indexed id, address indexed seller, address indexed buyer);
    event SaleFailed(uint256 indexed id, address indexed buyer);
    event Withdrawn(uint256 indexed id, address indexed seller);

    error InvalidStatus(Status expected, Status actual);
    error NotHolder();
    error NotSeller();
    error NotInvited();
    error NotDeposited();
    error NotActive();
    error Expired();
    error NotExpired();
    error InvalidAddress();
    error UnsupportedToken();

    constructor(ConfidentialOptions options) {
        OPTIONS = options;
        QUOTE = options.QUOTE();
    }

    // ------------------------------------------------------------------ seller

    /// @notice Name an encrypted asking price for an option you hold. Next, transfer the option to this contract.
    ///         Calling it again before that transfer replaces the price.
    function list(uint256 id, externalEuint64 encPrice, bytes calldata inputProof) external {
        ConfidentialOptions.OptionView memory o = OPTIONS.getOption(id);
        if (o.status != ConfidentialOptions.Status.Active) revert NotActive();
        if (block.timestamp >= o.expiry) revert Expired();
        // Only the current holder. While an option is deposited its holder is this contract, so a live sale can
        // never be overwritten; a listing left behind by a previous holder always can.
        if (msg.sender != o.holder) revert NotHolder();

        euint64 price = FHE.fromExternal(encPrice, inputProof);
        Listing storage l = _listings[id];
        l.seller = msg.sender;
        l.buyer = address(0);
        l.status = Status.Listed;
        l.round += 1;
        l.price = price;
        FHE.allowThis(price);
        FHE.allow(price, msg.sender);
        emit Listed(id, msg.sender);
    }

    /// @notice Let `buyer` read the price and the contract terms, for good, and buy the option.
    function invite(uint256 id, address buyer) external {
        Listing storage l = _listings[id];
        if (msg.sender != l.seller) revert NotSeller();
        _requireStatus(l, Status.Listed);
        ConfidentialOptions.OptionView memory o = OPTIONS.getOption(id);
        if (o.holder != address(this)) revert NotDeposited();
        if (block.timestamp >= o.expiry) revert Expired();
        // The options contract refuses the writer as holder, so a sale to them could never complete.
        if (
            buyer == address(0) ||
            buyer == msg.sender ||
            buyer == o.writer ||
            buyer == address(this) ||
            buyer == address(OPTIONS)
        ) revert InvalidAddress();

        _invited[id][l.round][buyer] = true;
        FHE.allow(l.price, buyer);
        FHE.allow(o.isCall, buyer);
        FHE.allow(o.size, buyer);
        FHE.allow(o.strike, buyer);
        FHE.allow(o.payBase, buyer);
        FHE.allow(o.payQuote, buyer);
        FHE.allow(o.exercised, buyer);
        emit Invited(id, buyer);
    }

    /// @notice Stop selling and take the option back. After expiry there is nothing left to take back.
    function withdraw(uint256 id) external nonReentrant {
        Listing storage l = _listings[id];
        if (msg.sender != l.seller) revert NotSeller();
        _requireStatus(l, Status.Listed);
        l.status = Status.None;
        ConfidentialOptions.OptionView memory o = OPTIONS.getOption(id);
        if (o.holder == address(this) && block.timestamp < o.expiry) OPTIONS.transferPosition(id, msg.sender);
        emit Withdrawn(id, msg.sender);
    }

    // ------------------------------------------------------------------ buyer

    /// @notice Buy: `confidentialTransferAndCall` the price on QUOTE with `data = abi.encode(id)`. The token refunds
    ///         the payment in the same transaction unless it matches the price and the option is unexercised.
    function onConfidentialTransferReceived(
        address, // operator
        address from,
        euint64 amount,
        bytes calldata data
    ) external nonReentrant returns (ebool ok) {
        if (msg.sender != address(QUOTE)) revert UnsupportedToken();
        uint256 id = abi.decode(data, (uint256));
        Listing storage l = _listings[id];
        _requireStatus(l, Status.Listed);
        if (!_invited[id][l.round][from]) revert NotInvited();
        ConfidentialOptions.OptionView memory o = OPTIONS.getOption(id);
        if (o.holder != address(this)) revert NotDeposited();
        if (block.timestamp >= o.expiry) revert Expired();

        ok = FHE.and(FHE.eq(amount, l.price), FHE.not(o.exercised));
        euint64 escrow = FHE.select(ok, amount, FHE.asEuint64(0));
        l.status = Status.Pending;
        l.buyer = from;
        l.escrow = escrow;
        l.purchaseOk = ok;
        FHE.allowThis(escrow);
        FHE.allow(escrow, from);
        FHE.allowThis(ok);
        FHE.makePubliclyDecryptable(ok);
        FHE.allowTransient(ok, msg.sender); // the token selects the refund on it
        emit SaleRequested(id, from, ebool.unwrap(ok));
    }

    /// @notice Finish a sale with the KMS-signed public decryption of `purchaseOk`. Anyone can relay it.
    function settleSale(uint256 id, bool purchaseOk, bytes calldata decryptionProof) external nonReentrant {
        Listing storage l = _listings[id];
        _requireStatus(l, Status.Pending);
        if (block.timestamp >= OPTIONS.getOption(id).expiry) revert Expired(); // use refundExpired

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(l.purchaseOk); // the stored handle, never one the caller supplies
        FHE.checkSignatures(handles, abi.encode(purchaseOk), decryptionProof);

        address buyer = l.buyer;
        if (purchaseOk) {
            l.status = Status.Sold;
            OPTIONS.transferPosition(id, buyer);
            _send(l.seller, l.escrow);
            emit Sold(id, l.seller, buyer);
        } else {
            // The token already returned the payment, so there is nothing to refund.
            l.status = Status.Listed;
            l.buyer = address(0);
            emit SaleFailed(id, buyer);
        }
    }

    /// @notice The option expired before the sale was settled: return the payment. Needs no decryption, so a buyer's
    ///         money never depends on the KMS answering. Anyone can call.
    function refundExpired(uint256 id) external nonReentrant {
        Listing storage l = _listings[id];
        _requireStatus(l, Status.Pending);
        if (block.timestamp < OPTIONS.getOption(id).expiry) revert NotExpired();
        address buyer = l.buyer;
        l.status = Status.None;
        l.buyer = address(0);
        _send(buyer, l.escrow);
        emit SaleFailed(id, buyer);
    }

    // ------------------------------------------------------------------ views

    struct ListingView {
        address seller;
        address buyer;
        Status status;
        euint64 price;
        ebool purchaseOk;
    }

    function getListing(uint256 id) external view returns (ListingView memory) {
        Listing storage l = _listings[id];
        return ListingView(l.seller, l.buyer, l.status, l.price, l.purchaseOk);
    }

    /// @notice Whether `buyer` is invited to the current listing.
    function isInvited(uint256 id, address buyer) external view returns (bool) {
        return _invited[id][_listings[id].round][buyer];
    }

    // ------------------------------------------------------------------ internal

    function _requireStatus(Listing storage l, Status expected) private view {
        if (l.status != expected) revert InvalidStatus(expected, l.status);
    }

    function _send(address to, euint64 amount) private {
        FHE.allowTransient(amount, address(QUOTE));
        QUOTE.confidentialTransfer(to, amount);
    }
}
