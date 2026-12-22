// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, eaddress, ebool, euint64, externalEbool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title  ConfidentialOptions
/// @notice Physically settled, fully collateralised options on a pair of ERC-7984 confidential tokens.
///
///         A writer locks collateral and sells a buyer the right to swap at a strike before expiry.
///         - Call: writer locks `size` BASE. Holder may pay `size * strike` QUOTE and receive the BASE.
///         - Put:  writer locks `size * strike` QUOTE. Holder may deliver `size` BASE and receive the QUOTE.
///
///         Call or put, size, strike, premium, notional, collateral and whether the option was exercised are
///         all encrypted with Zama FHE. Settlement is physical, so the contract never needs a price oracle:
///         holders exercise only when it is in the money for them, and the swap either fully happens or
///         fully refunds.
///
///         Hiding call vs put: every option escrows BOTH tokens, one leg being an encrypted zero, and every
///         exercise pulls and pays out both tokens. A call and a put make the same transfers, in the same order.
///
///         What is public: the writer and holder addresses, the token pair, expiry, the lifecycle stage, one bit
///         per offer ("the writer's collateral moved in full and the terms are in range", decryptable by anyone so
///         buyers can skip unfunded offers) and one bit per purchase ("premium and collateral were both funded").
///         After settlement, the parties can jointly make the terms public (`discloseTerms`).
///
///         Portfolio: per address, the contract keeps encrypted running totals of collateral locked as a writer and
///         collateral claimable as a holder. Only the address (and anyone it delegates decryption to, such as a
///         risk officer) can read them.
///
///         Sealed-bid RFQ: instead of naming a price, the writer can auction an offer. Invited market makers
///         send encrypted bids; the contract tracks the best bid, the second-best bid and the leading bidder
///         (an encrypted address) without ever seeing them. The winner pays the second-highest bid, floored at
///         the writer's encrypted reserve (a Vickrey auction). Only the winner's address is ever decrypted.
contract ConfidentialOptions is ZamaMultiChainConfig, ReentrancyGuard, IERC7984Receiver {
    // ------------------------------------------------------------------ types

    enum Status {
        None, //          id not used
        Open, //          collateral escrowed, waiting for a buyer
        Pending, //       buyer paid premium into escrow, waiting for the funding proof
        Active, //        holder owns the option
        Settled, //       expired and collateral (if any) returned to the writer
        Cancelled, //     writer withdrew an unsold offer
        Auction, //       sealed-bid RFQ: collecting encrypted bids
        Awarding //       bidding closed, waiting for the winner's public decryption
    }

    /// @notice Sealed-bid state. Every amount and the leading bidder are ciphertexts.
    struct Auction {
        uint64 biddingEnd;
        uint32 bidders;
        bool settled;
        euint64 best; //        highest valid bid
        euint64 second; //      second-highest valid bid (0 if none)
        eaddress leader; //     address of the highest bidder
        eaddress winner; //     leader if the writer's collateral is funded, else address(0); publicly decrypted
    }

    struct Option {
        address writer;
        address holder; //          current owner of the option (Active)
        address pendingBuyer; //    buyer whose purchase is awaiting the funding proof (Pending)
        address taker; //           designated counterparty, or address(0) for writer-approved RFQ takers
        uint64 expiry;
        Status status;
        ebool isCall; //            true: call (writer locks BASE), false: put (writer locks QUOTE)
        euint64 size; //            BASE units
        euint64 strike; //          QUOTE units per one whole BASE token
        euint64 premium; //         QUOTE units
        euint64 collateralBase; //  BASE still locked (size for a call, 0 for a put)
        euint64 collateralQuote; // QUOTE still locked (notional for a put, 0 for a call)
        euint64 payBase; //         BASE the holder delivers to exercise (size for a put, 0 for a call)
        euint64 payQuote; //        QUOTE the holder delivers to exercise (notional for a call, 0 for a put)
        euint64 premiumEscrow; //   premium held while Pending
        ebool funded; //            writer's collateral transfer moved the full amount and terms are in range
        ebool purchaseOk; //        funded AND premium moved in full (publicly decrypted to confirm a purchase)
        ebool exercised; //         holder exercised successfully
    }

    /// @notice Action for `confidentialTransferAndCall` into this contract. `data = abi.encode(action, id)`.
    /// @dev    Exercise has no one-transaction variant on purpose: it must move both tokens to keep call vs put
    ///         hidden, and a single transferAndCall moves only one.
    uint8 public constant ACTION_BUY = 1;
    /// @notice Sealed bid: `confidentialTransferAndCall` the encrypted bid on QUOTE with `abi.encode(ACTION_BID, id)`.
    uint8 public constant ACTION_BID = 2;

    // ------------------------------------------------------------------ constants & immutables

    /// @dev Upper bounds that keep size * strike / UNIT inside uint64 for 6-decimal tokens.
    uint64 public constant MAX_SIZE = 1e12; //   1,000,000 whole BASE at 6 decimals
    uint64 public constant MAX_STRIKE = 1e13; // 10,000,000 QUOTE per BASE at 6 decimals

    IERC7984 public immutable BASE;
    IERC7984 public immutable QUOTE;
    /// @notice 10 ** BASE.decimals(): the strike is quoted per one whole BASE token.
    uint64 public immutable BASE_UNIT;

    // ------------------------------------------------------------------ storage

    uint256 public optionCount;
    mapping(uint256 id => Option) private _options;
    mapping(uint256 id => mapping(address taker => bool)) public isApprovedTaker;
    /// @notice A party agreed to make the terms of a finished option public.
    mapping(uint256 id => mapping(address party => bool)) public disclosureConsent;
    /// @notice Size, strike and premium of this option are publicly decryptable.
    mapping(uint256 id => bool) public isDisclosed;
    mapping(uint256 id => Auction) private _auctions;
    mapping(uint256 id => mapping(address bidder => euint64)) private _bidOf;
    /// @notice The bidder has an escrowed bid in this auction that they have not withdrawn.
    mapping(uint256 id => mapping(address bidder => bool)) public hasBid;
    /// @notice Invited to bid in this offer's sealed-bid auction. Separate from `isApprovedTaker`: bidders never
    ///         see the premium, which is the auction's secret reserve, so they must not be able to buy at it blind.
    mapping(uint256 id => mapping(address bidder => bool)) public isInvitedBidder;
    /// @notice Number of addresses that can read this offer's premium besides the writer. An offer can only be
    ///         auctioned while this is zero, otherwise someone already knows the secret reserve.
    mapping(uint256 id => uint256) public premiumViewers;

    /// @dev Encrypted per-address portfolio totals, in token units.
    mapping(address account => euint64) private _lockedBase; //  BASE locked as collateral in options I wrote
    mapping(address account => euint64) private _lockedQuote; // QUOTE locked as collateral in options I wrote
    mapping(address account => euint64) private _claimBase; //   BASE I receive if I exercise everything I hold
    mapping(address account => euint64) private _claimQuote; //  QUOTE I receive if I exercise everything I hold

    // ------------------------------------------------------------------ events

    event OptionWritten(uint256 indexed id, address indexed writer, address indexed taker, uint64 expiry);
    event TermsShared(uint256 indexed id, address indexed taker);
    event PurchaseRequested(uint256 indexed id, address indexed buyer, bytes32 purchaseOkHandle);
    event PurchaseConfirmed(uint256 indexed id, address indexed holder);
    event PurchaseFailed(uint256 indexed id, address indexed buyer);
    event ExerciseAttempted(uint256 indexed id, address indexed holder);
    event PositionTransferred(uint256 indexed id, address indexed from, address indexed to);
    event OfferCancelled(uint256 indexed id);
    event OptionSettled(uint256 indexed id);
    event OfferFunding(uint256 indexed id, bytes32 fundedHandle);
    event AuctionStarted(uint256 indexed id, uint64 biddingEnd);
    event BidPlaced(uint256 indexed id, address indexed bidder);
    event AuctionClosed(uint256 indexed id, bytes32 winnerHandle);
    event AuctionSettled(uint256 indexed id, address indexed winner);
    event BidWithdrawn(uint256 indexed id, address indexed bidder);
    event DisclosureConsented(uint256 indexed id, address indexed party);
    event TermsDisclosed(
        uint256 indexed id,
        bytes32 isCallHandle,
        bytes32 sizeHandle,
        bytes32 strikeHandle,
        bytes32 premiumHandle
    );

    // ------------------------------------------------------------------ errors

    error InvalidStatus(Status expected, Status actual);
    error NotWriter();
    error NotHolder();
    error NotApprovedTaker();
    error Expired();
    error NotExpired();
    error InvalidExpiry();
    error InvalidAddress();
    error UnsupportedToken();
    error UnknownAction(uint8 action);
    error NotParty();
    error BiddingClosed();
    error BiddingOpen();
    error AlreadyBid();
    error NoBid();
    error AuctionNotSettled();
    error NotAllowed();
    error UnsupportedDecimals();
    error TermsAlreadyShared();

    constructor(IERC7984 base, IERC7984 quote) {
        if (address(base) == address(0) || address(quote) == address(0) || base == quote) revert InvalidAddress();
        BASE = base;
        QUOTE = quote;
        uint8 decimals = base.decimals();
        if (decimals > 18) revert UnsupportedDecimals(); // 10 ** decimals must fit in uint64
        BASE_UNIT = uint64(10 ** decimals);
    }

    // ------------------------------------------------------------------ writer

    /// @notice Write an option and escrow its collateral. Call or put is an encrypted input.
    /// @dev    The caller must have made this contract an operator on BOTH tokens: both legs are always pulled
    ///         (one of them is an encrypted zero), so the chain cannot tell a call from a put. All four terms
    ///         share one input proof.
    /// @param taker  Designated buyer, or address(0) to sell only to addresses later approved with shareTerms.
    function writeOption(
        uint64 expiry,
        address taker,
        externalEbool encIsCall,
        externalEuint64 encSize,
        externalEuint64 encStrike,
        externalEuint64 encPremium,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 id) {
        id = _write(
            expiry,
            taker,
            FHE.fromExternal(encIsCall, inputProof),
            FHE.fromExternal(encSize, inputProof),
            FHE.fromExternal(encStrike, inputProof),
            FHE.fromExternal(encPremium, inputProof)
        );
    }

    /// @notice Write an option from encrypted values the caller already holds, instead of a client-side input
    ///         proof. This lets other contracts (vaults, structured products, market makers) write options from
    ///         ciphertexts they computed. The caller must have ACL access to all four handles, e.g. through
    ///         `FHE.allowTransient(handle, address(options))`.
    function writeOptionFromHandles(
        uint64 expiry,
        address taker,
        ebool isCall,
        euint64 size,
        euint64 strike,
        euint64 premium
    ) external nonReentrant returns (uint256 id) {
        if (
            !FHE.isSenderAllowed(isCall) ||
            !FHE.isSenderAllowed(size) ||
            !FHE.isSenderAllowed(strike) ||
            !FHE.isSenderAllowed(premium)
        ) revert NotAllowed();
        id = _write(expiry, taker, isCall, size, strike, premium);
    }

    function _write(
        uint64 expiry,
        address taker,
        ebool isCall,
        euint64 size,
        euint64 strike,
        euint64 premium
    ) private returns (uint256 id) {
        if (expiry <= block.timestamp) revert InvalidExpiry();
        if (taker == msg.sender) revert InvalidAddress();

        // Range check on the encrypted terms. Out-of-range terms leave the offer unfundable.
        ebool inRange = FHE.and(
            FHE.and(FHE.gt(size, 0), FHE.le(size, MAX_SIZE)),
            FHE.and(FHE.gt(strike, 0), FHE.le(strike, MAX_STRIKE))
        );

        // notional = size * strike / BASE_UNIT, computed on ciphertexts with a widened intermediate.
        euint64 notional = FHE.mulDiv(size, strike, BASE_UNIT);
        euint64 zero = FHE.asEuint64(0);

        // Collateral legs: a call locks `size` BASE, a put locks `notional` QUOTE. The other leg is zero.
        euint64 needBase = FHE.select(isCall, size, zero);
        euint64 needQuote = FHE.select(isCall, zero, notional);

        // Pull both legs. ERC-7984 moves an encrypted zero instead of reverting when the balance is short,
        // so we keep what actually moved and record whether it was the full amount on both legs.
        FHE.allowTransient(needBase, address(BASE));
        euint64 lockedBase = BASE.confidentialTransferFrom(msg.sender, address(this), needBase);
        FHE.allowTransient(needQuote, address(QUOTE));
        euint64 lockedQuote = QUOTE.confidentialTransferFrom(msg.sender, address(this), needQuote);
        ebool funded = FHE.and(
            FHE.and(inRange, FHE.gt(notional, 0)),
            FHE.and(FHE.eq(lockedBase, needBase), FHE.eq(lockedQuote, needQuote))
        );

        id = ++optionCount;
        Option storage o = _options[id];
        o.writer = msg.sender;
        o.taker = taker;
        o.expiry = expiry;
        o.status = Status.Open;
        o.isCall = isCall;
        o.size = size;
        o.strike = strike;
        o.premium = premium;
        o.collateralBase = lockedBase;
        o.collateralQuote = lockedQuote;
        // Exercise legs: a call holder pays `notional` QUOTE, a put holder delivers `size` BASE.
        o.payBase = FHE.select(isCall, zero, size);
        o.payQuote = FHE.select(isCall, notional, zero);
        o.funded = funded;
        o.exercised = FHE.asEbool(false);

        _allowContract(o);
        _allowParty(o, msg.sender, true);
        if (taker != address(0)) {
            isApprovedTaker[id][taker] = true;
            premiumViewers[id] = 1;
            _allowTerms(o, taker);
        }
        // Anyone may learn whether the offer is funded, so nobody pays for an option that can never activate.
        // It reveals nothing about the terms beyond "in range", and nothing about call vs put.
        FHE.makePubliclyDecryptable(funded);
        _adjust(_lockedBase, msg.sender, lockedBase, true);
        _adjust(_lockedQuote, msg.sender, lockedQuote, true);

        emit OptionWritten(id, msg.sender, taker, expiry);
        emit OfferFunding(id, ebool.unwrap(funded));
    }

    /// @notice RFQ: let `taker` decrypt the terms of an open offer and buy it.
    function shareTerms(uint256 id, address taker) external {
        Option storage o = _options[id];
        if (msg.sender != o.writer) revert NotWriter();
        if (o.status != Status.Open && o.status != Status.Auction) revert InvalidStatus(Status.Open, o.status);
        if (taker == address(0) || taker == o.writer) revert InvalidAddress();
        if (o.status == Status.Auction) {
            isInvitedBidder[id][taker] = true;
            _allowContractTerms(o, taker); // bidders see what they bid on, never the reserve
        } else {
            if (!isApprovedTaker[id][taker]) {
                isApprovedTaker[id][taker] = true;
                premiumViewers[id] += 1;
            }
            _allowTerms(o, taker);
        }
        emit TermsShared(id, taker);
    }

    /// @notice Withdraw an unsold offer and get the escrowed collateral back.
    function cancelOffer(uint256 id) external nonReentrant {
        Option storage o = _options[id];
        if (msg.sender != o.writer) revert NotWriter();
        _requireStatus(o, Status.Open);
        o.status = Status.Cancelled;
        _returnCollateral(o);
        emit OfferCancelled(id);
    }

    // ------------------------------------------------------------------ buyer

    /// @notice Pay the premium into escrow. The purchase completes once `confirmPurchase` is called
    ///         with the public decryption of `purchaseOk`.
    /// @dev    The caller must have made this contract an operator on QUOTE.
    function buyOption(uint256 id) external nonReentrant {
        Option storage o = _options[id];
        _requireStatus(o, Status.Open);
        if (block.timestamp >= o.expiry) revert Expired();
        if (!isApprovedTaker[id][msg.sender]) revert NotApprovedTaker();

        FHE.allowTransient(o.premium, address(QUOTE));
        euint64 paid = QUOTE.confidentialTransferFrom(msg.sender, address(this), o.premium);
        _startPurchase(o, id, msg.sender, paid, false);
    }

    /// @notice Finish a pending purchase with the KMS-signed public decryption of `purchaseOk`.
    ///         Anyone can relay it. Success makes the buyer the holder and pays the writer the premium;
    ///         failure refunds the buyer and reopens the offer.
    function confirmPurchase(uint256 id, bool purchaseOk, bytes calldata decryptionProof) external nonReentrant {
        Option storage o = _options[id];
        _requireStatus(o, Status.Pending);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(o.purchaseOk); // the stored handle, never one the caller supplies
        FHE.checkSignatures(handles, abi.encode(purchaseOk), decryptionProof);

        address buyer = o.pendingBuyer;
        o.pendingBuyer = address(0);
        euint64 escrow = o.premiumEscrow;
        o.premiumEscrow = _zero();

        if (purchaseOk && block.timestamp < o.expiry) {
            o.holder = buyer;
            o.status = Status.Active;
            _allowParty(o, buyer, false);
            _addClaim(o, buyer, true);
            _send(QUOTE, o.writer, escrow);
            emit PurchaseConfirmed(id, buyer);
        } else {
            o.status = Status.Open;
            _send(QUOTE, buyer, escrow);
            emit PurchaseFailed(id, buyer);
        }
    }

    /// @notice Exercise before expiry. The contract pulls both encrypted exercise legs from the holder (one is
    ///         zero) and swaps them for the collateral in one step. If the holder cannot pay in full, or already
    ///         exercised, their payment is refunded and nothing else moves. Observers cannot tell which
    ///         happened, nor whether the option was a call or a put.
    /// @dev    The caller must have made this contract an operator on both tokens.
    function exercise(uint256 id) external nonReentrant {
        Option storage o = _options[id];
        _requireStatus(o, Status.Active);
        if (msg.sender != o.holder) revert NotHolder();
        if (block.timestamp >= o.expiry) revert Expired();

        FHE.allowTransient(o.payBase, address(BASE));
        euint64 paidBase = BASE.confidentialTransferFrom(msg.sender, address(this), o.payBase);
        FHE.allowTransient(o.payQuote, address(QUOTE));
        euint64 paidQuote = QUOTE.confidentialTransferFrom(msg.sender, address(this), o.payQuote);

        ebool ok = FHE.and(
            FHE.and(FHE.eq(paidBase, o.payBase), FHE.eq(paidQuote, o.payQuote)),
            FHE.not(o.exercised)
        );
        euint64 zero = _zero();

        // On success the holder gets the collateral and the writer the payment; on failure the holder gets
        // the payment back. Either way each token makes exactly one transfer to each party.
        _send(BASE, msg.sender, FHE.select(ok, o.collateralBase, paidBase));
        _send(QUOTE, msg.sender, FHE.select(ok, o.collateralQuote, paidQuote));
        _send(BASE, o.writer, FHE.select(ok, paidBase, zero));
        _send(QUOTE, o.writer, FHE.select(ok, paidQuote, zero));

        // What left escrow, for the encrypted portfolio totals.
        euint64 outBase = FHE.select(ok, o.collateralBase, zero);
        euint64 outQuote = FHE.select(ok, o.collateralQuote, zero);
        _adjust(_lockedBase, o.writer, outBase, false);
        _adjust(_lockedQuote, o.writer, outQuote, false);
        _adjust(_claimBase, msg.sender, outBase, false);
        _adjust(_claimQuote, msg.sender, outQuote, false);

        o.collateralBase = FHE.select(ok, zero, o.collateralBase);
        o.collateralQuote = FHE.select(ok, zero, o.collateralQuote);
        o.exercised = FHE.or(o.exercised, ok);
        FHE.allowThis(o.collateralBase);
        FHE.allowThis(o.collateralQuote);
        FHE.allowThis(o.exercised);
        _allowState(o, o.writer);
        _allowState(o, msg.sender);
        emit ExerciseAttempted(id, msg.sender);
    }

    // ------------------------------------------------------------------ one-transaction flows (ERC-7984 receiver)

    /// @notice Buy in a single transaction with `confidentialTransferAndCall` on QUOTE, without making this
    ///         contract an operator. The buyer sends the encrypted premium with
    ///         `data = abi.encode(ACTION_BUY, id)`, then anyone confirms with `confirmPurchase`. The returned
    ///         encrypted boolean tells the token whether to keep the payment: when it is false the token refunds
    ///         it in full, so a wrong or unfunded amount never gets stuck.
    function onConfidentialTransferReceived(
        address, // operator
        address from,
        euint64 amount,
        bytes calldata data
    ) external nonReentrant returns (ebool ok) {
        if (msg.sender != address(BASE) && msg.sender != address(QUOTE)) revert UnsupportedToken();
        (uint8 action, uint256 id) = abi.decode(data, (uint8, uint256));
        Option storage o = _options[id];

        if (action == ACTION_BUY) {
            if (msg.sender != address(QUOTE)) revert UnsupportedToken();
            _requireStatus(o, Status.Open);
            if (block.timestamp >= o.expiry) revert Expired();
            if (!isApprovedTaker[id][from]) revert NotApprovedTaker();
            ok = _startPurchase(o, id, from, amount, true);
        } else if (action == ACTION_BID) {
            if (msg.sender != address(QUOTE)) revert UnsupportedToken();
            _requireStatus(o, Status.Auction);
            ok = _placeBid(o, id, from, amount);
        } else {
            revert UnknownAction(action);
        }
        FHE.allowTransient(ok, msg.sender); // the token selects the refund on it
    }

    // ------------------------------------------------------------------ sealed-bid RFQ

    /// @notice Auction an open offer instead of selling it at a fixed premium. The option's encrypted premium
    ///         becomes the secret reserve. Invite bidders with `shareTerms`; they see the contract terms but not
    ///         the reserve. Bids are accepted until `biddingEnd`.
    function startAuction(uint256 id, uint64 biddingEnd) external {
        Option storage o = _options[id];
        if (msg.sender != o.writer) revert NotWriter();
        _requireStatus(o, Status.Open);
        if (biddingEnd <= block.timestamp || biddingEnd >= o.expiry) revert InvalidExpiry();
        // The premium becomes the secret reserve: refuse if any taker can already decrypt it.
        if (premiumViewers[id] != 0) revert TermsAlreadyShared();

        Auction storage a = _auctions[id];
        if (a.biddingEnd != 0) revert InvalidStatus(Status.Open, Status.Auction); // one auction per offer
        a.biddingEnd = biddingEnd;
        a.best = _zero();
        a.second = _zero();
        a.leader = FHE.asEaddress(address(0));
        FHE.allowThis(a.leader);
        o.status = Status.Auction;
        emit AuctionStarted(id, biddingEnd);
    }

    /// @notice After bidding ends, compute the winner on ciphertexts and make only the winner's address publicly
    ///         decryptable. Anyone can call. The winner is address(0) if no bid met the reserve or the writer's
    ///         collateral was not funded.
    function closeAuction(uint256 id) external {
        Option storage o = _options[id];
        _requireStatus(o, Status.Auction);
        Auction storage a = _auctions[id];
        if (block.timestamp < a.biddingEnd) revert BiddingOpen();

        ebool sold = FHE.and(o.funded, FHE.gt(a.best, 0));
        a.winner = FHE.select(sold, a.leader, FHE.asEaddress(address(0)));
        FHE.allowThis(a.winner);
        FHE.makePubliclyDecryptable(a.winner);
        o.status = Status.Awarding;
        emit AuctionClosed(id, eaddress.unwrap(a.winner));
    }

    /// @notice Finish the auction with the KMS-signed public decryption of the winner. The winner becomes the
    ///         holder and pays the second-highest bid (at least the reserve): that price goes to the writer and
    ///         the rest of the winner's bid is refunded. Losing bidders withdraw with `withdrawBid`. Without a
    ///         winner the offer goes back to Open.
    function settleAuction(uint256 id, address winner, bytes calldata decryptionProof) external nonReentrant {
        Option storage o = _options[id];
        _requireStatus(o, Status.Awarding);
        Auction storage a = _auctions[id];

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = eaddress.unwrap(a.winner);
        FHE.checkSignatures(handles, abi.encode(winner), decryptionProof);
        a.settled = true;

        if (winner != address(0) && block.timestamp < o.expiry) {
            // Vickrey price: second-highest bid, never below the reserve. Computed and paid on ciphertexts.
            euint64 price = FHE.max(a.second, o.premium);
            euint64 bid = _bidOf[id][winner];
            _bidOf[id][winner] = _zero();
            hasBid[id][winner] = false;

            o.premium = price;
            o.holder = winner;
            o.status = Status.Active;
            FHE.allowThis(price);
            FHE.allow(price, o.writer);
            _allowParty(o, winner, false);
            _addClaim(o, winner, true);

            _send(QUOTE, o.writer, price);
            _send(QUOTE, winner, FHE.sub(bid, price));
            emit AuctionSettled(id, winner);
        } else {
            o.status = Status.Open;
            emit AuctionSettled(id, address(0));
        }
    }

    /// @notice A losing bidder takes their escrowed bid back once the auction is settled.
    function withdrawBid(uint256 id) external nonReentrant {
        if (!_auctions[id].settled) revert AuctionNotSettled();
        if (!hasBid[id][msg.sender]) revert NoBid();
        hasBid[id][msg.sender] = false;
        euint64 bid = _bidOf[id][msg.sender];
        _bidOf[id][msg.sender] = _zero();
        _send(QUOTE, msg.sender, bid);
        emit BidWithdrawn(id, msg.sender);
    }

    /// @dev Record a sealed bid. Bids under the reserve are refunded by the token in the same transaction.
    ///      The running best, second-best and leader are updated with FHE.max / FHE.select, so the order and
    ///      size of bids never show.
    function _placeBid(Option storage o, uint256 id, address bidder, euint64 amount) private returns (ebool ok) {
        Auction storage a = _auctions[id];
        if (block.timestamp >= a.biddingEnd) revert BiddingClosed();
        if (!isInvitedBidder[id][bidder]) revert NotApprovedTaker();
        if (hasBid[id][bidder]) revert AlreadyBid();
        hasBid[id][bidder] = true;
        a.bidders += 1;

        ok = FHE.ge(amount, o.premium); // meets the secret reserve
        euint64 bid = FHE.select(ok, amount, FHE.asEuint64(0));
        ebool better = FHE.gt(bid, a.best);
        a.second = FHE.select(better, a.best, FHE.max(a.second, bid));
        a.best = FHE.select(better, bid, a.best);
        a.leader = FHE.select(better, FHE.asEaddress(bidder), a.leader);
        _bidOf[id][bidder] = bid;

        FHE.allowThis(a.second);
        FHE.allowThis(a.best);
        FHE.allowThis(a.leader);
        FHE.allowThis(bid);
        FHE.allow(bid, bidder);
        emit BidPlaced(id, bidder);
    }

    // ------------------------------------------------------------------ disclosure

    /// @notice Agree to make the call/put flag, size, strike and premium of a finished option public. The terms are revealed
    ///         once every party has agreed: the writer, plus the holder if the option was sold. Anyone can then
    ///         fetch the cleartext and its KMS proof from the Zama relayer, e.g. for reporting or a track record.
    function discloseTerms(uint256 id) external {
        Option storage o = _options[id];
        if (o.status != Status.Settled && o.status != Status.Cancelled) revert InvalidStatus(Status.Settled, o.status);
        if (msg.sender != o.writer && msg.sender != o.holder) revert NotParty();
        if (isDisclosed[id]) return;

        disclosureConsent[id][msg.sender] = true;
        emit DisclosureConsented(id, msg.sender);

        bool holderAgrees = o.holder == address(0) || disclosureConsent[id][o.holder];
        if (disclosureConsent[id][o.writer] && holderAgrees) {
            isDisclosed[id] = true;
            FHE.makePubliclyDecryptable(o.isCall);
            FHE.makePubliclyDecryptable(o.size);
            FHE.makePubliclyDecryptable(o.strike);
            FHE.makePubliclyDecryptable(o.premium);
            emit TermsDisclosed(
                id,
                ebool.unwrap(o.isCall),
                euint64.unwrap(o.size),
                euint64.unwrap(o.strike),
                euint64.unwrap(o.premium)
            );
        }
    }

    /// @notice Move an active option to a new holder, who gains access to its terms.
    function transferPosition(uint256 id, address to) external {
        Option storage o = _options[id];
        _requireStatus(o, Status.Active);
        if (msg.sender != o.holder) revert NotHolder();
        if (to == address(0) || to == o.writer || to == address(this)) revert InvalidAddress();
        if (block.timestamp >= o.expiry) revert Expired();
        _addClaim(o, msg.sender, false);
        o.holder = to;
        _allowParty(o, to, false);
        _addClaim(o, to, true);
        emit PositionTransferred(id, msg.sender, to);
    }

    // ------------------------------------------------------------------ settlement

    /// @notice After expiry, return whatever collateral is still locked to the writer. Anyone can call.
    ///         Works for sold options (Active) and for offers that were never sold (Open).
    function settle(uint256 id) external nonReentrant {
        Option storage o = _options[id];
        if (o.status != Status.Active && o.status != Status.Open) revert InvalidStatus(Status.Active, o.status);
        if (block.timestamp < o.expiry) revert NotExpired();
        _settle(o, id);
    }

    /// @notice Settle every expired option in `ids` and skip the rest, so a keeper (or any user) can return
    ///         collateral in bulk without one bad id reverting the batch. Returns how many were settled.
    function settleExpired(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        for (uint256 i; i < ids.length; ++i) {
            Option storage o = _options[ids[i]];
            if ((o.status == Status.Active || o.status == Status.Open) && block.timestamp >= o.expiry) {
                _settle(o, ids[i]);
                ++settled;
            }
        }
    }

    function _settle(Option storage o, uint256 id) private {
        o.status = Status.Settled;
        _returnCollateral(o);
        emit OptionSettled(id);
    }

    // ------------------------------------------------------------------ views

    struct OptionView {
        address writer;
        address holder;
        address pendingBuyer;
        address taker;
        uint64 expiry;
        Status status;
        ebool isCall;
        euint64 size;
        euint64 strike;
        euint64 premium;
        euint64 collateralBase;
        euint64 collateralQuote;
        euint64 payBase;
        euint64 payQuote;
        ebool funded;
        ebool purchaseOk;
        ebool exercised;
    }

    function getOption(uint256 id) external view returns (OptionView memory v) {
        Option storage o = _options[id];
        v = OptionView({
            writer: o.writer,
            holder: o.holder,
            pendingBuyer: o.pendingBuyer,
            taker: o.taker,
            expiry: o.expiry,
            status: o.status,
            isCall: o.isCall,
            size: o.size,
            strike: o.strike,
            premium: o.premium,
            collateralBase: o.collateralBase,
            collateralQuote: o.collateralQuote,
            payBase: o.payBase,
            payQuote: o.payQuote,
            funded: o.funded,
            purchaseOk: o.purchaseOk,
            exercised: o.exercised
        });
    }

    struct AuctionView {
        uint64 biddingEnd;
        uint32 bidders;
        bool settled;
        eaddress winner;
    }

    /// @notice Public auction state. Bids, best bid and leader are never exposed.
    function getAuction(uint256 id) external view returns (AuctionView memory) {
        Auction storage a = _auctions[id];
        return AuctionView({biddingEnd: a.biddingEnd, bidders: a.bidders, settled: a.settled, winner: a.winner});
    }

    /// @notice Encrypted portfolio totals of `account`, decryptable by that account (and its delegates):
    ///         collateral it has locked as a writer and collateral it can claim as a holder, per token.
    function portfolioOf(
        address account
    ) external view returns (euint64 lockedBase, euint64 lockedQuote, euint64 claimBase, euint64 claimQuote) {
        return (_lockedBase[account], _lockedQuote[account], _claimBase[account], _claimQuote[account]);
    }

    /// @notice Handle of `bidder`'s escrowed bid, decryptable by that bidder only.
    function bidOf(uint256 id, address bidder) external view returns (euint64) {
        return _bidOf[id][bidder];
    }

    // ------------------------------------------------------------------ internal

    /// @dev Return both collateral legs to the writer (cancel, settle). Both tokens always move.
    function _returnCollateral(Option storage o) private {
        _adjust(_lockedBase, o.writer, o.collateralBase, false);
        _adjust(_lockedQuote, o.writer, o.collateralQuote, false);
        if (o.holder != address(0)) _addClaim(o, o.holder, false);
        _send(BASE, o.writer, o.collateralBase);
        _send(QUOTE, o.writer, o.collateralQuote);
        o.collateralBase = _zero();
        o.collateralQuote = _zero();
        // The fresh zero handles need the same ACL as the ones they replace, or the parties lose read access.
        _allowState(o, o.writer);
        if (o.holder != address(0)) _allowState(o, o.holder);
    }

    /// @dev Record a premium payment and reveal the single "both sides funded" bit.
    ///      With `tokenRefunds`, a failed payment is refunded by the token (receiver flow), so only a successful
    ///      payment is escrowed. Otherwise the full payment is escrowed and `confirmPurchase` refunds it.
    function _startPurchase(
        Option storage o,
        uint256 id,
        address buyer,
        euint64 paid,
        bool tokenRefunds
    ) private returns (ebool ok) {
        ok = FHE.and(o.funded, FHE.eq(paid, o.premium));
        euint64 escrow = tokenRefunds ? FHE.select(ok, paid, FHE.asEuint64(0)) : paid;
        o.premiumEscrow = escrow;
        o.purchaseOk = ok;
        o.pendingBuyer = buyer;
        o.status = Status.Pending;

        FHE.allowThis(escrow);
        FHE.allow(escrow, buyer);
        FHE.allowThis(ok);
        // Reveal one bit: did both the writer's collateral and the buyer's premium move in full?
        FHE.makePubliclyDecryptable(ok);
        emit PurchaseRequested(id, buyer, ebool.unwrap(ok));
    }

    /// @dev Add or remove this option's remaining collateral from `who`'s claimable totals.
    function _addClaim(Option storage o, address who, bool add) private {
        _adjust(_claimBase, who, o.collateralBase, add);
        _adjust(_claimQuote, who, o.collateralQuote, add);
    }

    /// @dev Update an encrypted running total. Every update pairs with an earlier opposite one of the same
    ///      handle value, so a total never goes below zero.
    function _adjust(mapping(address => euint64) storage totals, address who, euint64 delta, bool add) private {
        euint64 v = add ? FHE.add(totals[who], delta) : FHE.sub(totals[who], delta);
        totals[who] = v;
        FHE.allowThis(v);
        FHE.allow(v, who);
    }

    function _requireStatus(Option storage o, Status expected) private view {
        if (o.status != expected) revert InvalidStatus(expected, o.status);
    }

    function _zero() private returns (euint64 z) {
        z = FHE.asEuint64(0);
        FHE.allowThis(z);
    }

    /// @dev Hand a stored handle to a token for one transfer.
    function _send(IERC7984 token, address to, euint64 amount) private {
        FHE.allowTransient(amount, address(token));
        token.confidentialTransfer(to, amount);
    }

    function _allowContract(Option storage o) private {
        FHE.allowThis(o.isCall);
        FHE.allowThis(o.size);
        FHE.allowThis(o.strike);
        FHE.allowThis(o.premium);
        FHE.allowThis(o.collateralBase);
        FHE.allowThis(o.collateralQuote);
        FHE.allowThis(o.payBase);
        FHE.allowThis(o.payQuote);
        FHE.allowThis(o.funded);
        FHE.allowThis(o.exercised);
    }

    /// @dev What a prospective buyer may decrypt before buying.
    function _allowTerms(Option storage o, address who) private {
        _allowContractTerms(o, who);
        FHE.allow(o.premium, who);
    }

    /// @dev The contract terms without the premium: what an auction bidder sees.
    function _allowContractTerms(Option storage o, address who) private {
        FHE.allow(o.isCall, who);
        FHE.allow(o.size, who);
        FHE.allow(o.strike, who);
        FHE.allow(o.payBase, who);
        FHE.allow(o.payQuote, who);
    }

    /// @dev Collateral and exercised flag, which change on exercise.
    function _allowState(Option storage o, address who) private {
        FHE.allow(o.collateralBase, who);
        FHE.allow(o.collateralQuote, who);
        FHE.allow(o.exercised, who);
    }

    /// @dev Full view for the writer and the holder.
    function _allowParty(Option storage o, address who, bool isWriter) private {
        _allowTerms(o, who);
        _allowState(o, who);
        if (isWriter) FHE.allow(o.funded, who);
    }
}
