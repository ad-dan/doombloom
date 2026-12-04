// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DoomBloomDepositGateway} from "../src/DoomBloomDepositGateway.sol";
import {DoomBloomMarketSim} from "../src/DoomBloomMarketSim.sol";

/**
 * @title Deploy
 * @notice Deploys DoomBloomDepositGateway and DoomBloomMarketSim to Ethereum Sepolia.
 */
contract Deploy is Script {
    address internal constant SEPOLIA_WETH = 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14;
    address internal constant SEPOLIA_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
    address internal constant DEFAULT_WARDEN = 0x3D4e834249Cf173cCb4162baACF70824cDd41560;

    function run()
        external
        returns (DoomBloomDepositGateway gateway, DoomBloomMarketSim marketSim)
    {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address bloxchainAccount = vm.envOr("BLOXCHAIN_ACCOUNT_ADDRESS", address(0));
        address warden = vm.envOr("WARDEN_ADDRESS", DEFAULT_WARDEN);

        vm.startBroadcast(deployerKey);

        gateway = new DoomBloomDepositGateway(
            deployer,
            SEPOLIA_WETH,
            SEPOLIA_USDC,
            bloxchainAccount
        );
        marketSim = new DoomBloomMarketSim(
            deployer,
            SEPOLIA_USDC,
            bloxchainAccount,
            warden
        );

        vm.stopBroadcast();

        console2.log("Deployer:", deployer);
        console2.log("Warden:", warden);
        console2.log("DoomBloomDepositGateway:", address(gateway));
        console2.log("DoomBloomMarketSim:", address(marketSim));
    }
}
