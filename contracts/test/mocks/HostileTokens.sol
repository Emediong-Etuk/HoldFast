// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";

/// @dev Takes a 1% fee on every transfer: the escrow must refuse such payments (exact receipt).
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xdead), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

interface IReenter {
    function reenter() external;
}

/// @dev Calls back into a hook on every transfer, to try reentrancy into the escrow.
contract ReentrantToken is ERC20 {
    address public hook;

    constructor() ERC20("Re", "RE") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function setHook(address h) external {
        hook = h;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hook != address(0) && from != address(0)) {
            address h = hook;
            hook = address(0); // one shot
            IReenter(h).reenter();
        }
    }
}

/// @dev Pretends to deliver but moves nothing (returns true): exact-receipt check must catch it.
contract LyingToken is ERC20 {
    constructor() ERC20("Lie", "LIE") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return true;
    }
}

/// @dev EIP-1271 merchant contract: accepts signatures from its owner EOA.
contract Merchant1271 is IERC1271 {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function isValidSignature(bytes32 hash, bytes memory sig) external view returns (bytes4) {
        (bytes32 r, bytes32 s) = abi.decode(sig, (bytes32, bytes32));
        uint8 v = uint8(sig[64]);
        return ecrecover(hash, v, r, s) == owner ? IERC1271.isValidSignature.selector : bytes4(0xffffffff);
    }

    function call(address target, bytes calldata data) external returns (bytes memory) {
        require(msg.sender == owner, "owner");
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "call failed");
        return ret;
    }
}
