// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {HoldfastEscrow, Quote, Policy} from "../src/HoldfastEscrow.sol";

/// @dev Signs Holdfast quotes and policies the way a wallet would (EIP-712).
library HoldfastSigning {
    function signQuote(Vm vm, uint256 pk, HoldfastEscrow escrow, Quote memory q)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = escrow.quoteDigest(q);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev Independent of the contract: rebuilds the digest from the spec (catches typehash drift).
    function quoteDigestFromSpec(address escrow, uint256 chainId, Quote memory q)
        internal
        pure
        returns (bytes32)
    {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256("Holdfast"),
                keccak256("1"),
                chainId,
                escrow
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Quote(address merchant,bytes32 orderId,uint256 amount,address payer,uint64 validUntil,bytes32 memoHash)"
                ),
                q.merchant,
                q.orderId,
                q.amount,
                q.payer,
                q.validUntil,
                q.memoHash
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function signPolicy(
        Vm vm,
        uint256 pk,
        HoldfastEscrow escrow,
        address merchant,
        Policy memory p,
        uint256 deadline
    ) internal view returns (bytes memory) {
        bytes32 digest = escrow.policyDigest(merchant, p, escrow.policyNonce(merchant), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }
}
