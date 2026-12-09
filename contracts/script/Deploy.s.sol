// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HoldfastEscrow} from "../src/HoldfastEscrow.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys HoldfastEscrow (no constructor owner, nothing to configure).
///   - Aevum testnet (44005) and `make fork` (440050): uses the real tUSD8.
///   - `make anvil` (31337) only: deploys MockUSD8 first and mints 1,000 to the deployer.
///   Aevum: `pnpm deploy:aevum` (wraps `forge script --legacy --account <keystore>` and writes evidence/deploy.json).
contract Deploy is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;

    function run() external returns (HoldfastEscrow escrow, address token) {
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == ANVIL_CHAIN, "tUSD8 not found on this chain (Aevum testnet is 44005).");
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 1_000e6);
            token = address(mock);
        }
        escrow = new HoldfastEscrow(IERC20(token));
        vm.stopBroadcast();

        console.log("chainId ", block.chainid);
        console.log("token   ", token);
        console.log("escrow  ", address(escrow));
        console.log("block   ", block.number);
    }
}
