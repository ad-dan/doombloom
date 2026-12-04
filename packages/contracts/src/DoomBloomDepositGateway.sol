// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IWETH is IERC20 {
    function deposit() external payable;
}

/**
 * @title DoomBloomDepositGateway
 * @notice Entry point for user thesis deposits into the shared Bloxchain Governed Account.
 * @dev Wraps native Sepolia ETH to WETH or forwards WETH/USDC directly to `bloxchainAccount`.
 */
contract DoomBloomDepositGateway is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IWETH public immutable weth;
    IERC20 public immutable usdc;
    address public bloxchainAccount;
    uint256 public thesisNonce;

    error ZeroAddress();
    error ZeroAmount();
    error EmptyTopic();
    error UnsupportedToken(address token);
    error BloxchainAccountNotSet();
    error DirectEthNotAccepted();

    event BloxchainAccountUpdated(address indexed previousAccount, address indexed newAccount);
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
        if (_bloxchainAccount != address(0)) {
            bloxchainAccount = _bloxchainAccount;
            emit BloxchainAccountUpdated(address(0), _bloxchainAccount);
        }
    }

    receive() external payable {
        revert DirectEthNotAccepted();
    }

    /**
     * @notice Sets or updates the shared Bloxchain Governed Account that custodies deposits.
     */
    function setBloxchainAccount(address newAccount) external onlyOwner {
        if (newAccount == address(0)) revert ZeroAddress();
        address prev = bloxchainAccount;
        bloxchainAccount = newAccount;
        emit BloxchainAccountUpdated(prev, newAccount);
    }

    /**
     * @notice Wraps native ETH into WETH, forwards it to `bloxchainAccount`, and emits `ThesisDeposited`.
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
     * @notice Transfers approved WETH or USDC to `bloxchainAccount` and emits `ThesisDeposited`.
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

    function _requireValidThesisDeposit(string calldata topic) private view returns (address target) {
        if (bytes(topic).length == 0) revert EmptyTopic();
        target = bloxchainAccount;
        if (target == address(0)) revert BloxchainAccountNotSet();
    }

    function _nextThesisId(
        address user,
        string calldata topic,
        bool isDoom
    ) private returns (bytes32) {
        return keccak256(abi.encode(user, block.chainid, thesisNonce++, topic, isDoom));
    }
}
