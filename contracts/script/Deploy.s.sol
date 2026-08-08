// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {DarkWaters} from "../src/DarkWaters.sol";

contract Deploy is Script {
    function run() external returns (DarkWaters dw) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");

        vm.startBroadcast(deployerKey);
        dw = new DarkWaters();
        vm.stopBroadcast();

        console.log("DarkWaters deployed to:", address(dw));
    }
}
