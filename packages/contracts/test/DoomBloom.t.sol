// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {DoomBloomDepositGateway} from "../src/DoomBloomDepositGateway.sol";
import {DoomBloomMarketSim} from "../src/DoomBloomMarketSim.sol";

contract TestWETH is ERC20 {
    constructor() ERC20("Wrapped Ether", "WETH") {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract TestUSDC is ERC20, ERC20Permit {
    constructor() ERC20("USDC", "USDC") ERC20Permit("USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract DoomBloomTest is Test {
    TestWETH internal weth;
    TestUSDC internal usdc;
    TestUSDC internal otherToken;
    DoomBloomDepositGateway internal gateway;
    DoomBloomMarketSim internal sim;

    address internal owner = makeAddr("owner");
    address internal bloxchain = makeAddr("bloxchain");
    address internal warden = makeAddr("warden");
    uint256 internal userPk = 0xA11CE;
    address internal user;
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        user = vm.addr(userPk);
        weth = new TestWETH();
        usdc = new TestUSDC();
        otherToken = new TestUSDC();

        gateway = new DoomBloomDepositGateway(owner, address(weth), address(usdc), bloxchain);
        sim = new DoomBloomMarketSim(owner, address(usdc), bloxchain, warden);

        vm.deal(user, 10 ether);
        usdc.mint(user, 1_000e6);
        weth.mint(user, 5 ether);
        otherToken.mint(user, 500e6);
        usdc.mint(bloxchain, 1_000e6);
        usdc.mint(owner, 500e6);
    }

    function testWalletDepositsAndSupportedTokenRegistry() public {
        vm.startPrank(user);
        bytes32 d1 = gateway.depositNative{value: 1 ether}();
        weth.approve(address(gateway), 2 ether);
        bytes32 d2 = gateway.depositToken(address(weth), 2 ether);
        usdc.approve(address(gateway), 150e6);
        bytes32 d3 = gateway.depositToken(address(usdc), 150e6);
        vm.stopPrank();

        assertTrue(d1 != d2 && d2 != d3);
        assertEq(weth.balanceOf(bloxchain), 3 ether);
        assertEq(usdc.balanceOf(bloxchain), 1_150e6);
        assertEq(gateway.depositNonce(), 3);

        vm.prank(user);
        vm.expectRevert(
            abi.encodeWithSelector(
                DoomBloomDepositGateway.UnsupportedToken.selector,
                address(otherToken)
            )
        );
        gateway.depositToken(address(otherToken), 10e6);

        vm.prank(owner);
        gateway.setSupportedToken(address(otherToken), true);

        vm.startPrank(user);
        otherToken.approve(address(gateway), 25e6);
        bytes32 d4 = gateway.depositToken(address(otherToken), 25e6);
        vm.stopPrank();

        assertTrue(d4 != bytes32(0));
        assertEq(otherToken.balanceOf(bloxchain), 25e6);
    }

    function testWalletDepositUsdcWithPermit() public {
        uint256 amount = 120e6;
        uint256 deadline = block.timestamp + 1 hours;
        uint256 nonce = usdc.nonces(user);

        bytes32 permitTypehash = keccak256(
            "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"
        );
        bytes32 structHash = keccak256(
            abi.encode(permitTypehash, user, address(gateway), amount, nonce, deadline)
        );
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash)
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(userPk, digest);

        uint256 bloxBefore = usdc.balanceOf(bloxchain);
        vm.prank(user);
        bytes32 depositId = gateway.depositTokenWithPermit(
            address(usdc),
            amount,
            deadline,
            v,
            r,
            s
        );

        assertTrue(depositId != bytes32(0));
        assertEq(usdc.balanceOf(bloxchain), bloxBefore + amount);
    }

    function testCreditBalanceBetFromBalanceSettleAndWithdraw() public {
        // Seed 100 USDC reserve
        vm.startPrank(owner);
        usdc.approve(address(sim), 100e6);
        sim.fundReserve(100e6);
        vm.stopPrank();

        bytes32 depositId = keccak256("dep-1");
        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 50e6);
        sim.creditUserBalance(user, depositId, 50e6);

        // Replay of same depositId must revert
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.DepositAlreadyCredited.selector, depositId)
        );
        sim.creditUserBalance(user, depositId, 50e6);
        vm.stopPrank();

        assertEq(sim.userBalanceOf(user), 50e6);
        assertEq(sim.totalUserBalances(), 50e6);
        assertEq(sim.availableReserve(), 100e6);

        // Place 25 USDC basket bet directly from user balance
        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](2);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-1"),
            question: "Approval below 40%?",
            isYes: true,
            entryPriceBps: 2500, // 10 USDC -> 40 shares
            collateralAmount: 10e6
        });
        bets[1] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-2"),
            question: "Passes major bill?",
            isYes: false,
            entryPriceBps: 5000, // 15 USDC -> 30 shares
            collateralAmount: 15e6
        });

        vm.prank(bloxchain);
        uint256[] memory ids = sim.openPositionsFromBalance(keccak256("thesis-bal"), user, bets);
        assertEq(ids.length, 2);
        assertEq(sim.userBalanceOf(user), 25e6); // 50 - 25 = 25 USDC unused deposit left
        assertEq(sim.availableReserve(), 125e6); // 100 reserve + 25 staked collateral

        // Settle #1 as WON -> credits 40 USDC to userBalanceOf(user)
        vm.prank(warden);
        sim.settlePosition(1, true);
        assertEq(sim.userBalanceOf(user), 65e6); // 25 unused + 40 won
        assertEq(sim.availableReserve(), 85e6);

        // Settle #2 as LOST -> 0 added
        vm.prank(warden);
        sim.settlePosition(2, true);
        assertEq(sim.userBalanceOf(user), 65e6);

        // Owner cannot withdraw user balances via withdrawReserve
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                DoomBloomMarketSim.InsufficientAvailableReserve.selector,
                85e6,
                90e6
            )
        );
        sim.withdrawReserve(owner, 90e6);

        // User withdraws 60 USDC (both unused principal + winnings)
        uint256 userWalletBefore = usdc.balanceOf(user);
        vm.prank(user);
        sim.withdraw(60e6);

        assertEq(usdc.balanceOf(user), userWalletBefore + 60e6);
        assertEq(sim.userBalanceOf(user), 5e6);
        assertEq(sim.totalUserBalances(), 5e6);
        assertEq(sim.availableReserve(), 85e6);
    }

    function testDepositNativeWrapsToWethAndForwardsToBloxchain() public {
        vm.startPrank(user);
        bytes32 thesisId1 = gateway.depositNativeForThesis{value: 1 ether}("Trump", true);
        bytes32 thesisId2 = gateway.depositNativeForThesis{value: 0.5 ether}("Trump", true);
        vm.stopPrank();

        assertTrue(thesisId1 != thesisId2, "consecutive thesisIds must be unique");
        assertEq(weth.balanceOf(bloxchain), 1.5 ether);
        assertEq(address(gateway).balance, 0);
        assertEq(gateway.thesisNonce(), 2);
    }

    function testDepositTokenAcceptsWethAndUsdc() public {
        uint256 bloxUsdcBefore = usdc.balanceOf(bloxchain);

        vm.startPrank(user);
        weth.approve(address(gateway), 2 ether);
        usdc.approve(address(gateway), 250e6);

        bytes32 idWeth = gateway.depositTokenForThesis(address(weth), 2 ether, "NVIDIA", false);
        bytes32 idUsdc = gateway.depositTokenForThesis(address(usdc), 250e6, "Fed Rates", true);
        vm.stopPrank();

        assertTrue(idWeth != bytes32(0) && idUsdc != bytes32(0));
        assertEq(weth.balanceOf(bloxchain), 2 ether);
        assertEq(usdc.balanceOf(bloxchain), bloxUsdcBefore + 250e6);
    }

    function testDepositRevertsOnInvalidInputs() public {
        vm.startPrank(user);
        vm.expectRevert(DoomBloomDepositGateway.ZeroAmount.selector);
        gateway.depositNativeForThesis{value: 0}("AI", false);

        vm.expectRevert(DoomBloomDepositGateway.EmptyTopic.selector);
        gateway.depositNativeForThesis{value: 1 ether}("", false);

        vm.expectRevert(
            abi.encodeWithSelector(
                DoomBloomDepositGateway.UnsupportedToken.selector,
                address(otherToken)
            )
        );
        gateway.depositTokenForThesis(address(otherToken), 10e6, "AI", true);

        vm.expectRevert(DoomBloomDepositGateway.DirectEthNotAccepted.selector);
        (bool ok, ) = address(gateway).call{value: 0.1 ether}("");
        ok;
        vm.stopPrank();

        DoomBloomDepositGateway unsetGateway = new DoomBloomDepositGateway(
            owner,
            address(weth),
            address(usdc),
            address(0)
        );
        vm.prank(user);
        vm.expectRevert(DoomBloomDepositGateway.BloxchainAccountNotSet.selector);
        unsetGateway.depositNativeForThesis{value: 0.1 ether}("AI", true);
    }

    function testSetBloxchainAccountOnlyOwner() public {
        address nextBlox = makeAddr("nextBlox");
        vm.prank(attacker);
        vm.expectRevert();
        gateway.setBloxchainAccount(nextBlox);

        vm.prank(owner);
        gateway.setBloxchainAccount(nextBlox);
        assertEq(gateway.bloxchainAccount(), nextBlox);
    }

    function testOpenAndSettleWinningAndLosingPositions() public {
        vm.startPrank(owner);
        usdc.approve(address(sim), 100e6);
        sim.fundReserve(100e6);
        vm.stopPrank();

        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](2);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-1"),
            question: "Approval below 40%?",
            isYes: true,
            entryPriceBps: 2500,
            collateralAmount: 10e6
        });
        bets[1] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-2"),
            question: "Passes major bill?",
            isYes: false,
            entryPriceBps: 5000,
            collateralAmount: 15e6
        });

        bytes32 thesisId = keccak256("thesis-1");
        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 25e6);
        uint256[] memory ids = sim.openPositions(thesisId, user, bets);
        vm.stopPrank();

        assertEq(ids.length, 2);
        assertEq(sim.positionCount(), 2);
        assertEq(sim.reserveBalance(), 125e6);

        // Settle #1 via bloxchain as YES -> WON (40 USDC credited to user balance)
        vm.prank(bloxchain);
        sim.settlePosition(1, true);
        assertEq(sim.userBalanceOf(user), 40e6);

        // Settle #2 via warden as YES -> user bet NO, so LOST
        vm.prank(warden);
        sim.settlePosition(2, true);
        assertEq(sim.userBalanceOf(user), 40e6);

        // User withdraws winnings
        uint256 userBalBefore = usdc.balanceOf(user);
        vm.prank(user);
        sim.withdraw(40e6);
        assertEq(usdc.balanceOf(user), userBalBefore + 40e6);
    }

    function testSettleCapsPayoutAtAvailableReserve() public {
        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](1);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-cap"),
            question: "Extreme tail event?",
            isYes: true,
            entryPriceBps: 500,
            collateralAmount: 10e6
        });

        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 10e6);
        sim.openPositions(keccak256("thesis-cap"), user, bets);
        vm.stopPrank();

        vm.prank(warden);
        sim.settlePosition(1, true);
        assertEq(sim.userBalanceOf(user), 10e6);
        assertEq(sim.reserveBalance(), 0);
    }

    function testAccessControlAndValidationReverts() public {
        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](1);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("c1"),
            question: "Q1?",
            isYes: true,
            entryPriceBps: 5000,
            collateralAmount: 10e6
        });

        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.UnauthorizedCaller.selector, attacker)
        );
        sim.openPositions(keccak256("t1"), user, bets);

        bets[0].entryPriceBps = 50;
        vm.prank(bloxchain);
        vm.expectRevert(abi.encodeWithSelector(DoomBloomMarketSim.InvalidPriceBps.selector, 50));
        sim.openPositions(keccak256("t1"), user, bets);

        bets[0].entryPriceBps = 5000;
        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 10e6);
        sim.openPositions(keccak256("t1"), user, bets);
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.UnauthorizedCaller.selector, attacker)
        );
        sim.settlePosition(1, true);

        vm.prank(warden);
        sim.settlePosition(1, false);

        vm.prank(warden);
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.PositionAlreadySettled.selector, 1)
        );
        sim.settlePosition(1, true);

        vm.prank(attacker);
        vm.expectRevert();
        sim.withdrawReserve(attacker, 1e6);

        vm.prank(owner);
        sim.withdrawReserve(owner, 10e6);
        assertEq(sim.reserveBalance(), 0);
    }

    function testClosePositionsEarlyCreditsUserBalanceAndCapsAtSharesAndReserve() public {
        vm.startPrank(owner);
        usdc.approve(address(sim), 100e6);
        sim.fundReserve(100e6);
        vm.stopPrank();

        bytes32 depositId = keccak256("dep-close");
        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 40e6);
        sim.creditUserBalance(user, depositId, 40e6);
        vm.stopPrank();

        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](2);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-close-1"),
            question: "Market A?",
            isYes: true,
            entryPriceBps: 5000, // 10 USDC -> 20 shares
            collateralAmount: 10e6
        });
        bets[1] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-close-2"),
            question: "Market B?",
            isYes: false,
            entryPriceBps: 5000, // 15 USDC -> 30 shares
            collateralAmount: 15e6
        });

        vm.prank(bloxchain);
        uint256[] memory ids = sim.openPositionsFromBalance(keccak256("thesis-close"), user, bets);
        assertEq(sim.userBalanceOf(user), 15e6);
        assertEq(sim.availableReserve(), 125e6);

        uint256[] memory closePayouts = new uint256[](2);
        closePayouts[0] = 25e6; // exceeds 20 shares -> capped to 20e6
        closePayouts[1] = 11e6; // loss/gain mark-to-market -> 11e6

        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.UnauthorizedCaller.selector, attacker)
        );
        sim.closePositions(ids, closePayouts);

        vm.prank(warden);
        sim.closePositions(ids, closePayouts);

        DoomBloomMarketSim.Position memory p1 = sim.getPosition(ids[0]);
        DoomBloomMarketSim.Position memory p2 = sim.getPosition(ids[1]);
        assertEq(uint8(p1.status), uint8(DoomBloomMarketSim.PositionStatus.CLOSED));
        assertEq(uint8(p2.status), uint8(DoomBloomMarketSim.PositionStatus.CLOSED));
        assertEq(p1.payoutAmount, 20e6);
        assertEq(p2.payoutAmount, 11e6);
        assertEq(sim.userBalanceOf(user), 46e6); // 15 + 20 + 11
        assertEq(sim.availableReserve(), 94e6); // 125 - 31

        vm.prank(warden);
        vm.expectRevert(
            abi.encodeWithSelector(DoomBloomMarketSim.PositionAlreadySettled.selector, ids[0])
        );
        sim.closePositions(ids, closePayouts);

        uint256 userUsdcBefore = usdc.balanceOf(user);
        vm.prank(user);
        sim.withdraw(46e6);
        assertEq(usdc.balanceOf(user), userUsdcBefore + 46e6);
        assertEq(sim.userBalanceOf(user), 0);
    }
}
