// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ConfidentialOptions} from "./ConfidentialOptions.sol";

interface IFaucet is IERC20 {
    function faucet() external;
}

interface IWrapper {
    function wrap(address to, uint256 amount) external returns (euint64);
    function rate() external view returns (uint256);
}

/// @title  DemoMaker
/// @notice A keyless, on-chain counterparty for the testnet desk, so one person with one wallet can try every flow:
///         - `requestOption`: writes a small covered call offered to the caller, ready to buy, confirm and exercise.
///         - `requestAuction`: invites the caller to bid in a live sealed-bid auction, starting one if none is open.
///
///         It tops itself up from the public mBTC faucet and shields it into cBTC. Premiums and exercise payments it
///         receives stay in the contract; expired options settle back to it through `ConfidentialOptions.settle`.
///
///         Demo terms are fixed constants, encrypted on-chain with `FHE.asEuint64`, so they are public by
///         construction. Real writers encrypt their terms in the browser and nobody can read them.
///         There is no owner and no admin function.
contract DemoMaker is ZamaMultiChainConfig {
    ConfidentialOptions public immutable OPTIONS;
    IFaucet public immutable UNDERLYING; // mBTC
    IWrapper public immutable WRAPPER; //  cBTC

    uint64 public immutable SIZE; //    0.01 BASE
    uint64 public immutable STRIKE; //  100,000 QUOTE per BASE
    uint64 public immutable PREMIUM; // 5 QUOTE (fixed-price offers)
    uint64 public immutable RESERVE; // 2 QUOTE (auction reserve)

    uint64 public constant OPTION_TERM = 1 days;
    uint64 public constant BIDDING_WINDOW = 5 minutes;
    uint256 public constant COOLDOWN = 10 minutes;

    /// @notice The auction currently taking bids (0 if none was started yet).
    uint256 public currentAuction;
    /// @notice Last request per account. Calls and auctions cool down separately, so one wallet can try both at once.
    mapping(address account => uint256) public lastOptionRequest;
    mapping(address account => uint256) public lastAuctionRequest;

    event DemoOptionWritten(uint256 indexed id, address indexed taker);
    event DemoAuctionJoined(uint256 indexed id, address indexed bidder);

    error Cooldown(uint256 availableAt);
    error WrongWrapper();

    constructor(ConfidentialOptions options, IFaucet underlying, IWrapper wrapper) {
        OPTIONS = options;
        UNDERLYING = underlying;
        WRAPPER = wrapper;
        if (address(options.BASE()) != address(wrapper)) revert WrongWrapper();

        uint64 baseUnit = options.BASE_UNIT();
        uint64 quoteUnit = uint64(10 ** options.QUOTE().decimals());
        SIZE = baseUnit / 100;
        STRIKE = 100_000 * quoteUnit;
        PREMIUM = 5 * quoteUnit;
        RESERVE = 2 * quoteUnit;

        // Writing always pulls both legs (one is an encrypted zero), so the desk needs operator rights on both.
        options.BASE().setOperator(address(options), type(uint48).max);
        options.QUOTE().setOperator(address(options), type(uint48).max);
    }

    /// @notice Get a covered call offered to you: 0.01 cBTC at a 100,000 cUSDC strike, 5 cUSDC premium, 1 day.
    function requestOption() external returns (uint256 id) {
        _cooldown(lastOptionRequest);
        id = _write(msg.sender, PREMIUM);
        emit DemoOptionWritten(id, msg.sender);
    }

    /// @notice Get invited to a sealed-bid auction for a demo call (reserve 2 cUSDC). Joins the open auction if
    ///         bidding is still running, otherwise starts a new one with a 5-minute window.
    function requestAuction() external returns (uint256 id) {
        _cooldown(lastAuctionRequest);
        id = currentAuction;
        if (id == 0 || !_biddingOpen(id)) {
            id = _write(address(0), RESERVE);
            OPTIONS.startAuction(id, uint64(block.timestamp) + BIDDING_WINDOW);
            currentAuction = id;
        }
        OPTIONS.shareTerms(id, msg.sender);
        emit DemoAuctionJoined(id, msg.sender);
    }

    function _biddingOpen(uint256 id) private view returns (bool) {
        return
            OPTIONS.getOption(id).status == ConfidentialOptions.Status.Auction &&
            block.timestamp < OPTIONS.getAuction(id).biddingEnd;
    }

    function _cooldown(mapping(address => uint256) storage lastRequest) private {
        uint256 last = lastRequest[msg.sender];
        if (last != 0 && block.timestamp < last + COOLDOWN) revert Cooldown(last + COOLDOWN);
        lastRequest[msg.sender] = block.timestamp;
    }

    /// @dev Shield enough public mBTC for one option, claiming the faucet when the contract runs low.
    function _topUp() private {
        uint256 need = uint256(SIZE) * WRAPPER.rate();
        if (UNDERLYING.balanceOf(address(this)) < need) {
            try UNDERLYING.faucet() {} catch {} // cooldown: write anyway, the public funded bit will show it
        }
        uint256 bal = UNDERLYING.balanceOf(address(this));
        if (bal >= need) {
            UNDERLYING.approve(address(WRAPPER), need);
            WRAPPER.wrap(address(this), need);
        }
    }

    function _write(address taker, uint64 premium) private returns (uint256 id) {
        _topUp();
        ebool isCall = FHE.asEbool(true);
        euint64 size = FHE.asEuint64(SIZE);
        euint64 strike = FHE.asEuint64(STRIKE);
        euint64 prem = FHE.asEuint64(premium);
        FHE.allowTransient(isCall, address(OPTIONS));
        FHE.allowTransient(size, address(OPTIONS));
        FHE.allowTransient(strike, address(OPTIONS));
        FHE.allowTransient(prem, address(OPTIONS));
        id = OPTIONS.writeOptionFromHandles(uint64(block.timestamp) + OPTION_TERM, taker, isCall, size, strike, prem);
    }
}
