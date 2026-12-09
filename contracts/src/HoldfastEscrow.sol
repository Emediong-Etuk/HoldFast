// SPDX-License-Identifier: MIT
pragma solidity 0.8.24; // evm_version = shanghai (Aevum): no MCOPY / TSTORE / TLOAD / blob opcodes.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
// Storage-based guard. Never use ReentrancyGuardTransient here: TSTORE does not exist on Aevum.
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice EIP-3009 `receiveWithAuthorization` as implemented by tUSD8 (USDC FiatTokenV2 style).
interface IERC3009Receive {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @notice A merchant-signed price for one order. Signed off-chain with EIP-712 (domain "Holdfast", "1").
struct Quote {
    /// @dev Receives funds on settle. May be an EOA or an EIP-1271 contract.
    address merchant;
    /// @dev Random 32 bytes chosen by the merchant. Never sequential.
    bytes32 orderId;
    /// @dev tUSD8 base units (6 decimals). Must be > 0 and fit in uint96.
    uint256 amount;
    /// @dev address(0) = anyone may pay; otherwise only this payer.
    address payer;
    /// @dev Unix seconds. `pay` reverts after this.
    uint64 validUntil;
    /// @dev keccak256 of the off-chain order JSON (item, price, delivery terms).
    bytes32 memoHash;
}

/// @notice A merchant's published settlement and delivery rules.
struct Policy {
    /// @dev May settle before the 24 h public window (besides the merchant). 0 = merchant only.
    address keeper;
    /// @dev Floor before any settle, snapshotted into each payment. At most 24 hours.
    uint32 minHoldSeconds;
    /// @dev Finality stage the keeper waits for: 2 = virtualized, 3 = verified (default).
    uint8 settleStage;
    /// @dev Published delivery rule: deliver on Paid at or below this amount.
    uint96 instantDeliveryMax;
    /// @dev Published exposure cap: instant delivery only while a payer's unsettled total is at or below this.
    uint96 maxUnsettledPerPayer;
}

/// @notice Lifecycle of one payment. Moves only None -> Paid -> (Settled | Refunded).
enum State {
    None,
    Paid,
    Settled,
    Refunded
}

/// @notice One payment, packed into two storage slots.
struct Payment {
    address payer;
    uint96 amount;
    uint64 paidAt;
    uint64 paidBlock;
    uint64 releaseAfter;
    State state;
}

/// @title HoldfastEscrow
/// @author Holdfast
/// @notice Non-custodial tUSD8 escrow for QDay Aevum that keeps "Paid" and "Settled" apart.
///         A payment is held here as Paid from its first block. It is released to the merchant
///         (Settled) by the merchant or the merchant's keeper once the Aevum batch holding the
///         payment is verified by QDay's M-of-N validators, and by anyone 24 hours after payment.
/// @dev There is no owner, admin, pause, upgrade, sweep, selfdestruct or delegatecall.
///      Funds can only ever leave to the merchant a payer paid (settle) or back to that payer (refund).
///      Tokens sent to this contract by plain transfer are not tracked by any payment and stay here
///      forever: there is deliberately no function that could move them.
///      `verifiedBatch` in `settle` is the caller's claim of the verified batch it observed. The EVM
///      cannot read Aevum batch status, so the claim is recorded in `Settled` for public audit
///      (`pnpm verify` checks every one against public RPC).
contract HoldfastEscrow is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice After this long, anyone may settle a Paid payment (to its merchant only).
    uint256 public constant PUBLIC_SETTLE_DELAY = 24 hours;
    /// @notice Largest allowed `Policy.minHoldSeconds`.
    uint32 public constant MAX_MIN_HOLD = 24 hours;
    /// @notice Settle stage: batch virtualized.
    uint8 public constant STAGE_VIRTUALIZED = 2;
    /// @notice Settle stage: batch verified (default).
    uint8 public constant STAGE_VERIFIED = 3;

    /// @notice EIP-712 type hash of `Quote`.
    bytes32 public constant QUOTE_TYPEHASH = keccak256(
        "Quote(address merchant,bytes32 orderId,uint256 amount,address payer,uint64 validUntil,bytes32 memoHash)"
    );
    /// @notice EIP-712 type hash of a gasless policy update.
    bytes32 public constant SET_POLICY_TYPEHASH = keccak256(
        "SetPolicy(address merchant,address keeper,uint32 minHoldSeconds,uint8 settleStage,uint96 instantDeliveryMax,uint96 maxUnsettledPerPayer,uint256 nonce,uint256 deadline)"
    );

    /// @notice The settlement token (tUSD8 on Aevum).
    IERC20 public immutable token;

    mapping(bytes32 key => Payment) private _payments;
    mapping(bytes32 key => bool) private _cancelled;
    mapping(address merchant => Policy) private _policies;
    mapping(address merchant => uint256) private _unsettledOf;
    mapping(address merchant => mapping(address payer => uint256)) private _unsettledByPayer;
    mapping(address merchant => uint256) private _policyNonce;
    uint256 private _totalUnsettled;

    /// @notice A quote was paid; funds are held here.
    event Paid(
        address indexed merchant,
        bytes32 indexed orderId,
        address indexed payer,
        uint256 amount,
        bytes32 memoHash,
        uint64 releaseAfter
    );
    /// @notice Funds were released to the merchant. `verifiedBatch` is the caller's finality claim.
    event Settled(
        address indexed merchant,
        bytes32 indexed orderId,
        address indexed payer,
        uint256 amount,
        uint64 verifiedBatch,
        address by
    );
    /// @notice The merchant returned the funds to the original payer.
    event Refunded(address indexed merchant, bytes32 indexed orderId, address indexed payer, uint256 amount);
    /// @notice The merchant cancelled an unpaid quote.
    event QuoteCancelled(address indexed merchant, bytes32 indexed orderId);
    /// @notice A merchant published a new policy.
    event PolicySet(address indexed merchant, Policy policy);

    /// @notice The order was already paid.
    error AlreadyPaid(bytes32 orderId);
    /// @notice The merchant cancelled this quote.
    error QuoteIsCancelled(bytes32 orderId);
    /// @notice `block.timestamp > validUntil`.
    error QuoteExpired(uint64 validUntil);
    /// @notice The merchant signature does not match the quote.
    error InvalidMerchantSignature();
    /// @notice Amount is zero.
    error ZeroAmount();
    /// @notice Amount does not fit in uint96.
    error AmountTooLarge();
    /// @notice Merchant (or token) is the zero address.
    error ZeroAddress();
    /// @notice The quote names a different payer.
    error WrongPayer(address expected, address actual);
    /// @notice The escrow's balance did not rise by exactly the quoted amount.
    error ExactAmountNotReceived(uint256 expected, uint256 received);
    /// @notice The payment is not in the Paid state.
    error NotPaid(bytes32 orderId);
    /// @notice Only merchant or keeper may settle before the public window.
    error NotAuthorizedToSettle(address caller);
    /// @notice The merchant's minimum hold has not elapsed.
    error HoldNotElapsed(uint64 releaseAfter);
    /// @notice Policy values out of range.
    error InvalidPolicy();
    /// @notice A gasless policy signature passed its deadline.
    error SignatureExpired(uint256 deadline);
    /// @notice The gasless policy signature is not the merchant's.
    error InvalidPolicySignature();

    /// @param token_ The settlement token (tUSD8: 0x456569838f1d43009A91ebA4263147Afd7233483 on Aevum).
    constructor(IERC20 token_) EIP712("Holdfast", "1") {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    // ------------------------------------------------------------------ pay

    /// @notice Pay a merchant-signed quote with tokens approved to this contract. Caller is the payer.
    /// @param q The quote.
    /// @param merchantSig The merchant's EIP-712 (or EIP-1271) signature over `q`.
    function pay(Quote calldata q, bytes calldata merchantSig) external nonReentrant {
        uint96 amount = _record(q, merchantSig, msg.sender);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        _checkReceived(before, amount);
    }

    /// @notice Pay a merchant-signed quote with the payer's EIP-3009 `ReceiveWithAuthorization`.
    ///         Anyone (usually a relayer) may submit it; the payer needs no gas.
    /// @dev The signed nonce must be `authorizationNonce(q.merchant, q.orderId)` and `to` must be this
    ///      contract. Because the nonce is per order, the identical signature can be re-submitted after a
    ///      rollback dropped the payment, and can never pay a different order.
    function payWithAuthorization(
        Quote calldata q,
        bytes calldata merchantSig,
        address from,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        bytes32 nonce = authorizationNonce(q.merchant, q.orderId);
        _receive(from, _record(q, merchantSig, from), validAfter, validBefore, nonce, v, r, s);
    }

    // ------------------------------------------------------------------ settle / refund

    /// @notice Release a Paid payment to its merchant.
    /// @dev Before `paidAt + 24h` only the merchant or its policy keeper may call, and only once
    ///      `releaseAfter` has passed. From `paidAt + 24h` anyone may call. Funds go only to the merchant.
    /// @param merchant The merchant of the order.
    /// @param orderId The order.
    /// @param verifiedBatch The verified Aevum batch the caller observed (recorded, audited off-chain).
    function settle(address merchant, bytes32 orderId, uint64 verifiedBatch) external nonReentrant {
        bytes32 key = _key(merchant, orderId);
        if (_payments[key].state != State.Paid) revert NotPaid(orderId);
        uint256 amount = _settleOne(merchant, orderId, key, verifiedBatch);
        token.safeTransfer(merchant, amount);
    }

    /// @notice Settle many orders of one merchant in one transaction (one token transfer).
    /// @dev Orders that are no longer Paid (already settled or refunded, e.g. by a second keeper)
    ///      are skipped, so concurrent keepers never double-settle and never revert on each other.
    ///      Access and hold rules are enforced per order exactly as in `settle`.
    /// @return settled How many orders were settled by this call.
    function settleMany(address merchant, bytes32[] calldata orderIds, uint64 verifiedBatch)
        external
        nonReentrant
        returns (uint256 settled)
    {
        uint256 total = 0;
        for (uint256 i = 0; i < orderIds.length; i++) {
            bytes32 key = _key(merchant, orderIds[i]);
            if (_payments[key].state != State.Paid) continue;
            total += _settleOne(merchant, orderIds[i], key, verifiedBatch);
            settled++;
        }
        if (total > 0) token.safeTransfer(merchant, total);
    }

    /// @notice Merchant returns a Paid payment to its original payer.
    /// @param orderId The order (merchant = msg.sender).
    function refund(bytes32 orderId) external nonReentrant {
        bytes32 key = _key(msg.sender, orderId);
        Payment storage p = _payments[key];
        if (p.state != State.Paid) revert NotPaid(orderId);
        p.state = State.Refunded;
        address payer = p.payer;
        uint256 amount = p.amount;
        _release(msg.sender, payer, amount);
        emit Refunded(msg.sender, orderId, payer, amount);
        token.safeTransfer(payer, amount);
    }

    /// @notice Merchant cancels an unpaid quote so it can never be paid.
    /// @param orderId The order (merchant = msg.sender).
    function cancelQuote(bytes32 orderId) external {
        bytes32 key = _key(msg.sender, orderId);
        if (_payments[key].state != State.None) revert AlreadyPaid(orderId);
        _cancelled[key] = true;
        emit QuoteCancelled(msg.sender, orderId);
    }

    // ------------------------------------------------------------------ policy

    /// @notice Publish the caller's policy.
    function setPolicy(Policy calldata p) external {
        _setPolicy(msg.sender, p);
    }

    /// @notice Publish a merchant's policy from the merchant's EIP-712 signature (gasless for the merchant).
    /// @param merchant The merchant whose policy changes.
    /// @param p The new policy.
    /// @param deadline Unix seconds after which the signature is void.
    /// @param sig The merchant's signature (EOA or EIP-1271) over `policyDigest(merchant, p, policyNonce(merchant), deadline)`.
    function setPolicyWithSig(address merchant, Policy calldata p, uint256 deadline, bytes calldata sig)
        external
    {
        if (block.timestamp > deadline) revert SignatureExpired(deadline);
        bytes32 digest = policyDigest(merchant, p, _policyNonce[merchant], deadline);
        if (!SignatureChecker.isValidSignatureNow(merchant, digest, sig)) revert InvalidPolicySignature();
        _policyNonce[merchant]++;
        _setPolicy(merchant, p);
    }

    // ------------------------------------------------------------------ views

    /// @notice The payment for `(merchant, orderId)` (all zero if unpaid).
    function paymentOf(address merchant, bytes32 orderId) external view returns (Payment memory) {
        return _payments[_key(merchant, orderId)];
    }

    /// @notice The merchant's effective policy. A merchant that never set one gets the defaults:
    ///         no keeper, no minimum hold, settle at Verified, no instant delivery.
    function policyOf(address merchant) public view returns (Policy memory p) {
        p = _policies[merchant];
        if (p.settleStage == 0) p.settleStage = STAGE_VERIFIED;
    }

    /// @notice Whether the merchant cancelled the quote for `orderId`.
    function isQuoteCancelled(address merchant, bytes32 orderId) external view returns (bool) {
        return _cancelled[_key(merchant, orderId)];
    }

    /// @notice The next nonce a merchant's gasless policy signature must use.
    function policyNonce(address merchant) external view returns (uint256) {
        return _policyNonce[merchant];
    }

    /// @notice The EIP-3009 nonce a payer signs to pay `(merchant, orderId)` through this escrow.
    function authorizationNonce(address merchant, bytes32 orderId) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), merchant, orderId));
    }

    /// @notice EIP-712 digest the merchant signs for `q`.
    function quoteDigest(Quote calldata q) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(QUOTE_TYPEHASH, q.merchant, q.orderId, q.amount, q.payer, q.validUntil, q.memoHash)
            )
        );
    }

    /// @notice EIP-712 digest a merchant signs for a gasless policy update.
    function policyDigest(address merchant, Policy calldata p, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    SET_POLICY_TYPEHASH,
                    merchant,
                    p.keeper,
                    p.minHoldSeconds,
                    p.settleStage,
                    p.instantDeliveryMax,
                    p.maxUnsettledPerPayer,
                    nonce,
                    deadline
                )
            )
        );
    }

    /// @notice EIP-712 domain separator (name "Holdfast", version "1", this chain, this contract).
    // solhint-disable-next-line func-name-mixedcase
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice Sum of Paid (not yet settled or refunded) amounts for `merchant`.
    function unsettledOf(address merchant) external view returns (uint256) {
        return _unsettledOf[merchant];
    }

    /// @notice Sum of Paid amounts from `payer` to `merchant`: the exposure the instant-delivery cap bounds.
    function unsettledByPayer(address merchant, address payer) external view returns (uint256) {
        return _unsettledByPayer[merchant][payer];
    }

    /// @notice Sum of all Paid amounts held by the escrow. Invariant: `token.balanceOf(this) >= totalUnsettled()`.
    function totalUnsettled() external view returns (uint256) {
        return _totalUnsettled;
    }

    // ------------------------------------------------------------------ internals

    function _key(address merchant, bytes32 orderId) private pure returns (bytes32) {
        return keccak256(abi.encode(merchant, orderId));
    }

    /// @dev Checks the quote and records the payment (effects before the token pull).
    function _record(Quote calldata q, bytes calldata merchantSig, address payer) private returns (uint96) {
        if (q.merchant == address(0) || payer == address(0)) revert ZeroAddress();
        if (q.amount == 0) revert ZeroAmount();
        if (q.amount > type(uint96).max) revert AmountTooLarge();
        if (block.timestamp > q.validUntil) revert QuoteExpired(q.validUntil);
        if (q.payer != address(0) && q.payer != payer) revert WrongPayer(q.payer, payer);
        bytes32 key = _key(q.merchant, q.orderId);
        if (_payments[key].state != State.None) revert AlreadyPaid(q.orderId);
        if (_cancelled[key]) revert QuoteIsCancelled(q.orderId);
        if (!SignatureChecker.isValidSignatureNow(q.merchant, quoteDigest(q), merchantSig)) {
            revert InvalidMerchantSignature();
        }

        uint96 amount = uint96(q.amount);
        uint64 releaseAfter = uint64(block.timestamp) + policyOf(q.merchant).minHoldSeconds;
        _payments[key] = Payment({
            payer: payer,
            amount: amount,
            paidAt: uint64(block.timestamp),
            paidBlock: uint64(block.number),
            releaseAfter: releaseAfter,
            state: State.Paid
        });
        _unsettledOf[q.merchant] += amount;
        _unsettledByPayer[q.merchant][payer] += amount;
        _totalUnsettled += amount;
        emit Paid(q.merchant, q.orderId, payer, amount, q.memoHash, releaseAfter);
        return amount;
    }

    /// @dev Pulls `amount` with the payer's EIP-3009 authorization and checks exact receipt.
    function _receive(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) private {
        uint256 before = token.balanceOf(address(this));
        IERC3009Receive(address(token))
            .receiveWithAuthorization(from, address(this), amount, validAfter, validBefore, nonce, v, r, s);
        _checkReceived(before, amount);
    }

    function _checkReceived(uint256 before, uint256 amount) private view {
        uint256 received = token.balanceOf(address(this)) - before;
        if (received != amount) revert ExactAmountNotReceived(amount, received);
    }

    /// @dev Access + hold checks and effects for one Paid order. Caller transfers the returned amount.
    function _settleOne(address merchant, bytes32 orderId, bytes32 key, uint64 verifiedBatch)
        private
        returns (uint256 amount)
    {
        Payment storage p = _payments[key];
        if (block.timestamp < uint256(p.paidAt) + PUBLIC_SETTLE_DELAY) {
            if (msg.sender != merchant && msg.sender != _policies[merchant].keeper) {
                revert NotAuthorizedToSettle(msg.sender);
            }
            if (block.timestamp < p.releaseAfter) revert HoldNotElapsed(p.releaseAfter);
        }
        p.state = State.Settled;
        amount = p.amount;
        address payer = p.payer;
        _release(merchant, payer, amount);
        emit Settled(merchant, orderId, payer, amount, verifiedBatch, msg.sender);
    }

    function _release(address merchant, address payer, uint256 amount) private {
        _unsettledOf[merchant] -= amount;
        _unsettledByPayer[merchant][payer] -= amount;
        _totalUnsettled -= amount;
    }

    function _setPolicy(address merchant, Policy calldata p) private {
        if (p.minHoldSeconds > MAX_MIN_HOLD) revert InvalidPolicy();
        if (p.settleStage != STAGE_VIRTUALIZED && p.settleStage != STAGE_VERIFIED) revert InvalidPolicy();
        _policies[merchant] = p;
        emit PolicySet(merchant, p);
    }
}
