// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HoldfastEscrow, Quote, Policy, State} from "../../src/HoldfastEscrow.sol";
import {Signing} from "../Signing.sol";
import {HoldfastSigning} from "../HoldfastSigning.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
    function cancelAuthorization(address, bytes32, uint8, bytes32, bytes32) external;
    function receiveWithAuthorization(
        address,
        address,
        uint256,
        uint256,
        uint256,
        bytes32,
        uint8,
        bytes32,
        bytes32
    ) external;
    function name() external view returns (string memory);
    function decimals() external view returns (uint8);
}

/// @notice HoldfastEscrow against the REAL tUSD8 on a fork of Aevum testnet (Shanghai).
///         forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info --evm-version shanghai
contract HoldfastForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    HoldfastEscrow escrow;
    address merchant;
    uint256 merchantKey;
    address buyer;
    uint256 buyerKey;
    bytes32 constant ORDER = keccak256("fork-order");

    function setUp() public {
        (merchant, merchantKey) = makeAddrAndKey("merchant");
        (buyer, buyerKey) = makeAddrAndKey("buyer");
        escrow = new HoldfastEscrow(IERC20(address(TUSD8)));
        deal(address(TUSD8), buyer, 10e6);
    }

    function _quote(uint256 amount) internal view returns (Quote memory) {
        return
            Quote(merchant, ORDER, amount, address(0), uint64(block.timestamp + 1 hours), keccak256("memo"));
    }

    function _auth(uint256 amount, uint256 vb) internal view returns (uint8, bytes32, bytes32) {
        return Signing.signReceive(
            vm,
            buyerKey,
            TUSD8.DOMAIN_SEPARATOR(),
            Signing.Auth(buyer, address(escrow), amount, 0, vb, escrow.authorizationNonce(merchant, ORDER))
        );
    }

    function test_fork_tokenFacts() public view {
        assertEq(block.chainid, 44005, "run with --fork-url https://rpc-test.qday.info");
        assertEq(TUSD8.decimals(), 6);
        assertEq(TUSD8.name(), "tUSD8");
    }

    function test_fork_gaslessPayThenSettle() public {
        Quote memory q = _quote(5e6);
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(5e6, vb);
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, escrow, q);
        vm.prank(makeAddr("relayer"));
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
        assertEq(TUSD8.balanceOf(address(escrow)), 5e6);
        assertEq(TUSD8.balanceOf(merchant), 0);
        assertTrue(TUSD8.authorizationState(buyer, escrow.authorizationNonce(merchant, ORDER)));
        vm.prank(merchant);
        escrow.settle(merchant, ORDER, 715162);
        assertEq(TUSD8.balanceOf(merchant), 5e6);
        assertEq(TUSD8.balanceOf(address(escrow)), 0);
    }

    function test_fork_approveAndPay() public {
        Quote memory q = _quote(3e6);
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, escrow, q);
        vm.startPrank(buyer);
        TUSD8.approve(address(escrow), 3e6);
        escrow.pay(q, sig);
        vm.stopPrank();
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.Paid));
    }

    /// The signature cannot be front-run into a plain transfer: only the escrow may execute it.
    function test_fork_frontRunIntoTransferImpossible() public {
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(1e6, vb);
        bytes32 nonce = escrow.authorizationNonce(merchant, ORDER);
        vm.prank(makeAddr("attacker"));
        vm.expectRevert();
        TUSD8.receiveWithAuthorization(buyer, address(escrow), 1e6, 0, vb, nonce, v, r, s);
    }

    /// Real tUSD8 supports cancelAuthorization: a payer can void a pending authorization.
    function test_fork_cancelAuthorizationExists() public {
        _cancel();
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(1e6, vb);
        Quote memory q = _quote(1e6);
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, escrow, q);
        vm.expectRevert();
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
    }

    function _cancel() internal {
        bytes32 nonce = escrow.authorizationNonce(merchant, ORDER);
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                TUSD8.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        keccak256("CancelAuthorization(address authorizer,bytes32 nonce)"), buyer, nonce
                    )
                )
            )
        );
        (uint8 cv, bytes32 cr, bytes32 cs) = vm.sign(buyerKey, digest);
        TUSD8.cancelAuthorization(buyer, nonce, cv, cr, cs);
        assertTrue(TUSD8.authorizationState(buyer, nonce));
    }

    /// A quote signed on Aevum (44005) is useless on the local fork chain id (440050).
    function test_fork_quoteFrom44005FailsOn440050() public {
        Quote memory q = _quote(1e6);
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, escrow, q);
        vm.chainId(440050);
        vm.startPrank(buyer);
        TUSD8.approve(address(escrow), 1e6);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, sig);
        vm.stopPrank();
    }
}
