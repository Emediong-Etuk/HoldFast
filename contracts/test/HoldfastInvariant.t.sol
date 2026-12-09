// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HoldfastEscrow, Quote, Policy, Payment, State} from "../src/HoldfastEscrow.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";
import {HoldfastSigning} from "./HoldfastSigning.sol";

/// @dev Drives random pay / settle / refund / warp / policy actions over 3 merchants, 3 payers.
///      Ghost state tracks what the escrow must hold so invariants can be checked after every call.
contract Handler is Test {
    HoldfastEscrow public escrow;
    MockUSD8 public token;
    address public keeper = makeAddr("inv-keeper");

    address[3] public merchants;
    uint256[3] internal merchantKeys;
    address[3] public payers;
    uint256[3] internal payerKeys;

    struct Order {
        uint8 m;
        uint8 p;
        bytes32 id;
        uint256 amount;
    }

    Order[] public orders;
    mapping(bytes32 => State) public ghostState; // key -> last state we observed
    mapping(address => uint256) public ghostReceivedByMerchant;
    mapping(address => uint256) public ghostRefundedToPayer;
    uint256 public ghostPaidSum;
    uint256 public illegalTransitions;
    uint256 public earlySettles;
    uint256 public calls_pay;
    uint256 public calls_settle;
    uint256 public calls_refund;

    constructor(HoldfastEscrow e, MockUSD8 t) {
        escrow = e;
        token = t;
        for (uint256 i = 0; i < 3; i++) {
            (merchants[i], merchantKeys[i]) = makeAddrAndKey(string(abi.encode("m", i)));
            (payers[i], payerKeys[i]) = makeAddrAndKey(string(abi.encode("p", i)));
            token.mint(payers[i], 1_000_000e6);
            vm.prank(payers[i]);
            token.approve(address(escrow), type(uint256).max);
            vm.prank(merchants[i]);
            escrow.setPolicy(
                Policy({
                    keeper: keeper,
                    minHoldSeconds: uint32(i * 60),
                    settleStage: 3,
                    instantDeliveryMax: 0,
                    maxUnsettledPerPayer: 0
                })
            );
        }
    }

    function orderCount() external view returns (uint256) {
        return orders.length;
    }

    function key(address m, bytes32 id) public pure returns (bytes32) {
        return keccak256(abi.encode(m, id));
    }

    function pay(uint8 mi, uint8 pi, uint96 amount, bool gasless) external {
        mi = uint8(bound(mi, 0, 2));
        pi = uint8(bound(pi, 0, 2));
        amount = uint96(bound(amount, 1, 1_000e6));
        bytes32 id = keccak256(abi.encode(orders.length, mi, pi, amount));
        Quote memory q = Quote({
            merchant: merchants[mi],
            orderId: id,
            amount: amount,
            payer: address(0),
            validUntil: uint64(block.timestamp + 1 hours),
            memoHash: bytes32(0)
        });
        bytes memory sig = HoldfastSigning.signQuote(vm, merchantKeys[mi], escrow, q);
        if (gasless) {
            Signing.Auth memory a = Signing.Auth({
                from: payers[pi],
                to: address(escrow),
                value: amount,
                validAfter: 0,
                validBefore: block.timestamp + 2 hours,
                nonce: escrow.authorizationNonce(q.merchant, id)
            });
            (uint8 v, bytes32 r, bytes32 s) =
                Signing.signReceive(vm, payerKeys[pi], token.DOMAIN_SEPARATOR(), a);
            escrow.payWithAuthorization(q, sig, payers[pi], 0, a.validBefore, v, r, s);
        } else {
            vm.prank(payers[pi]);
            escrow.pay(q, sig);
        }
        orders.push(Order(mi, pi, id, amount));
        _transition(key(q.merchant, id), State.Paid);
        ghostPaidSum += amount;
        calls_pay++;
    }

    function settle(uint256 oi, uint8 who) external {
        if (orders.length == 0) return;
        Order memory o = orders[bound(oi, 0, orders.length - 1)];
        address m = merchants[o.m];
        address caller = [m, keeper, makeAddr("anyone")][bound(who, 0, 2)];
        Payment memory p = escrow.paymentOf(m, o.id);
        uint256 balBefore = token.balanceOf(m);
        vm.prank(caller);
        try escrow.settle(m, o.id, 1) {
            // Settle succeeded: it must have been allowed.
            bool publicWindow = block.timestamp >= uint256(p.paidAt) + 24 hours;
            if (!publicWindow && (block.timestamp < p.releaseAfter || (caller != m && caller != keeper))) {
                earlySettles++;
            }
            ghostReceivedByMerchant[m] += token.balanceOf(m) - balBefore;
            _transition(key(m, o.id), State.Settled);
            calls_settle++;
        } catch {}
    }

    function settleMany(uint8 mi) external {
        mi = uint8(bound(mi, 0, 2));
        address m = merchants[mi];
        bytes32[] memory ids = new bytes32[](orders.length);
        uint256 n;
        for (uint256 i = 0; i < orders.length; i++) {
            if (orders[i].m != mi) continue;
            Payment memory p = escrow.paymentOf(m, orders[i].id);
            if (p.state == State.Paid && block.timestamp >= p.releaseAfter) ids[n++] = orders[i].id;
        }
        assembly {
            mstore(ids, n)
        }
        uint256 balBefore = token.balanceOf(m);
        vm.prank(keeper);
        escrow.settleMany(m, ids, 2);
        ghostReceivedByMerchant[m] += token.balanceOf(m) - balBefore;
        for (uint256 i = 0; i < n; i++) {
            _transition(key(m, ids[i]), State.Settled);
        }
        calls_settle++;
    }

    function refund(uint256 oi) external {
        if (orders.length == 0) return;
        Order memory o = orders[bound(oi, 0, orders.length - 1)];
        address m = merchants[o.m];
        address payer = payers[o.p];
        uint256 balBefore = token.balanceOf(payer);
        vm.prank(m);
        try escrow.refund(o.id) {
            ghostRefundedToPayer[payer] += token.balanceOf(payer) - balBefore;
            _transition(key(m, o.id), State.Refunded);
            calls_refund++;
        } catch {}
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 6 hours));
        vm.roll(block.number + 1);
    }

    function _transition(bytes32 k, State to) internal {
        State from = ghostState[k];
        bool ok = (from == State.None && to == State.Paid) || (from == State.Paid && to == State.Settled)
            || (from == State.Paid && to == State.Refunded);
        if (!ok) illegalTransitions++;
        ghostState[k] = to;
    }

    function payerAddr(uint256 i) external view returns (address) {
        return payers[i];
    }

    function merchantAddr(uint256 i) external view returns (address) {
        return merchants[i];
    }
}

contract HoldfastInvariantTest is Test {
    HoldfastEscrow escrow;
    MockUSD8 token;
    Handler handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new MockUSD8();
        escrow = new HoldfastEscrow(IERC20(address(token)));
        handler = new Handler(escrow, token);
        targetContract(address(handler));
    }

    /// 1. The escrow always holds at least everything it owes.
    function invariant_balanceCoversUnsettled() public view {
        assertGe(token.balanceOf(address(escrow)), escrow.totalUnsettled());
        assertEq(token.balanceOf(address(escrow)), escrow.totalUnsettled(), "no stray tokens in this run");
    }

    /// 2. States move only None -> Paid -> (Settled | Refunded), never twice; on-chain state matches ghost.
    function invariant_stateMachine() public view {
        assertEq(handler.illegalTransitions(), 0);
        uint256 n = handler.orderCount();
        for (uint256 i = 0; i < n; i++) {
            (uint8 m,, bytes32 id,) = handler.orders(i);
            address merchant = handler.merchantAddr(m);
            assertEq(
                uint8(escrow.paymentOf(merchant, id).state),
                uint8(handler.ghostState(handler.key(merchant, id)))
            );
        }
    }

    /// 3. Per-merchant and per-payer unsettled sums equal the sum of their Paid amounts.
    function invariant_unsettledAccounting() public view {
        uint256 n = handler.orderCount();
        uint256 total;
        for (uint256 mi = 0; mi < 3; mi++) {
            address merchant = handler.merchantAddr(mi);
            uint256 sumM;
            for (uint256 pi = 0; pi < 3; pi++) {
                address payer = handler.payerAddr(pi);
                uint256 sumMP;
                for (uint256 i = 0; i < n; i++) {
                    (uint8 m, uint8 p, bytes32 id, uint256 amount) = handler.orders(i);
                    if (m != mi || p != pi) continue;
                    if (escrow.paymentOf(merchant, id).state == State.Paid) sumMP += amount;
                }
                assertEq(escrow.unsettledByPayer(merchant, payer), sumMP);
                sumM += sumMP;
            }
            assertEq(escrow.unsettledOf(merchant), sumM);
            total += sumM;
        }
        assertEq(escrow.totalUnsettled(), total);
    }

    /// 4. Settled funds reach only merchants; refunds only original payers. Conservation of value.
    function invariant_fundsOnlyToRightfulParties() public view {
        uint256 n = handler.orderCount();
        uint256 settledSum;
        uint256 refundedSum;
        for (uint256 i = 0; i < n; i++) {
            (uint8 m,, bytes32 id, uint256 amount) = handler.orders(i);
            State st = escrow.paymentOf(handler.merchantAddr(m), id).state;
            if (st == State.Settled) settledSum += amount;
            if (st == State.Refunded) refundedSum += amount;
        }
        uint256 recvM;
        uint256 recvP;
        for (uint256 i = 0; i < 3; i++) {
            recvM += handler.ghostReceivedByMerchant(handler.merchantAddr(i));
            recvP += handler.ghostRefundedToPayer(handler.payerAddr(i));
            assertEq(
                token.balanceOf(handler.merchantAddr(i)),
                handler.ghostReceivedByMerchant(handler.merchantAddr(i))
            );
        }
        assertEq(recvM, settledSum);
        assertEq(recvP, refundedSum);
        assertEq(token.balanceOf(handler.keeper()), 0);
        assertEq(handler.ghostPaidSum(), settledSum + refundedSum + escrow.totalUnsettled());
    }

    /// 5. No settle ever succeeded before releaseAfter or by an unauthorized caller inside 24 h.
    function invariant_noEarlySettle() public view {
        assertEq(handler.earlySettles(), 0);
    }
}
