// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {HurdleVault} from "./HurdleVault.sol";

/// Publishes HurdleVault's creation code as the runtime code of two data contracts (never executed; the
/// code is over one contract's EIP-170 limit), for HurdleVaultFactory to read. Used by deploy scripts and
/// tests; the factory does not import the vault's bytecode itself, which keeps its runtime tiny.
library HurdleVaultCode {
    function deploy() internal returns (address code0, address code1) {
        bytes memory code = type(HurdleVault).creationCode;
        uint256 half = code.length / 2;
        code0 = _holder(code, 0, half);
        code1 = _holder(code, half, code.length - half);
    }

    function _holder(bytes memory code, uint256 offset, uint256 len) private returns (address holder) {
        bytes memory part = new bytes(len);
        for (uint256 i; i < len; ++i) part[i] = code[offset + i];
        // 61 <len16> 80 60 0c 60 00 39 60 00 f3 : copy `len` bytes of the appended code to memory and return them.
        bytes memory init = abi.encodePacked(hex"61", uint16(len), hex"80600c6000396000f3", part);
        assembly ("memory-safe") {
            holder := create(0, add(init, 0x20), mload(init))
        }
        require(holder != address(0), "CODE");
    }
}
