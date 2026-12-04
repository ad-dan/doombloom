// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IWETH is IERC20 {
    function deposit() external payable;
}

/**
 * @title DoomBloomDepositGateway
 * @notice Entry point for user wallet deposits (and legacy thesis deposits) into the shared Bloxchain Governed Account.
 * @dev Wraps native Sepolia ETH to WETH or forwards supported ERC-20 tokens (including EIP-2612 permit) to `bloxchainAccount`.
 */
contract DoomBloomDepositGateway is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IWETH public immutable weth;
    IERC20 public immutable usdc;
    address public bloxchainAccount;
    uint256 public thesisNonce;
    uint256 public depositNonce;

    mapping(address => bool) public supportedTokens;

    error ZeroAddress();
    error ZeroAmount();
    error EmptyTopic();
    error UnsupportedToken(address token);
    error BloxchainAccountNotSet();
    error DirectEthNotAccepted();

    event BloxchainAccountUpdated(address indexed previousAccount, address indexed newAccount);
    event SupportedTokenUpdated(address indexed token, bool supported);
    event WalletDeposited(
        bytes32 indexed depositId,
        address indexed user,
        address indexed token,
        uint256 amount
    );
    event ThesisDeposited(
        bytes32 indexed thesisId,
        address indexed user,
        string topic,
        bool isDoom,
        address indexed token,
        uint256 amount
    );

    constructor(
        address initialOwner,
        address _weth,
        address _usdc,
        address _bloxchainAccount
    ) Ownable(initialOwner) {
        if (_weth == address(0) || _usdc == address(0)) revert ZeroAddress();
        weth = IWETH(_weth);
        usdc = IERC20(_usdc);

        supportedTokens[_weth] = true;
        emit SupportedTokenUpdated(_weth, true);
        supportedTokens[_usdc] = true;
        emit SupportedTokenUpdated(_usdc, true);

        if (_bloxchainAccount != address(0)) {
            bloxchainAccount = _bloxchainAccount;
            emit BloxchainAccountUpdated(address(0), _bloxchainAccount);
        }
    }

    receive() external payable {
        revert DirectEthNotAccepted();
    }

    /**
     * @notice Sets or updates the shared Bloxchain Governed Account that custodies incoming swaps/deposits.
     */
    function setBloxchainAccount(address newAccount) external onlyOwner {
        if (newAccount == address(0)) revert ZeroAddress();
        address prev = bloxchainAccount;
        bloxchainAccount = newAccount;
        emit BloxchainAccountUpdated(prev, newAccount);
    }

    /**
     * @notice Enables or disables an ERC-20 token for Wallet deposits.
     */
    function setSupportedToken(address token, bool supported) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        supportedTokens[token] = supported;
        emit SupportedTokenUpdated(token, supported);
    }

    /**
     * @notice Wraps native ETH into WETH, forwards it to `bloxchainAccount`, and emits `WalletDeposited`.
     */
    function depositNative() external payable nonReentrant returns (bytes32 depositId) {
        if (msg.value == 0) revert ZeroAmount();
        address target = _requireBloxchainAccount();

        weth.deposit{value: msg.value}();
        IERC20(address(weth)).safeTransfer(target, msg.value);

        depositId = _nextDepositId(msg.sender, address(weth), msg.value);
        emit WalletDeposited(depositId, msg.sender, address(weth), msg.value);
    }

    /**
     * @notice Transfers an approved supported ERC-20 token to `bloxchainAccount` and emits `WalletDeposited`.
     */
    function depositToken(
        address token,
        uint256 amount
    ) external nonReentrant returns (bytes32 depositId) {
        if (amount == 0) revert ZeroAmount();
        if (!supportedTokens[token]) revert UnsupportedToken(token);
        address target = _requireBloxchainAccount();

        IERC20(token).safeTransferFrom(msg.sender, target, amount);

        depositId = _nextDepositId(msg.sender, token, amount);
        emit WalletDeposited(depositId, msg.sender, token, amount);
    }

    /**
     * @notice Deposits a supported EIP-2612 token (e.g. USDC) using an off-chain permit signature in one transaction.
     */
    function depositTokenWithPermit(
        address token,
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (bytes32 depositId) {
        if (amount == 0) revert ZeroAmount();
        if (!supportedTokens[token]) revert UnsupportedToken(token);
        address target = _requireBloxchainAccount();

        try IERC20Permit(token).permit(msg.sender, address(this), amount, deadline, v, r, s) {} catch {}
        IERC20(token).safeTransferFrom(msg.sender, target, amount);

        depositId = _nextDepositId(msg.sender, token, amount);
        emit WalletDeposited(depositId, msg.sender, token, amount);
    }

    /**
     * @notice Legacy: Wraps native ETH into WETH, forwards it to `bloxchainAccount`, and emits `ThesisDeposited`.
     */
    function depositNativeForThesis(
        string calldata topic,
        bool isDoom
    ) external payable nonReentrant returns (bytes32 thesisId) {
        if (msg.value == 0) revert ZeroAmount();
        address target = _requireValidThesisDeposit(topic);

        weth.deposit{value: msg.value}();
        IERC20(address(weth)).safeTransfer(target, msg.value);

        thesisId = _nextThesisId(msg.sender, topic, isDoom);
        emit ThesisDeposited(thesisId, msg.sender, topic, isDoom, address(weth), msg.value);
    }

    /**
     * @notice Legacy: Transfers approved WETH or USDC to `bloxchainAccount` and emits `ThesisDeposited`.
     */
    function depositTokenForThesis(
        address token,
        uint256 amount,
        string calldata topic,
        bool isDoom
    ) external nonReentrant returns (bytes32 thesisId) {
        if (amount == 0) revert ZeroAmount();
        if (token != address(weth) && token != address(usdc)) revert UnsupportedToken(token);
        address target = _requireValidThesisDeposit(topic);

        IERC20(token).safeTransferFrom(msg.sender, target, amount);

        thesisId = _nextThesisId(msg.sender, topic, isDoom);
        emit ThesisDeposited(thesisId, msg.sender, topic, isDoom, token, amount);
    }

    function _requireBloxchainAccount() private view returns (address target) {
        target = bloxchainAccount;
        if (target == address(0)) revert BloxchainAccountNotSet();
    }

    function _requireValidThesisDeposit(string calldata topic) private view returns (address target) {
        if (bytes(topic).length == 0) revert EmptyTopic();
        target = _requireBloxchainAccount();
    }

    function _nextDepositId(
        address user,
        address token,
        uint256 amount
    ) private returns (bytes32) {
        return keccak256(abi.encode(user, block.chainid, depositNonce++, token, amount));
    }

    function _nextThesisId(
        address user,
        string calldata topic,
        bool isDoom
    ) private returns (bytes32) {
        return keccak256(abi.encode(user, block.chainid, thesisNonce++, topic, isDoom));
    }
}
