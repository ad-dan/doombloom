// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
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

contract TestUSDC is ERC20 {
    constructor() ERC20("USDC", "USDC") {}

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
    address internal user = makeAddr("user");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        weth = new TestWETH();
        usdc = new TestUSDC();
        otherToken = new TestUSDC();

        gateway = new DoomBloomDepositGateway(owner, address(weth), address(usdc), bloxchain);
        sim = new DoomBloomMarketSim(owner, address(usdc), bloxchain, warden);

        vm.deal(user, 10 ether);
        usdc.mint(user, 1_000e6);
        weth.mint(user, 5 ether);
        usdc.mint(bloxchain, 1_000e6);
        usdc.mint(owner, 500e6);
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
        // Owner seeds 100 USDC payout reserve
        vm.startPrank(owner);
        usdc.approve(address(sim), 100e6);
        sim.fundReserve(100e6);
        vm.stopPrank();

        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](2);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-1"),
            question: "Approval below 40%?",
            isYes: true,
            entryPriceBps: 2500, // 0.25 -> 10 USDC buys 40 shares (40 USDC payout if YES)
            collateralAmount: 10e6
        });
        bets[1] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-2"),
            question: "Passes major bill?",
            isYes: false,
            entryPriceBps: 5000, // 0.50 -> 15 USDC buys 30 shares
            collateralAmount: 15e6
        });

        bytes32 thesisId = keccak256("thesis-1");
        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 25e6);
        uint256[] memory ids = sim.openPositions(thesisId, user, bets);
        vm.stopPrank();

        assertEq(ids.length, 2);
        assertEq(ids[0], 1);
        assertEq(ids[1], 2);
        assertEq(sim.positionCount(), 2);
        assertEq(sim.reserveBalance(), 125e6);

        DoomBloomMarketSim.Position[] memory userPositions = sim.getUserPositions(user);
        assertEq(userPositions.length, 2);
        assertEq(userPositions[0].shares, 40e6);
        assertEq(userPositions[1].shares, 30e6);

        // Settle #1 via bloxchain as YES -> WON (user wins 40 USDC)
        uint256 userBalBefore = usdc.balanceOf(user);
        vm.prank(bloxchain);
        sim.settlePosition(1, true);
        assertEq(usdc.balanceOf(user), userBalBefore + 40e6);

        // Settle #2 via warden as YES -> user bet NO, so LOST
        vm.prank(warden);
        sim.settlePosition(2, true);

        DoomBloomMarketSim.Position[] memory thesisPositions = sim.getThesisPositions(thesisId);
        assertEq(uint8(thesisPositions[0].status), uint8(DoomBloomMarketSim.PositionStatus.WON));
        assertEq(thesisPositions[0].payoutAmount, 40e6);
        assertEq(uint8(thesisPositions[1].status), uint8(DoomBloomMarketSim.PositionStatus.LOST));
        assertEq(thesisPositions[1].payoutAmount, 0);
    }

    function testSettleCapsPayoutAtAvailableReserve() public {
        DoomBloomMarketSim.BetInput[] memory bets = new DoomBloomMarketSim.BetInput[](1);
        bets[0] = DoomBloomMarketSim.BetInput({
            conditionId: keccak256("cond-cap"),
            question: "Extreme tail event?",
            isYes: true,
            entryPriceBps: 500, // 5% -> 10 USDC buys 200 shares
            collateralAmount: 10e6
        });

        vm.startPrank(bloxchain);
        usdc.approve(address(sim), 10e6);
        sim.openPositions(keccak256("thesis-cap"), user, bets);
        vm.stopPrank();

        // Only 10 USDC in reserve (from collateral), so payout caps cleanly at 10 USDC
        uint256 userBefore = usdc.balanceOf(user);
        vm.prank(warden);
        sim.settlePosition(1, true);
        assertEq(usdc.balanceOf(user), userBefore + 10e6);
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
}
