// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {ParHistory} from "../src/ParHistory.sol";

/// @notice Deploys the standalone ParHistory oracle (no dependency on any vault or hook state): 10 min between
///         checkpoints, 1008 kept per pool (one week). Env: PRIVATE_KEY. The pools are registered by their first poke.
contract DeployParHistory is Script {
    function run() external {
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        ParHistory ph = new ParHistory(600, 1008);
        vm.stopBroadcast();
        console2.log("ParHistory", address(ph));
    }
}
