// SPDX-License-Identifier: Apache-2.0
//! DEMO-ONLY reference channel contract for the draft Stellar binding of the
//! x402 `batch-settlement` scheme (`drafts/scheme_batch_settlement_stellar.md`).
//!
//! Unaudited. Testnet only. Not for value (gates G-VALUE, G-CRYPTO).
//!
//! One contract instance holds many channels, keyed by `channel_id`, so one
//! `claim` call can redeem vouchers from many channels and pays each
//! `(receiver, token)` pair with one token transfer.
//!
//! A claim row names the payer-signed voucher ceiling (`max_claimable_amount`)
//! and the new `total_claimed` the receiver side chooses within it (dynamic
//! pricing: the actual charge may be lower than the ceiling). The batch is
//! authorized by one ed25519 signature from the channels' shared
//! `receiver_authorizer`, so any account can relay it.
//!
//! Vouchers are raw ed25519 signatures over a fixed byte layout, checked with
//! `env.crypto().ed25519_verify`. They are not Soroban authorization entries
//! and carry no `signatureExpirationLedger`, so the host's auth-entry
//! expiration ceiling (`max_entry_ttl - 1` ledgers) does not apply to them.
//! Redemption is bounded by the channel's own state: a payer-started
//! withdrawal with a fixed delay, or a receiver-signed cooperative refund.
//!
//! Byte layouts (all integers big-endian):
//!
//! ```text
//! channel_id = sha256( "x402-batch-settlement:stellar:channel:v1"
//!                      || network_id[32] || xdr(ScVal contract address)
//!                      || xdr(payer) || payer_authorizer[32]
//!                      || xdr(receiver) || receiver_authorizer[32]
//!                      || xdr(token) || u64(withdraw_delay) || salt[32] )
//! voucher    = "x402-batch-settlement:stellar:voucher:v1"
//!              || network_id[32] || xdr(contract) || channel_id[32]
//!              || i128(max_claimable_amount)
//! refund     = "x402-batch-settlement:stellar:refund:v1"
//!              || network_id[32] || xdr(contract) || channel_id[32]
//!              || u64(nonce) || i128(amount)
//! claim      = "x402-batch-settlement:stellar:claim:v1"
//!              || network_id[32] || xdr(contract)
//!              || for each row: channel_id[32] || i128(total_claimed)
//! ```
//!
//! The semantics follow the EVM binding (`balance`, `totalClaimed`,
//! `withdrawRequestedAt`, `refundNonce`) and were informed by reading
//! `stellar-experimental/one-way-channel` (Apache-2.0). No code was copied.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Map, Vec,
};

pub const CHANNEL_DOMAIN: &[u8] = b"x402-batch-settlement:stellar:channel:v1";
pub const VOUCHER_DOMAIN: &[u8] = b"x402-batch-settlement:stellar:voucher:v1";
pub const REFUND_DOMAIN: &[u8] = b"x402-batch-settlement:stellar:refund:v1";
pub const CLAIM_DOMAIN: &[u8] = b"x402-batch-settlement:stellar:claim:v1";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    ChannelNotFound = 1,
    NonPositiveAmount = 2,
    WithdrawDelayOutOfRange = 3,
    CumulativeExceedsBalance = 4,
    RefundNonceMismatch = 5,
    WithdrawNotRequested = 6,
    WithdrawDelayNotElapsed = 7,
    WithdrawAlreadyRequested = 8,
    InvalidBounds = 9,
    EmptyClaims = 10,
    ClaimExceedsVoucher = 11,
    AuthorizerMismatch = 12,
}

/// Immutable channel configuration. Its fields are hashed into `channel_id`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChannelConfig {
    /// Funds deposits; receives refunds and withdrawals. Any Soroban address.
    pub payer: Address,
    /// Raw ed25519 public key that signs vouchers.
    pub payer_authorizer: BytesN<32>,
    /// Final payment destination (`payTo`).
    pub receiver: Address,
    /// Raw ed25519 public key that signs cooperative refunds.
    pub receiver_authorizer: BytesN<32>,
    /// SEP-41 token contract (`asset`).
    pub token: Address,
    /// Seconds between `initiate_withdraw` and `finalize_withdraw`.
    pub withdraw_delay: u64,
    /// Client-chosen value that separates channels with equal parameters.
    pub salt: BytesN<32>,
}

/// Mutable channel state, stored under `DataKey::Channel(channel_id)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Channel {
    pub config: ChannelConfig,
    /// Deposits minus refunds and withdrawals. Includes claimed amounts.
    pub balance: i128,
    /// Cumulative amount paid to the receiver.
    pub total_claimed: i128,
    /// Ledger close time (unix seconds) of `initiate_withdraw`, or 0.
    pub withdraw_requested_at: u64,
    /// Next nonce a cooperative refund must carry.
    pub refund_nonce: u64,
}

/// One row of a batched claim.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VoucherClaim {
    pub channel_id: BytesN<32>,
    /// Payer-signed cumulative ceiling.
    pub max_claimable_amount: i128,
    /// Payer's ed25519 signature over the voucher message for `max_claimable_amount`.
    pub signature: BytesN<64>,
    /// New cumulative total to pay the receiver; `<= max_claimable_amount`.
    pub total_claimed: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Bounds,
    Channel(BytesN<32>),
}

#[contractevent(topics = ["x402bs", "deposited"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub channel_id: BytesN<32>,
    pub amount: i128,
    pub balance: i128,
}

#[contractevent(topics = ["x402bs", "claimed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claimed {
    #[topic]
    pub channel_id: BytesN<32>,
    pub delta: i128,
    pub total_claimed: i128,
}

#[contractevent(topics = ["x402bs", "refunded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub channel_id: BytesN<32>,
    pub amount: i128,
    pub nonce: u64,
}

#[contractevent(topics = ["x402bs", "withdraw_requested"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawRequested {
    #[topic]
    pub channel_id: BytesN<32>,
    pub requested_at: u64,
}

#[contractevent(topics = ["x402bs", "withdrawn"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub channel_id: BytesN<32>,
    pub amount: i128,
}

fn contract_prefix(env: &Env, domain: &[u8]) -> Bytes {
    let mut b = Bytes::from_slice(env, domain);
    b.append(&env.ledger().network_id().into());
    b.append(&env.current_contract_address().to_xdr(env));
    b
}

fn i128_be(env: &Env, v: i128) -> Bytes {
    Bytes::from_array(env, &v.to_be_bytes())
}

fn u64_be(env: &Env, v: u64) -> Bytes {
    Bytes::from_array(env, &v.to_be_bytes())
}

fn compute_channel_id(env: &Env, c: &ChannelConfig) -> BytesN<32> {
    let mut b = contract_prefix(env, CHANNEL_DOMAIN);
    b.append(&c.payer.clone().to_xdr(env));
    b.append(&c.payer_authorizer.clone().into());
    b.append(&c.receiver.clone().to_xdr(env));
    b.append(&c.receiver_authorizer.clone().into());
    b.append(&c.token.clone().to_xdr(env));
    b.append(&u64_be(env, c.withdraw_delay));
    b.append(&c.salt.clone().into());
    env.crypto().sha256(&b).into()
}

fn build_voucher_message(env: &Env, channel_id: &BytesN<32>, max_claimable_amount: i128) -> Bytes {
    let mut b = contract_prefix(env, VOUCHER_DOMAIN);
    b.append(&channel_id.clone().into());
    b.append(&i128_be(env, max_claimable_amount));
    b
}

fn build_refund_message(env: &Env, channel_id: &BytesN<32>, nonce: u64, amount: i128) -> Bytes {
    let mut b = contract_prefix(env, REFUND_DOMAIN);
    b.append(&channel_id.clone().into());
    b.append(&u64_be(env, nonce));
    b.append(&i128_be(env, amount));
    b
}

fn build_claim_message(env: &Env, claims: &Vec<VoucherClaim>) -> Bytes {
    let mut b = contract_prefix(env, CLAIM_DOMAIN);
    for c in claims.iter() {
        b.append(&c.channel_id.into());
        b.append(&i128_be(env, c.total_claimed));
    }
    b
}

fn bump_channel(env: &Env, key: &DataKey) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max / 2, max);
}

fn load(env: &Env, channel_id: &BytesN<32>) -> Channel {
    env.storage()
        .persistent()
        .get(&DataKey::Channel(channel_id.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::ChannelNotFound))
}

fn store(env: &Env, channel_id: &BytesN<32>, ch: &Channel) {
    let key = DataKey::Channel(channel_id.clone());
    env.storage().persistent().set(&key, ch);
    bump_channel(env, &key);
}

#[contract]
pub struct BatchSettlementChannels;

#[contractimpl]
impl BatchSettlementChannels {
    /// `min_withdraw_delay`/`max_withdraw_delay` bound `ChannelConfig.withdraw_delay`
    /// in seconds. The x402 conformance range is 900..=2592000; a testnet
    /// deployment may use a lower minimum so the e2e can finish quickly.
    pub fn __constructor(env: Env, min_withdraw_delay: u64, max_withdraw_delay: u64) {
        if min_withdraw_delay == 0 || min_withdraw_delay > max_withdraw_delay {
            panic_with_error!(&env, Error::InvalidBounds);
        }
        env.storage()
            .instance()
            .set(&DataKey::Bounds, &(min_withdraw_delay, max_withdraw_delay));
    }

    pub fn withdraw_delay_bounds(env: Env) -> (u64, u64) {
        env.storage().instance().get(&DataKey::Bounds).unwrap()
    }

    pub fn channel_id(env: Env, config: ChannelConfig) -> BytesN<32> {
        compute_channel_id(&env, &config)
    }

    pub fn channel(env: Env, channel_id: BytesN<32>) -> Option<Channel> {
        env.storage().persistent().get(&DataKey::Channel(channel_id))
    }

    pub fn voucher_message(env: Env, channel_id: BytesN<32>, max_claimable_amount: i128) -> Bytes {
        build_voucher_message(&env, &channel_id, max_claimable_amount)
    }

    pub fn refund_message(env: Env, channel_id: BytesN<32>, nonce: u64, amount: i128) -> Bytes {
        build_refund_message(&env, &channel_id, nonce, amount)
    }

    pub fn claim_message(env: Env, claims: Vec<VoucherClaim>) -> Bytes {
        build_claim_message(&env, &claims)
    }

    /// Opens a channel on first deposit, tops it up afterwards. Needs the
    /// payer's authorization (a short-lived auth entry, signed at request time).
    pub fn deposit(env: Env, config: ChannelConfig, amount: i128) -> BytesN<32> {
        if amount <= 0 {
            panic_with_error!(&env, Error::NonPositiveAmount);
        }
        let (lo, hi) = Self::withdraw_delay_bounds(env.clone());
        if config.withdraw_delay < lo || config.withdraw_delay > hi {
            panic_with_error!(&env, Error::WithdrawDelayOutOfRange);
        }
        config.payer.require_auth();
        let id = compute_channel_id(&env, &config);
        let key = DataKey::Channel(id.clone());
        let mut ch: Channel = env.storage().persistent().get(&key).unwrap_or(Channel {
            config: config.clone(),
            balance: 0,
            total_claimed: 0,
            withdraw_requested_at: 0,
            refund_nonce: 0,
        });
        token::Client::new(&env, &config.token).transfer(
            &config.payer,
            env.current_contract_address(),
            &amount,
        );
        ch.balance += amount;
        store(&env, &id, &ch);
        env.storage()
            .instance()
            .extend_ttl(env.storage().max_ttl() / 2, env.storage().max_ttl());
        Deposited {
            channel_id: id.clone(),
            amount,
            balance: ch.balance,
        }
        .publish(&env);
        id
    }

    /// Redeems vouchers from one or more channels that share one
    /// `receiver_authorizer`. `authorizer_signature` is that key's ed25519
    /// signature over the claim message, so any account can relay the call.
    /// For each row: the payer's voucher must verify for
    /// `max_claimable_amount`, and `total_claimed <= max_claimable_amount`
    /// and `<= balance`. A row at or below the current `total_claimed` is a
    /// no-op (stale or replayed). Each `(receiver, token)` pair is paid with
    /// one transfer. Returns the total paid out.
    pub fn claim(env: Env, claims: Vec<VoucherClaim>, authorizer_signature: BytesN<64>) -> i128 {
        if claims.is_empty() {
            panic_with_error!(&env, Error::EmptyClaims);
        }
        let authorizer = load(&env, &claims.get_unchecked(0).channel_id)
            .config
            .receiver_authorizer;
        for c in claims.iter() {
            if load(&env, &c.channel_id).config.receiver_authorizer != authorizer {
                panic_with_error!(&env, Error::AuthorizerMismatch);
            }
        }
        let msg = build_claim_message(&env, &claims);
        env.crypto()
            .ed25519_verify(&authorizer, &msg, &authorizer_signature);

        let mut payouts: Map<(Address, Address), i128> = Map::new(&env);
        let mut total: i128 = 0;
        for c in claims.iter() {
            let mut ch = load(&env, &c.channel_id);
            if c.total_claimed <= ch.total_claimed {
                continue;
            }
            if c.total_claimed > c.max_claimable_amount {
                panic_with_error!(&env, Error::ClaimExceedsVoucher);
            }
            if c.total_claimed > ch.balance {
                panic_with_error!(&env, Error::CumulativeExceedsBalance);
            }
            let vmsg = build_voucher_message(&env, &c.channel_id, c.max_claimable_amount);
            env.crypto()
                .ed25519_verify(&ch.config.payer_authorizer, &vmsg, &c.signature);
            let delta = c.total_claimed - ch.total_claimed;
            ch.total_claimed = c.total_claimed;
            store(&env, &c.channel_id, &ch);
            Claimed {
                channel_id: c.channel_id.clone(),
                delta,
                total_claimed: ch.total_claimed,
            }
            .publish(&env);
            let k = (ch.config.receiver.clone(), ch.config.token.clone());
            payouts.set(k.clone(), payouts.get(k).unwrap_or(0) + delta);
            total += delta;
        }
        let this = env.current_contract_address();
        for ((receiver, tok), amt) in payouts.iter() {
            token::Client::new(&env, &tok).transfer(&this, &receiver, &amt);
        }
        total
    }

    /// Cooperative refund of up to `amount` of unclaimed escrow to the payer,
    /// consented to by the receiver authorizer's ed25519 signature over the
    /// refund message. Relay-friendly. The nonce advances even when nothing
    /// is left to refund. Returns the amount refunded.
    pub fn refund(env: Env, channel_id: BytesN<32>, amount: i128, nonce: u64, signature: BytesN<64>) -> i128 {
        if amount <= 0 {
            panic_with_error!(&env, Error::NonPositiveAmount);
        }
        let mut ch = load(&env, &channel_id);
        if nonce != ch.refund_nonce {
            panic_with_error!(&env, Error::RefundNonceMismatch);
        }
        let msg = build_refund_message(&env, &channel_id, nonce, amount);
        env.crypto()
            .ed25519_verify(&ch.config.receiver_authorizer, &msg, &signature);
        ch.refund_nonce += 1;
        let available = ch.balance - ch.total_claimed;
        let pay = if amount < available { amount } else { available };
        ch.balance -= pay;
        if ch.balance == ch.total_claimed {
            ch.withdraw_requested_at = 0;
        }
        store(&env, &channel_id, &ch);
        if pay > 0 {
            token::Client::new(&env, &ch.config.token).transfer(
                &env.current_contract_address(),
                &ch.config.payer,
                &pay,
            );
        }
        Refunded {
            channel_id,
            amount: pay,
            nonce,
        }
        .publish(&env);
        pay
    }

    /// Payer escape hatch, step 1: starts the withdraw delay. The receiver can
    /// still claim during the delay.
    pub fn initiate_withdraw(env: Env, channel_id: BytesN<32>) -> u64 {
        let mut ch = load(&env, &channel_id);
        ch.config.payer.require_auth();
        if ch.withdraw_requested_at != 0 {
            panic_with_error!(&env, Error::WithdrawAlreadyRequested);
        }
        let now = env.ledger().timestamp();
        ch.withdraw_requested_at = now;
        store(&env, &channel_id, &ch);
        WithdrawRequested {
            channel_id,
            requested_at: now,
        }
        .publish(&env);
        now
    }

    /// Payer escape hatch, step 2: after the delay, returns all unclaimed
    /// escrow to the payer. Permissionless (funds only go to the payer).
    /// Afterwards `balance == total_claimed`, so no voucher can be claimed.
    pub fn finalize_withdraw(env: Env, channel_id: BytesN<32>) -> i128 {
        let mut ch = load(&env, &channel_id);
        if ch.withdraw_requested_at == 0 {
            panic_with_error!(&env, Error::WithdrawNotRequested);
        }
        if env.ledger().timestamp() < ch.withdraw_requested_at.saturating_add(ch.config.withdraw_delay) {
            panic_with_error!(&env, Error::WithdrawDelayNotElapsed);
        }
        let pay = ch.balance - ch.total_claimed;
        ch.balance = ch.total_claimed;
        ch.withdraw_requested_at = 0;
        store(&env, &channel_id, &ch);
        if pay > 0 {
            token::Client::new(&env, &ch.config.token).transfer(
                &env.current_contract_address(),
                &ch.config.payer,
                &pay,
            );
        }
        Withdrawn {
            channel_id,
            amount: pay,
        }
        .publish(&env);
        pay
    }
}

#[cfg(test)]
mod test;
