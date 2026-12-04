// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title DoomBloomMarketSim
 * @notice Simulated prediction market position ledger, per-user USDC wallet custody, and payout reserve on Sepolia.
 * @dev User deposits are credited as USDC balances by the Bloxchain account; bets debit user balances (or pull
 *      from Bloxchain on legacy flows), winnings credit user balances, and users withdraw directly via `withdraw`.
 */
contract DoomBloomMarketSim is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant MIN_PRICE_BPS = 100;
    uint16 public constant MAX_PRICE_BPS = 9_900;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    enum PositionStatus {
        OPEN,
        WON,
        LOST,
        CLOSED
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
    uint256 public totalUserBalances;

    mapping(uint256 => Position) private _positions;
    mapping(address => uint256[]) private _userPositionIds;
    mapping(bytes32 => uint256[]) private _thesisPositionIds;
    mapping(address => uint256) private _userBalances;
    mapping(bytes32 => bool) public creditedDeposits;

    error ZeroAddress();
    error ZeroAmount();
    error EmptyBets();
    error LengthMismatch();
    error EmptyQuestion();
    error InvalidPriceBps(uint16 priceBps);
    error UnauthorizedCaller(address caller);
    error PositionNotFound(uint256 positionId);
    error PositionAlreadySettled(uint256 positionId);
    error DepositAlreadyCredited(bytes32 depositId);
    error InsufficientUserBalance(address user, uint256 available, uint256 required);
    error InsufficientAvailableReserve(uint256 available, uint256 requested);

    event BloxchainAccountUpdated(address indexed previousAccount, address indexed newAccount);
    event WardenUpdated(address indexed previousWarden, address indexed newWarden);
    event ReserveFunded(address indexed funder, uint256 amount);
    event ReserveWithdrawn(address indexed recipient, uint256 amount);
    event WalletCredited(address indexed user, bytes32 indexed depositId, uint256 amount);
    event WalletWithdrawn(address indexed user, address indexed recipient, uint256 amount);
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
    event PositionClosed(
        uint256 indexed positionId,
        bytes32 indexed thesisId,
        address indexed user,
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
     * @notice Allows the owner to withdraw excess protocol reserve USDC without touching user balances.
     */
    function withdrawReserve(address recipient, uint256 amount) external onlyOwner nonReentrant {
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 avail = availableReserve();
        if (amount > avail) revert InsufficientAvailableReserve(avail, amount);
        usdc.safeTransfer(recipient, amount);
        emit ReserveWithdrawn(recipient, amount);
    }

    /**
     * @notice Credits a user's withdrawable USDC balance by pulling settled deposit/swap USDC from `bloxchainAccount`.
     */
    function creditUserBalance(
        address user,
        bytes32 depositId,
        uint256 amount
    ) external nonReentrant {
        if (msg.sender != bloxchainAccount || bloxchainAccount == address(0)) {
            revert UnauthorizedCaller(msg.sender);
        }
        if (user == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (creditedDeposits[depositId]) revert DepositAlreadyCredited(depositId);

        creditedDeposits[depositId] = true;
        usdc.safeTransferFrom(bloxchainAccount, address(this), amount);
        _userBalances[user] += amount;
        totalUserBalances += amount;

        emit WalletCredited(user, depositId, amount);
    }

    /**
     * @notice Allows a user to withdraw any unlocked USDC balance (unused deposits + settled winnings).
     */
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 bal = _userBalances[msg.sender];
        if (bal < amount) revert InsufficientUserBalance(msg.sender, bal, amount);

        _userBalances[msg.sender] = bal - amount;
        totalUserBalances -= amount;
        usdc.safeTransfer(msg.sender, amount);

        emit WalletWithdrawn(msg.sender, msg.sender, amount);
    }

    /**
     * @notice Opens simulated positions funded directly from `user`'s credited wallet balance.
     */
    function openPositionsFromBalance(
        bytes32 thesisId,
        address user,
        BetInput[] calldata bets
    ) external nonReentrant returns (uint256[] memory positionIds) {
        if (msg.sender != bloxchainAccount || bloxchainAccount == address(0)) {
            revert UnauthorizedCaller(msg.sender);
        }
        if (user == address(0)) revert ZeroAddress();
        uint256 totalCollateral = _validateBets(bets);

        uint256 bal = _userBalances[user];
        if (bal < totalCollateral) revert InsufficientUserBalance(user, bal, totalCollateral);

        _userBalances[user] = bal - totalCollateral;
        totalUserBalances -= totalCollateral;

        positionIds = _createPositions(thesisId, user, bets);
    }

    /**
     * @notice Legacy: Opens simulated positions funded by pulling USDC from `bloxchainAccount`.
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
        uint256 totalCollateral = _validateBets(bets);

        usdc.safeTransferFrom(bloxchainAccount, address(this), totalCollateral);

        positionIds = _createPositions(thesisId, user, bets);
    }

    /**
     * @notice Settles an open simulated position and credits USDC winnings (capped by protocol reserve) to the user's wallet balance.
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
            uint256 available = availableReserve();
            payout = pos.shares <= available ? pos.shares : available;
            pos.status = PositionStatus.WON;
            pos.payoutAmount = payout;
            if (payout > 0) {
                _userBalances[pos.user] += payout;
                totalUserBalances += payout;
            }
        } else {
            pos.status = PositionStatus.LOST;
            pos.payoutAmount = 0;
        }

        pos.settledAt = uint64(block.timestamp);
        emit PositionSettled(positionId, pos.thesisId, pos.user, won, payout);
    }

    /**
     * @notice Closes open positions early at mark-to-market USDC value and credits proceeds to the users' wallet balances.
     * @dev Each payout is capped by `pos.shares` (max $1/share settlement value) and `availableReserve()`.
     */
    function closePositions(
        uint256[] calldata positionIds,
        uint256[] calldata payoutAmounts
    ) external nonReentrant {
        if (
            msg.sender == address(0) ||
            (msg.sender != bloxchainAccount && msg.sender != warden)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }

        uint256 count = positionIds.length;
        if (count == 0) revert EmptyBets();
        if (count != payoutAmounts.length) revert LengthMismatch();

        uint64 closedAt = uint64(block.timestamp);
        uint256 available = availableReserve();

        for (uint256 i = 0; i < count; ++i) {
            uint256 positionId = positionIds[i];
            Position storage pos = _positions[positionId];
            if (pos.user == address(0)) revert PositionNotFound(positionId);
            if (pos.status != PositionStatus.OPEN) revert PositionAlreadySettled(positionId);

            uint256 requested = payoutAmounts[i];
            uint256 maxForPos = pos.shares <= available ? pos.shares : available;
            uint256 payout = requested <= maxForPos ? requested : maxForPos;

            pos.status = PositionStatus.CLOSED;
            pos.payoutAmount = payout;
            pos.settledAt = closedAt;

            if (payout > 0) {
                available -= payout;
                _userBalances[pos.user] += payout;
                totalUserBalances += payout;
            }

            emit PositionClosed(positionId, pos.thesisId, pos.user, payout);
        }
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

    function userBalanceOf(address user) external view returns (uint256) {
        return _userBalances[user];
    }

    function positionCount() external view returns (uint256) {
        return nextPositionId - 1;
    }

    function availableReserve() public view returns (uint256) {
        uint256 held = usdc.balanceOf(address(this));
        return held > totalUserBalances ? held - totalUserBalances : 0;
    }

    function reserveBalance() external view returns (uint256) {
        return availableReserve();
    }

    function totalUsdcHeld() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function _validateBets(BetInput[] calldata bets) private pure returns (uint256 totalCollateral) {
        uint256 count = bets.length;
        if (count == 0) revert EmptyBets();

        for (uint256 i = 0; i < count; ++i) {
            BetInput calldata bet = bets[i];
            if (bet.collateralAmount == 0) revert ZeroAmount();
            if (bet.entryPriceBps < MIN_PRICE_BPS || bet.entryPriceBps > MAX_PRICE_BPS) {
                revert InvalidPriceBps(bet.entryPriceBps);
            }
            if (bytes(bet.question).length == 0) revert EmptyQuestion();
            totalCollateral += bet.collateralAmount;
        }
    }

    function _createPositions(
        bytes32 thesisId,
        address user,
        BetInput[] calldata bets
    ) private returns (uint256[] memory positionIds) {
        uint256 count = bets.length;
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

    function _positionsByIds(uint256[] storage ids) private view returns (Position[] memory result) {
        uint256 len = ids.length;
        result = new Position[](len);
        for (uint256 i = 0; i < len; ++i) {
            result[i] = _positions[ids[i]];
        }
    }
}
