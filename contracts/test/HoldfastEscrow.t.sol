// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HoldfastEscrow, Quote, Policy, Payment, State} from "../src/HoldfastEscrow.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";
import {HoldfastSigning} from "./HoldfastSigning.sol";
import {FeeOnTransferToken, ReentrantToken, LyingToken, Merchant1271} from "./mocks/HostileTokens.sol";

contract HoldfastEscrowTest is Test {
    using HoldfastSigning for *;

    MockUSD8 token;
    HoldfastEscrow escrow;

    address merchant;
    uint256 merchantKey;
    address buyer;
    uint256 buyerKey;
    address keeper = makeAddr("keeper");
    address relayer = makeAddr("relayer");
    address stranger = makeAddr("stranger");

    uint256 constant PRICE = 50_000; // 0.05 tUSD8
    bytes32 constant ORDER = keccak256("order-1");

    function setUp() public {
        vm.warp(1_800_000_000);
        (merchant, merchantKey) = makeAddrAndKey("merchant");
        (buyer, buyerKey) = makeAddrAndKey("buyer");
        token = new MockUSD8();
        escrow = new HoldfastEscrow(IERC20(address(token)));
        token.mint(buyer, 100e6);
    }

    // ---------------------------------------------------------------- helpers

    function _quote(bytes32 orderId, uint256 amount, address payer) internal view returns (Quote memory) {
        return Quote({
            merchant: merchant,
            orderId: orderId,
            amount: amount,
            payer: payer,
            validUntil: uint64(block.timestamp + 1 hours),
            memoHash: keccak256("{\"item\":\"license\"}")
        });
    }

    function _sig(Quote memory q) internal view returns (bytes memory) {
        return HoldfastSigning.signQuote(vm, merchantKey, escrow, q);
    }

    function _payApprove(Quote memory q) internal {
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), q.amount);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function _auth(Quote memory q, uint256 validBefore)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        Signing.Auth memory a = Signing.Auth({
            from: buyer,
            to: address(escrow),
            value: q.amount,
            validAfter: 0,
            validBefore: validBefore,
            nonce: escrow.authorizationNonce(q.merchant, q.orderId)
        });
        return Signing.signReceive(vm, buyerKey, token.DOMAIN_SEPARATOR(), a);
    }

    function _payGasless(Quote memory q) internal {
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        bytes memory sig = _sig(q);
        vm.prank(relayer);
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
    }

    function _policy(address k, uint32 hold) internal pure returns (Policy memory) {
        return Policy({
            keeper: k,
            minHoldSeconds: hold,
            settleStage: 3,
            instantDeliveryMax: 50_000,
            maxUnsettledPerPayer: 200_000
        });
    }

    // ---------------------------------------------------------------- construction

    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(HoldfastEscrow.ZeroAddress.selector);
        new HoldfastEscrow(IERC20(address(0)));
    }

    function test_constants_andDomain() public view {
        assertEq(address(escrow.token()), address(token));
        assertEq(escrow.PUBLIC_SETTLE_DELAY(), 24 hours);
        Quote memory q = _quote(ORDER, PRICE, address(0));
        assertEq(
            escrow.quoteDigest(q), HoldfastSigning.quoteDigestFromSpec(address(escrow), block.chainid, q)
        );
        assertEq(
            escrow.authorizationNonce(merchant, ORDER),
            keccak256(abi.encode(address(escrow), merchant, ORDER))
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256("Holdfast"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        assertEq(escrow.DOMAIN_SEPARATOR(), domain);
    }

    // ---------------------------------------------------------------- pay (approve)

    function test_pay_holdsFundsAsPaid() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HoldfastEscrow.Paid(merchant, ORDER, buyer, PRICE, q.memoHash, uint64(block.timestamp));
        escrow.pay(q, sig);
        vm.stopPrank();

        Payment memory p = escrow.paymentOf(merchant, ORDER);
        assertEq(p.payer, buyer);
        assertEq(p.amount, PRICE);
        assertEq(p.paidAt, block.timestamp);
        assertEq(p.paidBlock, block.number);
        assertEq(p.releaseAfter, block.timestamp);
        assertEq(uint8(p.state), uint8(State.Paid));
        assertEq(token.balanceOf(address(escrow)), PRICE);
        assertEq(token.balanceOf(merchant), 0, "merchant gets nothing at Paid");
        assertEq(escrow.unsettledOf(merchant), PRICE);
        assertEq(escrow.unsettledByPayer(merchant, buyer), PRICE);
        assertEq(escrow.totalUnsettled(), PRICE);
    }

    function test_pay_snapshotsMinHold() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 600));
        Quote memory q = _quote(ORDER, PRICE, address(0));
        _payApprove(q);
        assertEq(escrow.paymentOf(merchant, ORDER).releaseAfter, block.timestamp + 600);
        // Policy change later does not move an existing payment's hold.
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 0));
        assertEq(escrow.paymentOf(merchant, ORDER).releaseAfter, block.timestamp + 600);
    }

    function test_pay_revertsTwice() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        _payApprove(q);
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.AlreadyPaid.selector, ORDER));
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsExpired() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.warp(q.validUntil + 1);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.QuoteExpired.selector, q.validUntil));
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_okAtExactExpiry() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.warp(q.validUntil);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsZeroAmount() public {
        Quote memory q = _quote(ORDER, 0, address(0));
        bytes memory sig = _sig(q);
        vm.prank(buyer);
        vm.expectRevert(HoldfastEscrow.ZeroAmount.selector);
        escrow.pay(q, sig);
    }

    function test_pay_revertsAmountTooLarge() public {
        Quote memory q = _quote(ORDER, uint256(type(uint96).max) + 1, address(0));
        bytes memory sig = _sig(q);
        vm.prank(buyer);
        vm.expectRevert(HoldfastEscrow.AmountTooLarge.selector);
        escrow.pay(q, sig);
    }

    function test_pay_revertsZeroMerchant() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        q.merchant = address(0);
        vm.prank(buyer);
        vm.expectRevert(HoldfastEscrow.ZeroAddress.selector);
        escrow.pay(q, "");
    }

    function test_pay_revertsWrongPayer() public {
        Quote memory q = _quote(ORDER, PRICE, stranger);
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.WrongPayer.selector, stranger, buyer));
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_namedPayerSucceeds() public {
        Quote memory q = _quote(ORDER, PRICE, buyer);
        _payApprove(q);
        assertEq(escrow.paymentOf(merchant, ORDER).payer, buyer);
    }

    function test_pay_revertsAlteredAmount() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        q.amount = 1; // buyer tries to pay less
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsForgedSignature() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        (, uint256 evilKey) = makeAddrAndKey("evil");
        bytes memory sig = HoldfastSigning.signQuote(vm, evilKey, escrow, q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsUnderAnotherMerchant() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        q.merchant = stranger; // same signature, other merchant
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsMalformedSignature() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, hex"1234");
        vm.stopPrank();
    }

    function test_pay_revertsOnOtherDeployment() public {
        HoldfastEscrow other = new HoldfastEscrow(IERC20(address(token)));
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q); // signed for `escrow`
        vm.startPrank(buyer);
        token.approve(address(other), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        other.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsOnOtherChain() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q); // signed on this chain id
        vm.chainId(440050); // the local fork of Aevum
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(HoldfastEscrow.InvalidMerchantSignature.selector);
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_pay_revertsWithoutAllowance() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.prank(buyer);
        vm.expectRevert();
        escrow.pay(q, sig);
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.None));
    }

    // ---------------------------------------------------------------- pay (EIP-3009)

    function test_payWithAuthorization_gasless() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        _payGasless(q);
        Payment memory p = escrow.paymentOf(merchant, ORDER);
        assertEq(p.payer, buyer);
        assertEq(uint8(p.state), uint8(State.Paid));
        assertEq(token.balanceOf(address(escrow)), PRICE);
        assertTrue(token.authorizationState(buyer, escrow.authorizationNonce(merchant, ORDER)));
    }

    function test_payWithAuthorization_signatureCannotPayOtherOrder() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb); // nonce bound to ORDER
        Quote memory other = _quote(keccak256("order-2"), PRICE, address(0));
        bytes memory sig = _sig(other);
        vm.prank(relayer);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        escrow.payWithAuthorization(other, sig, buyer, 0, vb, v, r, s);
    }

    function test_payWithAuthorization_signatureCannotChangeAmount() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        // Merchant signs a bigger quote for the same order; payer's signature still says PRICE.
        Quote memory bigger = _quote(ORDER, PRICE * 2, address(0));
        bytes memory sig = _sig(bigger);
        vm.prank(relayer);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        escrow.payWithAuthorization(bigger, sig, buyer, 0, vb, v, r, s);
    }

    function test_payWithAuthorization_wrongPayer() public {
        Quote memory q = _quote(ORDER, PRICE, stranger);
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        bytes memory sig = _sig(q);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.WrongPayer.selector, stranger, buyer));
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
    }

    function test_payWithAuthorization_zeroFrom() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.expectRevert(HoldfastEscrow.ZeroAddress.selector);
        escrow.payWithAuthorization(q, sig, address(0), 0, 1, 27, bytes32(0), bytes32(0));
    }

    function test_payWithAuthorization_resubmitAfterRollback() public {
        // The identical signed authorization paid once; a rollback drops it; it is submitted again.
        Quote memory q = _quote(ORDER, PRICE, address(0));
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        bytes memory sig = _sig(q);
        uint256 snap = vm.snapshotState();
        vm.prank(relayer);
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
        vm.revertToState(snap); // the reorg
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.None));
        vm.prank(makeAddr("watchtower"));
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.Paid));
        // ...and only once.
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.AlreadyPaid.selector, ORDER));
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
    }

    function test_payWithAuthorization_cancelledAuthorizationFails() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        bytes memory sig = _sig(q);
        bytes32 nonce = escrow.authorizationNonce(merchant, ORDER);
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(token.CANCEL_AUTHORIZATION_TYPEHASH(), buyer, nonce))
            )
        );
        (uint8 cv, bytes32 cr, bytes32 cs) = vm.sign(buyerKey, digest);
        token.cancelAuthorization(buyer, nonce, cv, cr, cs);
        vm.prank(relayer);
        vm.expectRevert(MockUSD8.AuthorizationUsedAlready.selector);
        escrow.payWithAuthorization(q, sig, buyer, 0, vb, v, r, s);
    }

    function test_payWithAuthorization_frontRunDirectTransferImpossible() public {
        // receiveWithAuthorization only lets `to` (the escrow) execute it.
        Quote memory q = _quote(ORDER, PRICE, address(0));
        uint256 vb = block.timestamp + 2 hours;
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, vb);
        bytes32 nonce = escrow.authorizationNonce(merchant, ORDER);
        vm.prank(stranger);
        vm.expectRevert(MockUSD8.CallerMustBePayee.selector);
        token.receiveWithAuthorization(buyer, address(escrow), PRICE, 0, vb, nonce, v, r, s);
    }

    // ---------------------------------------------------------------- cancelQuote

    function test_cancelQuote_blocksPayment() public {
        vm.expectEmit(true, true, false, false, address(escrow));
        emit HoldfastEscrow.QuoteCancelled(merchant, ORDER);
        vm.prank(merchant);
        escrow.cancelQuote(ORDER);
        assertTrue(escrow.isQuoteCancelled(merchant, ORDER));
        Quote memory q = _quote(ORDER, PRICE, address(0));
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.QuoteIsCancelled.selector, ORDER));
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function test_cancelQuote_afterPaymentReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.AlreadyPaid.selector, ORDER));
        escrow.cancelQuote(ORDER);
    }

    function test_cancelQuote_onlyAffectsCallersOrders() public {
        vm.prank(stranger);
        escrow.cancelQuote(ORDER); // cancels (stranger, ORDER), not (merchant, ORDER)
        _payApprove(_quote(ORDER, PRICE, address(0)));
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.Paid));
    }

    // ---------------------------------------------------------------- settle

    function test_settle_byMerchant() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HoldfastEscrow.Settled(merchant, ORDER, buyer, PRICE, 715162, merchant);
        vm.prank(merchant);
        escrow.settle(merchant, ORDER, 715162);
        assertEq(token.balanceOf(merchant), PRICE);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.Settled));
        assertEq(escrow.unsettledOf(merchant), 0);
        assertEq(escrow.unsettledByPayer(merchant, buyer), 0);
        assertEq(escrow.totalUnsettled(), 0);
    }

    function test_settle_byKeeper() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 10));
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + 10);
        vm.prank(keeper);
        escrow.settle(merchant, ORDER, 1);
        assertEq(token.balanceOf(merchant), PRICE, "keeper can only pay the merchant");
        assertEq(token.balanceOf(keeper), 0);
    }

    function test_settle_keeperBeforeHoldReverts() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 10));
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + 9);
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(HoldfastEscrow.HoldNotElapsed.selector, uint64(block.timestamp + 1))
        );
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_merchantAlsoBoundByHold() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 100));
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(merchant);
        vm.expectRevert();
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_strangerBefore24hReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + 24 hours - 1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotAuthorizedToSettle.selector, stranger));
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_anyoneAfter24h() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + 24 hours);
        vm.prank(stranger);
        escrow.settle(merchant, ORDER, 7);
        assertEq(token.balanceOf(merchant), PRICE);
        assertEq(token.balanceOf(stranger), 0);
    }

    function test_settle_oldKeeperLosesAccessAfterSwap() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 0));
        _payApprove(_quote(ORDER, PRICE, address(0)));
        address newKeeper = makeAddr("newKeeper");
        vm.prank(merchant);
        escrow.setPolicy(_policy(newKeeper, 0));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotAuthorizedToSettle.selector, keeper));
        escrow.settle(merchant, ORDER, 1);
        vm.prank(newKeeper);
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_twiceReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(merchant);
        escrow.settle(merchant, ORDER, 1);
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_unpaidReverts() public {
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.settle(merchant, ORDER, 1);
    }

    function test_settle_wrongMerchantArgReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + 2 days);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.settle(stranger, ORDER, 1); // cannot redirect to another "merchant"
    }

    // ---------------------------------------------------------------- settleMany

    function test_settleMany_groupsAndSkips() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 0));
        bytes32[] memory ids = new bytes32[](4);
        for (uint256 i = 0; i < 3; i++) {
            ids[i] = keccak256(abi.encode("o", i));
            _payApprove(_quote(ids[i], PRICE + i, address(0)));
        }
        ids[3] = keccak256("never-paid");
        vm.prank(merchant);
        escrow.settle(merchant, ids[0], 1); // already settled -> skipped
        vm.prank(keeper);
        uint256 n = escrow.settleMany(merchant, ids, 2);
        assertEq(n, 2);
        assertEq(token.balanceOf(merchant), 3 * PRICE + 3);
        assertEq(escrow.totalUnsettled(), 0);
        // Second keeper running the same batch settles nothing and does not revert.
        vm.prank(keeper);
        assertEq(escrow.settleMany(merchant, ids, 2), 0);
    }

    function test_settleMany_enforcesAccess() public {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = ORDER;
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotAuthorizedToSettle.selector, stranger));
        escrow.settleMany(merchant, ids, 1);
    }

    function test_settleMany_enforcesHold() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 50));
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = ORDER;
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(keeper);
        vm.expectRevert();
        escrow.settleMany(merchant, ids, 1);
    }

    function test_settleMany_empty() public {
        bytes32[] memory ids = new bytes32[](0);
        assertEq(escrow.settleMany(merchant, ids, 1), 0);
    }

    // ---------------------------------------------------------------- refund

    function test_refund_toPayerOnly() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        uint256 before = token.balanceOf(buyer);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HoldfastEscrow.Refunded(merchant, ORDER, buyer, PRICE);
        vm.prank(merchant);
        escrow.refund(ORDER);
        assertEq(token.balanceOf(buyer), before + PRICE);
        assertEq(uint8(escrow.paymentOf(merchant, ORDER).state), uint8(State.Refunded));
        assertEq(escrow.totalUnsettled(), 0);
        assertEq(escrow.unsettledByPayer(merchant, buyer), 0);
    }

    function test_refund_onlyMerchant() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.refund(ORDER);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.refund(ORDER);
    }

    function test_refund_afterSettleReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(merchant);
        escrow.settle(merchant, ORDER, 1);
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.refund(ORDER);
    }

    function test_settle_afterRefundReverts() public {
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.prank(merchant);
        escrow.refund(ORDER);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotPaid.selector, ORDER));
        escrow.settle(merchant, ORDER, 1);
    }

    function test_refund_thenOrderCannotBePaidAgain() public {
        Quote memory q = _quote(ORDER, PRICE, address(0));
        _payApprove(q);
        vm.prank(merchant);
        escrow.refund(ORDER);
        bytes memory sig = _sig(q);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.AlreadyPaid.selector, ORDER));
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- policy

    function test_policy_defaults() public view {
        Policy memory p = escrow.policyOf(merchant);
        assertEq(p.keeper, address(0));
        assertEq(p.minHoldSeconds, 0);
        assertEq(p.settleStage, 3);
        assertEq(p.instantDeliveryMax, 0);
        assertEq(p.maxUnsettledPerPayer, 0);
    }

    function test_setPolicy_storesAndEmits() public {
        Policy memory p = _policy(keeper, 10);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit HoldfastEscrow.PolicySet(merchant, p);
        vm.prank(merchant);
        escrow.setPolicy(p);
        Policy memory got = escrow.policyOf(merchant);
        assertEq(got.keeper, keeper);
        assertEq(got.minHoldSeconds, 10);
        assertEq(got.instantDeliveryMax, 50_000);
        assertEq(got.maxUnsettledPerPayer, 200_000);
    }

    function test_setPolicy_virtualizedStage() public {
        Policy memory p = _policy(keeper, 10);
        p.settleStage = 2;
        vm.prank(merchant);
        escrow.setPolicy(p);
        assertEq(escrow.policyOf(merchant).settleStage, 2);
    }

    function test_setPolicy_rejectsBadValues() public {
        Policy memory p = _policy(keeper, 24 hours + 1);
        vm.prank(merchant);
        vm.expectRevert(HoldfastEscrow.InvalidPolicy.selector);
        escrow.setPolicy(p);
        p = _policy(keeper, 0);
        for (uint8 st = 0; st < 6; st++) {
            if (st == 2 || st == 3) continue;
            p.settleStage = st;
            vm.prank(merchant);
            vm.expectRevert(HoldfastEscrow.InvalidPolicy.selector);
            escrow.setPolicy(p);
        }
    }

    function test_setPolicy_maxHoldAllowed() public {
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, 24 hours));
        assertEq(escrow.policyOf(merchant).minHoldSeconds, 24 hours);
    }

    function test_setPolicyWithSig_gasless() public {
        Policy memory p = _policy(keeper, 10);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = HoldfastSigning.signPolicy(vm, merchantKey, escrow, merchant, p, deadline);
        vm.prank(relayer);
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
        assertEq(escrow.policyOf(merchant).keeper, keeper);
        assertEq(escrow.policyNonce(merchant), 1);
        // replay fails (nonce moved)
        vm.prank(relayer);
        vm.expectRevert(HoldfastEscrow.InvalidPolicySignature.selector);
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
    }

    function test_setPolicyWithSig_expired() public {
        Policy memory p = _policy(keeper, 10);
        uint256 deadline = block.timestamp - 1;
        bytes memory sig = HoldfastSigning.signPolicy(vm, merchantKey, escrow, merchant, p, deadline);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.SignatureExpired.selector, deadline));
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
    }

    function test_setPolicyWithSig_wrongSigner() public {
        Policy memory p = _policy(stranger, 0);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = HoldfastSigning.signPolicy(vm, buyerKey, escrow, merchant, p, deadline);
        vm.expectRevert(HoldfastEscrow.InvalidPolicySignature.selector);
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
    }

    function test_setPolicyWithSig_alteredPolicy() public {
        Policy memory p = _policy(keeper, 10);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = HoldfastSigning.signPolicy(vm, merchantKey, escrow, merchant, p, deadline);
        p.keeper = stranger;
        vm.expectRevert(HoldfastEscrow.InvalidPolicySignature.selector);
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
    }

    function test_setPolicyWithSig_invalidValuesStillRejected() public {
        Policy memory p = _policy(keeper, 10);
        p.settleStage = 9;
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = HoldfastSigning.signPolicy(vm, merchantKey, escrow, merchant, p, deadline);
        vm.expectRevert(HoldfastEscrow.InvalidPolicy.selector);
        escrow.setPolicyWithSig(merchant, p, deadline, sig);
    }

    // ---------------------------------------------------------------- EIP-1271 merchant

    function test_eip1271Merchant_endToEnd() public {
        (address owner, uint256 ownerKey) = makeAddrAndKey("owner");
        Merchant1271 m = new Merchant1271(owner);
        Quote memory q = _quote(ORDER, PRICE, address(0));
        q.merchant = address(m);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, escrow.quoteDigest(q));
        bytes memory sig = abi.encodePacked(r, s, v);
        vm.startPrank(buyer);
        token.approve(address(escrow), PRICE);
        escrow.pay(q, sig);
        vm.stopPrank();

        Policy memory p = _policy(keeper, 0);
        uint256 deadline = block.timestamp + 1 hours;
        (v, r, s) = vm.sign(ownerKey, escrow.policyDigest(address(m), p, 0, deadline));
        escrow.setPolicyWithSig(address(m), p, deadline, abi.encodePacked(r, s, v));
        vm.prank(keeper);
        escrow.settle(address(m), ORDER, 1);
        assertEq(token.balanceOf(address(m)), PRICE);
    }

    // ---------------------------------------------------------------- hostile tokens

    function test_feeOnTransferToken_rejected() public {
        FeeOnTransferToken fee = new FeeOnTransferToken();
        HoldfastEscrow e = new HoldfastEscrow(IERC20(address(fee)));
        fee.mint(buyer, 1e6);
        Quote memory q = _quote(ORDER, 1000, address(0));
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, e, q);
        vm.startPrank(buyer);
        fee.approve(address(e), 1000);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.ExactAmountNotReceived.selector, 1000, 990));
        e.pay(q, sig);
        vm.stopPrank();
    }

    function test_lyingToken_rejected() public {
        LyingToken lie = new LyingToken();
        HoldfastEscrow e = new HoldfastEscrow(IERC20(address(lie)));
        Quote memory q = _quote(ORDER, 1000, address(0));
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, e, q);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.ExactAmountNotReceived.selector, 1000, 0));
        e.pay(q, sig);
    }

    bool reentered;
    HoldfastEscrow reEscrow;
    bytes reCall;

    function reenter() external {
        reentered = true;
        (bool ok, bytes memory ret) = address(reEscrow).call(reCall);
        assertFalse(ok, "reentrant call must fail");
        assertEq(bytes4(ret), bytes4(keccak256("ReentrancyGuardReentrantCall()")));
    }

    function test_reentrancy_blockedOnSettle() public {
        ReentrantToken re = new ReentrantToken();
        reEscrow = new HoldfastEscrow(IERC20(address(re)));
        re.mint(buyer, 1e6);
        Quote memory q = _quote(ORDER, 1000, address(0));
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, reEscrow, q);
        vm.startPrank(buyer);
        re.approve(address(reEscrow), 1000);
        reEscrow.pay(q, sig);
        vm.stopPrank();
        reCall = abi.encodeCall(HoldfastEscrow.settle, (merchant, ORDER, 1));
        re.setHook(address(this));
        vm.prank(merchant);
        reEscrow.settle(merchant, ORDER, 1);
        assertTrue(reentered);
        assertEq(re.balanceOf(merchant), 1000);
    }

    function test_reentrancy_blockedOnRefund() public {
        ReentrantToken re = new ReentrantToken();
        reEscrow = new HoldfastEscrow(IERC20(address(re)));
        re.mint(buyer, 1e6);
        Quote memory q = _quote(ORDER, 1000, address(0));
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKey, reEscrow, q);
        vm.startPrank(buyer);
        re.approve(address(reEscrow), 1000);
        reEscrow.pay(q, sig);
        vm.stopPrank();
        reCall = abi.encodeCall(HoldfastEscrow.refund, (ORDER));
        re.setHook(address(this));
        vm.prank(merchant);
        reEscrow.refund(ORDER);
        assertTrue(reentered);
    }

    function test_directTransferStaysAndIsNotCounted() public {
        vm.prank(buyer);
        token.transfer(address(escrow), 123);
        assertEq(escrow.totalUnsettled(), 0);
        assertEq(token.balanceOf(address(escrow)), 123);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_payAndSettle(uint96 amount, uint32 hold, uint64 waitSec, bool byKeeper) public {
        amount = uint96(bound(amount, 1, 100e6));
        hold = uint32(bound(hold, 0, 24 hours));
        waitSec = uint64(bound(waitSec, 0, 3 days));
        vm.prank(merchant);
        escrow.setPolicy(_policy(keeper, hold));
        _payApprove(_quote(ORDER, amount, address(0)));
        // vm.getBlockTimestamp(): under via-ir (coverage --ir-minimum) a cached block.timestamp read can
        // return the warped value.
        uint256 paidAt = vm.getBlockTimestamp();
        vm.warp(paidAt + waitSec);
        address caller = byKeeper ? keeper : merchant;
        vm.prank(caller);
        if (waitSec < hold) {
            vm.expectRevert(
                abi.encodeWithSelector(HoldfastEscrow.HoldNotElapsed.selector, uint64(paidAt + hold))
            );
            escrow.settle(merchant, ORDER, 1);
        } else {
            escrow.settle(merchant, ORDER, 1);
            assertEq(token.balanceOf(merchant), amount);
        }
    }

    function testFuzz_strangerSettleTiming(uint64 waitSec) public {
        waitSec = uint64(bound(waitSec, 0, 3 days));
        _payApprove(_quote(ORDER, PRICE, address(0)));
        vm.warp(block.timestamp + waitSec);
        vm.prank(stranger);
        if (waitSec < 24 hours) {
            vm.expectRevert(abi.encodeWithSelector(HoldfastEscrow.NotAuthorizedToSettle.selector, stranger));
            escrow.settle(merchant, ORDER, 1);
        } else {
            escrow.settle(merchant, ORDER, 1);
            assertEq(token.balanceOf(merchant), PRICE);
        }
    }

    function testFuzz_quoteFieldsAreBound(
        uint256 amount,
        address payerField,
        uint64 validFor,
        bytes32 memo,
        uint8 field
    ) public {
        amount = bound(amount, 1, 50e6);
        validFor = uint64(bound(validFor, 1, 30 days));
        Quote memory q = Quote({
            merchant: merchant,
            orderId: ORDER,
            amount: amount,
            payer: address(0),
            validUntil: uint64(block.timestamp) + validFor,
            memoHash: memo
        });
        bytes memory sig = _sig(q);
        field = uint8(bound(field, 0, 4));
        if (field == 0) q.amount = amount + 1;
        if (field == 1) q.payer = payerField == address(0) ? buyer : payerField;
        if (field == 2) q.validUntil = q.validUntil + 1;
        if (field == 3) q.memoHash = bytes32(uint256(memo) ^ 1);
        if (field == 4) q.orderId = bytes32(uint256(ORDER) ^ 1);
        vm.startPrank(buyer);
        token.approve(address(escrow), q.amount);
        vm.expectRevert();
        escrow.pay(q, sig);
        vm.stopPrank();
    }

    function testFuzz_gaslessAmounts(uint96 amount, uint256 validBefore) public {
        amount = uint96(bound(amount, 1, 100e6));
        validBefore = bound(validBefore, block.timestamp + 1, block.timestamp + 365 days);
        Quote memory q = _quote(ORDER, amount, address(0));
        (uint8 v, bytes32 r, bytes32 s) = _auth(q, validBefore);
        bytes memory sig = _sig(q);
        escrow.payWithAuthorization(q, sig, buyer, 0, validBefore, v, r, s);
        assertEq(escrow.unsettledByPayer(merchant, buyer), amount);
        assertEq(token.balanceOf(address(escrow)), amount);
    }

    function testFuzz_policyBounds(uint32 hold, uint8 stage) public {
        Policy memory p = _policy(keeper, hold);
        p.settleStage = stage;
        vm.prank(merchant);
        if (hold > 24 hours || (stage != 2 && stage != 3)) {
            vm.expectRevert(HoldfastEscrow.InvalidPolicy.selector);
            escrow.setPolicy(p);
        } else {
            escrow.setPolicy(p);
            assertEq(escrow.policyOf(merchant).minHoldSeconds, hold);
        }
    }
}
