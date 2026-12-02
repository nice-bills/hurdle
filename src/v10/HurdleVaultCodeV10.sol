// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {HurdleVaultV10} from "./HurdleVaultV10.sol";

/// Publishes HurdleVaultV10's creation code as the runtime code of two data contracts (see HurdleVaultCode).
library HurdleVaultCodeV10 {
    function deploy() internal returns (address code0, address code1) {
        bytes memory code = type(HurdleVaultV10).creationCode;
        uint256 half = code.length / 2;
        code0 = _holder(code, 0, half);
        code1 = _holder(code, half, code.length - half);
    }

    function _holder(bytes memory code, uint256 offset, uint256 len) private returns (address holder) {
        bytes memory part = new bytes(len);
        for (uint256 i; i < len; ++i) part[i] = code[offset + i];
        bytes memory init = abi.encodePacked(hex"61", uint16(len), hex"80600c6000396000f3", part);
        assembly ("memory-safe") {
            holder := create(0, add(init, 0x20), mload(init))
        }
        require(holder != address(0), "CODE");
    }
}
