// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {HurdleVaultV10} from "./HurdleVaultV10.sol";

/// Deploys HurdleVaults only on pools whose hook is on the factory's allowlist of oracle hooks (HurdleHook, or any
/// hook that inherits HurdleOracle), so the vault's oracle (the pool's hook) is pinned onchain: a depositor checks
/// `isVault(vault)` instead of the hook by hand. The allowlist is fixed in the constructor (no owner, no setter).
///
/// The vault's creation code lives in two separate data contracts (`vaultCode0/1`, deployed once with
/// `HurdleVaultCode.deploy()`, immutable here) instead of being embedded in this factory: the vault with native-ETH
/// support is too close to the EIP-170 limit to be embedded in a second contract. Anyone can compare
/// `vaultCode0.code ++ vaultCode1.code` with the published vault creation bytecode.
contract HurdleVaultFactoryV10 {
    IPoolManager public immutable manager;
    /// The first allowlisted hook (the canonical HurdleHook), kept for integrators that read a single hook.
    address public immutable hook;
    mapping(address => bool) public isOracleHook;
    /// The vault's creation code, in two data contracts (it exceeds one contract's 24,576 bytes): code0 ++ code1.
    address public immutable vaultCode0;
    address public immutable vaultCode1;
    /// keccak256(vaultCode0.code ++ vaultCode1.code), checked in the constructor: the code a deploy script
    /// publishes next to the build hash, so `isVault` implies the audited HurdleVault bytecode.
    bytes32 public immutable vaultCodeHash;
    mapping(address => bool) public isVault;

    event VaultCreated(address indexed vault, address indexed curator, bytes32 indexed poolId);

    error WrongHook();
    error CreateFailed();

    constructor(IPoolManager _manager, address[] memory hooks, address _vaultCode0, address _vaultCode1, bytes32 _vaultCodeHash) {
        manager = _manager;
        require(hooks.length > 0, "HOOKS");
        hook = hooks[0];
        for (uint256 i; i < hooks.length; ++i) isOracleHook[hooks[i]] = true;
        require(keccak256(bytes.concat(_vaultCode0.code, _vaultCode1.code)) == _vaultCodeHash, "CODEHASH");
        vaultCodeHash = _vaultCodeHash;
        vaultCode0 = _vaultCode0;
        vaultCode1 = _vaultCode1;
    }

    /// The caller becomes the vault's curator.
    function create(PoolKey calldata key, uint16 carryBps, uint16 minBondBps, int24 maxTickDeviation, uint32 epochSeconds, uint16 premiumBps)
        external
        returns (HurdleVaultV10 vault)
    {
        if (!isOracleHook[address(key.hooks)]) revert WrongHook();
        bytes memory init = bytes.concat(
            vaultCode0.code,
            vaultCode1.code,
            abi.encode(manager, key, msg.sender, carryBps, minBondBps, maxTickDeviation, epochSeconds, premiumBps)
        );
        address v;
        assembly ("memory-safe") {
            v := create(0, add(init, 0x20), mload(init))
        }
        if (v == address(0)) revert CreateFailed();
        vault = HurdleVaultV10(payable(v));
        isVault[v] = true;
        emit VaultCreated(v, msg.sender, keccak256(abi.encode(key)));
    }
}
