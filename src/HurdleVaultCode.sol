// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {HurdleVault} from "./HurdleVault.sol";

/// Publishes HurdleVault's creation code as the runtime code of a data contract (never executed), for
/// HurdleVaultFactory to read. Used by deploy scripts and tests; the factory does not import the vault's
/// bytecode itself, which keeps its runtime far below the EIP-170 limit.
library HurdleVaultCode {
    function deploy() internal returns (address holder) {
        bytes memory code = type(HurdleVault).creationCode;
        // 61 <len16> 80 60 0c 60 00 39 60 00 f3 : copy `len` bytes of the appended code to memory and return them.
        bytes memory init = abi.encodePacked(hex"61", uint16(code.length), hex"80600c6000396000f3", code);
        assembly ("memory-safe") {
            holder := create(0, add(init, 0x20), mload(init))
        }
        require(holder != address(0), "CODE");
    }
}
