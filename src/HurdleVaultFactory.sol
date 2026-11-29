// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {HurdleVault} from "./HurdleVault.sol";

/// Deploys HurdleVaults only on pools whose hook is the canonical HurdleHook, so the vault's oracle
/// (the pool's hook) is pinned onchain: a depositor checks `isVault(vault)` instead of the hook by hand.
///
/// The vault's creation code lives in a separate data contract (`vaultCode`, deployed once with
/// `HurdleVaultCode.deploy()`, immutable here) instead of being embedded in this factory: the vault with native-ETH
/// support is too close to the EIP-170 limit to be embedded in a second contract. Anyone can compare
/// `vaultCode.code` with the published vault creation bytecode.
contract HurdleVaultFactory {
    IPoolManager public immutable manager;
    address public immutable hook;
    address public immutable vaultCode;
    mapping(address => bool) public isVault;

    event VaultCreated(address indexed vault, address indexed curator, bytes32 indexed poolId);

    error WrongHook();
    error CreateFailed();

    constructor(IPoolManager _manager, address _hook, address _vaultCode) {
        manager = _manager;
        hook = _hook;
        vaultCode = _vaultCode;
    }

    /// The caller becomes the vault's curator.
    function create(PoolKey calldata key, uint16 carryBps, uint16 minBondBps, int24 maxTickDeviation, uint32 epochSeconds)
        external
        returns (HurdleVault vault)
    {
        if (address(key.hooks) != hook) revert WrongHook();
        bytes memory init = bytes.concat(
            vaultCode.code, abi.encode(manager, key, msg.sender, carryBps, minBondBps, maxTickDeviation, epochSeconds)
        );
        address v;
        assembly ("memory-safe") {
            v := create(0, add(init, 0x20), mload(init))
        }
        if (v == address(0)) revert CreateFailed();
        vault = HurdleVault(payable(v));
        isVault[v] = true;
        emit VaultCreated(v, msg.sender, keccak256(abi.encode(key)));
    }
}
