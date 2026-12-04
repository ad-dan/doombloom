// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title DoomBloomMarketSim
 * @notice Simulated prediction market position ledger and USDC payout reserve on Sepolia.
 * @dev Positions are opened exclusively by the shared Bloxchain Governed Account and settled by
 *      either the Bloxchain account or the authorized Warden role.
 */
contract DoomBloomMarketSim is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant MIN_PRICE_BPS = 100;
    uint16 public constant MAX_PRICE_BPS = 9_900;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    enum PositionStatus {
        OPEN,
        WON,
        LOST
    }

    struct BetInput {
        bytes32 conditionId;
        string question;
        bool isYes;
        uint16 entryPriceBps;
        uint256 collateralAmount;
    }

    struct Position {
        uint256 id;
        bytes32 thesisId;
        address user;
        bytes32 conditionId;
        string question;
        bool isYes;
        uint16 entryPriceBps;
        uint256 collateralAmount;
        uint256 shares;
        PositionStatus status;
        uint256 payoutAmount;
        uint64 openedAt;
        uint64 settledAt;
    }

    IERC20 public immutable usdc;
    address public bloxchainAccount;
    address public warden;
    uint256 public nextPositionId = 1;

    mapping(uint256 => Position) private _positions;
    mapping(address => uint256[]) private _userPositionIds;
    mapping(bytes32 => uint256[]) private _thesisPositionIds;

    error ZeroAddress();
    error ZeroAmount();
    error EmptyBets();
    error EmptyQuestion();
    error InvalidPriceBps(uint16 priceBps);
    error UnauthorizedCaller(address caller);
    error PositionNotFound(uint256 positionId);
    error PositionAlreadySettled(uint256 positionId);

    event BloxchainAccountUpdated(address indexed previousAccount, address indexed newAccount);
    event WardenUpdated(address indexed previousWarden, address indexed newWarden);
    event ReserveFunded(address indexed funder, uint256 amount);
    event ReserveWithdrawn(address indexed recipient, uint256 amount);
    event PositionOpened(
        uint256 indexed positionId,
        bytes32 indexed thesisId,
        address indexed user,
        bytes32 conditionId,
        bool isYes,
        uint16 entryPriceBps,
        uint256 collateralAmount,
        uint256 shares
    );
    event PositionSettled(
        uint256 indexed positionId,
        bytes32 indexed thesisId,
        address indexed user,
        bool won,
        uint256 payoutAmount
    );

    constructor(
        address initialOwner,
        address _usdc,
        address _bloxchainAccount,
        address _warden
    ) Ownable(initialOwner) {
        if (_usdc == address(0)) revert ZeroAddress();
        usdc = IERC20(_usdc);
        if (_bloxchainAccount != address(0)) {
            bloxchainAccount = _bloxchainAccount;
            emit BloxchainAccountUpdated(address(0), _bloxchainAccount);
        }
        if (_warden != address(0)) {
            warden = _warden;
            emit WardenUpdated(address(0), _warden);
        }
    }

    function setBloxchainAccount(address newAccount) external onlyOwner {
        if (newAccount == address(0)) revert ZeroAddress();
        address prev = bloxchainAccount;
        bloxchainAccount = newAccount;
        emit BloxchainAccountUpdated(prev, newAccount);
    }

    function setWarden(address newWarden) external onlyOwner {
        if (newWarden == address(0)) revert ZeroAddress();
        address prev = warden;
        warden = newWarden;
        emit WardenUpdated(prev, newWarden);
    }

    /**
     * @notice Adds USDC to the simulation payout reserve.
     */
    function fundReserve(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit ReserveFunded(msg.sender, amount);
    }

    /**
     * @notice Allows the owner to withdraw excess testnet USDC from the simulation reserve.
     */
    function withdrawReserve(address recipient, uint256 amount) external onlyOwner nonReentrant {
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        usdc.safeTransfer(recipient, amount);
        emit ReserveWithdrawn(recipient, amount);
    }

    /**
     * @notice Opens simulated positions funded by `bloxchainAccount` for a given user thesis.
     */
    function openPositions(
        bytes32 thesisId,
        address user,
        BetInput[] calldata bets
    ) external nonReentrant returns (uint256[] memory positionIds) {
        if (msg.sender != bloxchainAccount || bloxchainAccount == address(0)) {
            revert UnauthorizedCaller(msg.sender);
        }
        if (user == address(0)) revert ZeroAddress();
        uint256 count = bets.length;
        if (count == 0) revert EmptyBets();

        uint256 totalCollateral;
        for (uint256 i = 0; i < count; ++i) {
            BetInput calldata bet = bets[i];
            if (bet.collateralAmount == 0) revert ZeroAmount();
            if (bet.entryPriceBps < MIN_PRICE_BPS || bet.entryPriceBps > MAX_PRICE_BPS) {
                revert InvalidPriceBps(bet.entryPriceBps);
            }
            if (bytes(bet.question).length == 0) revert EmptyQuestion();
            totalCollateral += bet.collateralAmount;
        }

        usdc.safeTransferFrom(bloxchainAccount, address(this), totalCollateral);

        positionIds = new uint256[](count);
        uint64 openedAt = uint64(block.timestamp);

        for (uint256 i = 0; i < count; ++i) {
            BetInput calldata bet = bets[i];
            uint256 positionId = nextPositionId++;
            uint256 shares = (bet.collateralAmount * BPS_DENOMINATOR) / bet.entryPriceBps;

            _positions[positionId] = Position({
                id: positionId,
                thesisId: thesisId,
                user: user,
                conditionId: bet.conditionId,
                question: bet.question,
                isYes: bet.isYes,
                entryPriceBps: bet.entryPriceBps,
                collateralAmount: bet.collateralAmount,
                shares: shares,
                status: PositionStatus.OPEN,
                payoutAmount: 0,
                openedAt: openedAt,
                settledAt: 0
            });

            _userPositionIds[user].push(positionId);
            _thesisPositionIds[thesisId].push(positionId);
            positionIds[i] = positionId;

            emit PositionOpened(
                positionId,
                thesisId,
                user,
                bet.conditionId,
                bet.isYes,
                bet.entryPriceBps,
                bet.collateralAmount,
                shares
            );
        }
    }

    /**
     * @notice Settles an open simulated position and transfers USDC winnings (capped by available reserve).
     */
    function settlePosition(uint256 positionId, bool winningOutcomeIsYes) external nonReentrant {
        if (
            msg.sender == address(0) ||
            (msg.sender != bloxchainAccount && msg.sender != warden)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }

        Position storage pos = _positions[positionId];
        if (pos.user == address(0)) revert PositionNotFound(positionId);
        if (pos.status != PositionStatus.OPEN) revert PositionAlreadySettled(positionId);

        bool won = (pos.isYes == winningOutcomeIsYes);
        uint256 payout;

        if (won) {
            uint256 available = usdc.balanceOf(address(this));
            payout = pos.shares <= available ? pos.shares : available;
            pos.status = PositionStatus.WON;
            pos.payoutAmount = payout;
            if (payout > 0) {
                usdc.safeTransfer(pos.user, payout);
            }
        } else {
            pos.status = PositionStatus.LOST;
            pos.payoutAmount = 0;
        }

        pos.settledAt = uint64(block.timestamp);
        emit PositionSettled(positionId, pos.thesisId, pos.user, won, payout);
    }

    function getPosition(uint256 positionId) external view returns (Position memory) {
        if (_positions[positionId].user == address(0)) revert PositionNotFound(positionId);
        return _positions[positionId];
    }

    function getUserPositions(address user) external view returns (Position[] memory) {
        return _positionsByIds(_userPositionIds[user]);
    }

    function getThesisPositions(bytes32 thesisId) external view returns (Position[] memory) {
        return _positionsByIds(_thesisPositionIds[thesisId]);
    }

    function positionCount() external view returns (uint256) {
        return nextPositionId - 1;
    }

    function reserveBalance() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function _positionsByIds(uint256[] storage ids) private view returns (Position[] memory result) {
        uint256 len = ids.length;
        result = new Position[](len);
        for (uint256 i = 0; i < len; ++i) {
            result[i] = _positions[ids[i]];
        }
    }
}
