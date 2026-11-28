// SPDX-License-Identifier: Apache-2.0
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Bytes, BytesN, Env,
};
use std::{format, string::String, vec::Vec as StdVec};

const MIN_DELAY: u64 = 900;
const MAX_DELAY: u64 = 2_592_000;

struct Fx {
    env: Env,
    id: Address,
    client: BatchSettlementChannelsClient<'static>,
    token: Address,
    payer: Address,
    receiver: Address,
    payer_key: SigningKey,
    receiver_key: SigningKey,
}

fn testnet_network_id(env: &Env) -> BytesN<32> {
    env.crypto()
        .sha256(&Bytes::from_slice(env, b"Test SDF Network ; September 2015"))
        .into()
}

fn setup() -> Fx {
    let env = Env::default();
    env.mock_all_auths();
    let nid = testnet_network_id(&env);
    env.ledger().with_mut(|l| {
        l.network_id = nid.to_array();
        l.sequence_number = 1_000;
        l.timestamp = 1_760_000_000;
        l.min_persistent_entry_ttl = 4_096;
        l.max_entry_ttl = 3_110_400;
    });
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token = sac.address();
    let payer = Address::generate(&env);
    let receiver = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&payer, &1_000_000);
    let id = env.register(BatchSettlementChannels, (MIN_DELAY, MAX_DELAY));
    let client = BatchSettlementChannelsClient::new(&env, &id);
    Fx {
        env,
        id,
        client,
        token,
        payer,
        receiver,
        payer_key: SigningKey::from_bytes(&[7u8; 32]),
        receiver_key: SigningKey::from_bytes(&[9u8; 32]),
    }
}

fn pk(env: &Env, k: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &k.verifying_key().to_bytes())
}

fn to_vec(b: &Bytes) -> StdVec<u8> {
    let mut v = std::vec![0u8; b.len() as usize];
    b.copy_into_slice(&mut v);
    v
}

fn sign(env: &Env, k: &SigningKey, msg: &Bytes) -> BytesN<64> {
    BytesN::from_array(env, &k.sign(&to_vec(msg)).to_bytes())
}

fn config(f: &Fx, salt: u8) -> ChannelConfig {
    ChannelConfig {
        payer: f.payer.clone(),
        payer_authorizer: pk(&f.env, &f.payer_key),
        receiver: f.receiver.clone(),
        receiver_authorizer: pk(&f.env, &f.receiver_key),
        token: f.token.clone(),
        withdraw_delay: 3_600,
        salt: BytesN::from_array(&f.env, &[salt; 32]),
    }
}

fn voucher(f: &Fx, cid: &BytesN<32>, amount: i128) -> VoucherClaim {
    let msg = f.client.voucher_message(cid, &amount);
    VoucherClaim {
        channel_id: cid.clone(),
        max_claimable_amount: amount,
        signature: sign(&f.env, &f.payer_key, &msg),
        total_claimed: amount,
    }
}

fn claim_sig(f: &Fx, rows: &Vec<VoucherClaim>) -> BytesN<64> {
    sign(&f.env, &f.receiver_key, &f.client.claim_message(rows))
}

fn claim(f: &Fx, rows: Vec<VoucherClaim>) -> i128 {
    let s = claim_sig(f, &rows);
    f.client.claim(&rows, &s)
}

fn try_claim(f: &Fx, rows: Vec<VoucherClaim>) -> bool {
    let s = claim_sig(f, &rows);
    f.client.try_claim(&rows, &s).is_ok()
}

fn claim_err(f: &Fx, rows: Vec<VoucherClaim>) -> soroban_sdk::Error {
    let s = claim_sig(f, &rows);
    match f.client.try_claim(&rows, &s) {
        Err(Ok(e)) => e,
        other => panic!("expected contract error, got {other:?}"),
    }
}

fn refund_sig(f: &Fx, cid: &BytesN<32>, nonce: u64, amount: i128) -> BytesN<64> {
    let msg = f.client.refund_message(cid, &nonce, &amount);
    sign(&f.env, &f.receiver_key, &msg)
}

fn bal(f: &Fx, a: &Address) -> i128 {
    TokenClient::new(&f.env, &f.token).balance(a)
}

#[test]
fn channel_id_is_deterministic_and_salt_separated() {
    let f = setup();
    let a = f.client.channel_id(&config(&f, 1));
    assert_eq!(a, f.client.channel_id(&config(&f, 1)));
    assert_ne!(a, f.client.channel_id(&config(&f, 2)));
    let mut c = config(&f, 1);
    c.withdraw_delay = 3_601;
    assert_ne!(a, f.client.channel_id(&c));
}

#[test]
fn deposit_opens_then_tops_up() {
    let f = setup();
    let cfg = config(&f, 1);
    let cid = f.client.deposit(&cfg, &10_000);
    assert_eq!(cid, f.client.channel_id(&cfg));
    f.client.deposit(&cfg, &5_000);
    let ch = f.client.channel(&cid).unwrap();
    assert_eq!(ch.balance, 15_000);
    assert_eq!(ch.total_claimed, 0);
    assert_eq!(bal(&f, &f.id), 15_000);
    assert_eq!(bal(&f, &f.payer), 985_000);
}

#[test]
fn deposit_rejects_delay_outside_bounds() {
    let f = setup();
    let mut cfg = config(&f, 1);
    cfg.withdraw_delay = MIN_DELAY - 1;
    assert_eq!(
        f.client.try_deposit(&cfg, &1).err().unwrap().unwrap(),
        Error::WithdrawDelayOutOfRange.into()
    );
    cfg.withdraw_delay = MAX_DELAY + 1;
    assert_eq!(
        f.client.try_deposit(&cfg, &1).err().unwrap().unwrap(),
        Error::WithdrawDelayOutOfRange.into()
    );
    cfg.withdraw_delay = 3_600;
    assert_eq!(
        f.client.try_deposit(&cfg, &0).err().unwrap().unwrap(),
        Error::NonPositiveAmount.into()
    );
}

#[test]
fn claim_pays_delta_and_replay_is_noop() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let v3 = voucher(&f, &cid, 3_000);
    assert_eq!(claim(&f, vec![&f.env, v3.clone()]), 3_000);
    assert_eq!(bal(&f, &f.receiver), 3_000);
    // Replaying the same voucher, or an older lower one, moves nothing.
    assert_eq!(claim(&f, vec![&f.env, v3]), 0);
    assert_eq!(claim(&f, vec![&f.env, voucher(&f, &cid, 1_000)]), 0);
    assert_eq!(claim(&f, vec![&f.env, voucher(&f, &cid, 7_500)]), 4_500);
    let ch = f.client.channel(&cid).unwrap();
    assert_eq!((ch.balance, ch.total_claimed), (10_000, 7_500));
    assert_eq!(bal(&f, &f.receiver), 7_500);
    assert_eq!(bal(&f, &f.id), 2_500);
}

#[test]
fn claim_batches_channels_into_one_transfer_per_receiver() {
    let f = setup();
    let a = f.client.deposit(&config(&f, 1), &10_000);
    let b = f.client.deposit(&config(&f, 2), &10_000);
    let paid = claim(&f, vec![&f.env, voucher(&f, &a, 1_000), voucher(&f, &b, 2_000)]);
    assert_eq!(paid, 3_000);
    assert_eq!(bal(&f, &f.receiver), 3_000);
}

#[test]
fn claim_rejects_bad_signature() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let mut v = voucher(&f, &cid, 3_000);
    v.max_claimable_amount = 4_000; // signature was for 3_000
    assert!(!try_claim(&f, vec![&f.env, v]));
    // A voucher signed by the wrong key.
    let msg = f.client.voucher_message(&cid, &3_000);
    let bad = VoucherClaim {
        channel_id: cid.clone(),
        max_claimable_amount: 3_000,
        signature: sign(&f.env, &f.receiver_key, &msg),
        total_claimed: 3_000,
    };
    assert!(!try_claim(&f, vec![&f.env, bad]));
    assert_eq!(bal(&f, &f.receiver), 0);
}

#[test]
fn voucher_does_not_replay_across_channels() {
    let f = setup();
    let a = f.client.deposit(&config(&f, 1), &10_000);
    let b = f.client.deposit(&config(&f, 2), &10_000);
    let mut v = voucher(&f, &a, 3_000);
    v.channel_id = b;
    assert!(!try_claim(&f, vec![&f.env, v]));
}

#[test]
fn voucher_does_not_replay_across_deployments() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let v = voucher(&f, &cid, 3_000);
    // Second deployment, same config: same deposit, different contract address in the message.
    let id2 = f.env.register(BatchSettlementChannels, (MIN_DELAY, MAX_DELAY));
    let c2 = BatchSettlementChannelsClient::new(&f.env, &id2);
    let cid2 = c2.deposit(&config(&f, 1), &10_000);
    assert_ne!(cid, cid2);
    let replay = VoucherClaim {
        channel_id: cid2,
        ..v
    };
    assert!(c2
        .try_claim(
            &vec![&f.env, replay.clone()],
            &sign(&f.env, &f.receiver_key, &c2.claim_message(&vec![&f.env, replay]))
        )
        .is_err());
}

#[test]
fn claim_rejects_above_balance_and_empty() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    assert_eq!(
        claim_err(&f, vec![&f.env, voucher(&f, &cid, 10_001)]),
        Error::CumulativeExceedsBalance.into()
    );
    let r = f
        .client
        .try_claim(&Vec::new(&f.env), &BytesN::from_array(&f.env, &[0u8; 64]));
    assert_eq!(r.err().unwrap().unwrap(), Error::EmptyClaims.into());
    let unknown = BytesN::from_array(&f.env, &[0u8; 32]);
    assert_eq!(
        claim_err(&f, vec![&f.env, voucher(&f, &unknown, 1)]),
        Error::ChannelNotFound.into()
    );
}

#[test]
fn voucher_has_no_ledger_expiry() {
    // Signed now, redeemed ~170 days later (2.9M ledgers, still inside the
    // entry TTL the contract sets). Nothing in the voucher refers to a ledger.
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let v = voucher(&f, &cid, 6_000);
    f.env.ledger().with_mut(|l| {
        l.sequence_number += 2_900_000;
        l.timestamp += 2_900_000 * 5;
    });
    assert_eq!(claim(&f, vec![&f.env, v]), 6_000);
}

#[test]
fn cooperative_refund_with_nonce() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    claim(&f, vec![&f.env, voucher(&f, &cid, 4_000)]);
    let sig = refund_sig(&f, &cid, 0, 1_000);
    assert_eq!(f.client.refund(&cid, &1_000, &0, &sig), 1_000);
    // Same signature again: nonce has moved on.
    let r = f.client.try_refund(&cid, &1_000, &0, &sig);
    assert_eq!(r.err().unwrap().unwrap(), Error::RefundNonceMismatch.into());
    // Payer-signed refund (wrong key) fails.
    let msg = f.client.refund_message(&cid, &1, &1_000);
    assert!(f
        .client
        .try_refund(&cid, &1_000, &1, &sign(&f.env, &f.payer_key, &msg))
        .is_err());
    // A full refund is capped at unclaimed escrow.
    let sig = refund_sig(&f, &cid, 1, 1_000_000);
    assert_eq!(f.client.refund(&cid, &1_000_000, &1, &sig), 5_000);
    let ch = f.client.channel(&cid).unwrap();
    assert_eq!((ch.balance, ch.total_claimed, ch.refund_nonce), (4_000, 4_000, 2));
    assert_eq!(bal(&f, &f.payer), 1_000_000 - 4_000);
    // Nothing left: the nonce still advances.
    let sig = refund_sig(&f, &cid, 2, 1);
    assert_eq!(f.client.refund(&cid, &1, &2, &sig), 0);
    assert_eq!(f.client.channel(&cid).unwrap().refund_nonce, 3);
}

#[test]
fn refund_signature_is_not_a_voucher() {
    // Cross-function replay: a refund signature cannot be used as a voucher,
    // even if the same key signs both.
    let f = setup();
    let mut cfg = config(&f, 1);
    cfg.receiver_authorizer = pk(&f.env, &f.payer_key);
    let cid = f.client.deposit(&cfg, &10_000);
    let msg = f.client.refund_message(&cid, &0, &3_000);
    let s = sign(&f.env, &f.payer_key, &msg);
    let v = VoucherClaim {
        channel_id: cid,
        max_claimable_amount: 3_000,
        signature: s,
        total_claimed: 3_000,
    };
    assert!(!try_claim(&f, vec![&f.env, v]));
}

#[test]
fn timed_withdrawal_after_delay() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let v = voucher(&f, &cid, 2_500);
    let r = f.client.try_finalize_withdraw(&cid);
    assert_eq!(r.err().unwrap().unwrap(), Error::WithdrawNotRequested.into());
    f.client.initiate_withdraw(&cid);
    let r = f.client.try_initiate_withdraw(&cid);
    assert_eq!(r.err().unwrap().unwrap(), Error::WithdrawAlreadyRequested.into());
    f.env.ledger().with_mut(|l| l.timestamp += 3_599);
    let r = f.client.try_finalize_withdraw(&cid);
    assert_eq!(r.err().unwrap().unwrap(), Error::WithdrawDelayNotElapsed.into());
    // The receiver can still claim during the delay.
    assert_eq!(claim(&f, vec![&f.env, v]), 2_500);
    f.env.ledger().with_mut(|l| l.timestamp += 1);
    assert_eq!(f.client.finalize_withdraw(&cid), 7_500);
    assert_eq!(bal(&f, &f.payer), 1_000_000 - 2_500);
    // Escrow drained: any newer voucher is now above balance.
    assert_eq!(
        claim_err(&f, vec![&f.env, voucher(&f, &cid, 3_000)]),
        Error::CumulativeExceedsBalance.into()
    );
    // The channel can be reused by topping up.
    f.client.deposit(&config(&f, 1), &1_000);
    assert_eq!(claim(&f, vec![&f.env, voucher(&f, &cid, 3_000)]), 500);
}

#[test]
fn initiate_withdraw_needs_payer_auth() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    f.client.initiate_withdraw(&cid);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.payer);
}

#[test]
fn claim_takes_actual_charge_below_ceiling() {
    // Dynamic pricing: the payer signed a ceiling of 5_000; the server charged 4_200.
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let mut v = voucher(&f, &cid, 5_000);
    v.total_claimed = 4_200;
    assert_eq!(claim(&f, vec![&f.env, v.clone()]), 4_200);
    assert_eq!(f.client.channel(&cid).unwrap().total_claimed, 4_200);
    // Above the signed ceiling is refused.
    v.total_claimed = 5_001;
    assert_eq!(claim_err(&f, vec![&f.env, v]), Error::ClaimExceedsVoucher.into());
}

#[test]
fn claim_needs_receiver_authorizer_signature() {
    let f = setup();
    let cid = f.client.deposit(&config(&f, 1), &10_000);
    let rows = vec![&f.env, voucher(&f, &cid, 3_000)];
    // Signed by the payer key instead of the receiver authorizer.
    let wrong = sign(&f.env, &f.payer_key, &f.client.claim_message(&rows));
    assert!(f.client.try_claim(&rows, &wrong).is_err());
    // Authorizer signature over different totals does not carry over.
    let mut other = rows.clone();
    let mut r0 = other.get_unchecked(0);
    r0.total_claimed = 2_000;
    other.set(0, r0);
    let sig_other = claim_sig(&f, &other);
    assert!(f.client.try_claim(&rows, &sig_other).is_err());
    assert_eq!(bal(&f, &f.receiver), 0);
}

#[test]
fn claim_batch_rejects_mixed_authorizers() {
    let f = setup();
    let a = f.client.deposit(&config(&f, 1), &10_000);
    let mut cfg = config(&f, 2);
    cfg.receiver_authorizer = pk(&f.env, &SigningKey::from_bytes(&[11u8; 32]));
    let b = f.client.deposit(&cfg, &10_000);
    assert_eq!(
        claim_err(&f, vec![&f.env, voucher(&f, &a, 1), voucher(&f, &b, 1)]),
        Error::AuthorizerMismatch.into()
    );
}

#[test]
fn bad_constructor_bounds_rejected() {
    let env = Env::default();
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(BatchSettlementChannels, (10u64, 5u64));
    }));
    assert!(r.is_err());
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Cross-language vectors for the TypeScript encoder (`src/encoding.ts`).
/// `UPDATE_VECTORS=1 cargo test` rewrites the file; otherwise it must match.
#[test]
fn vectors_match_fixture() {
    let f = setup();
    let cfg = config(&f, 1);
    let cid = f.client.channel_id(&cfg);
    let vmsg = f.client.voucher_message(&cid, &1_234_567);
    let rmsg = f.client.refund_message(&cid, &3, &250);
    let vsig = sign(&f.env, &f.payer_key, &vmsg);
    let rows = vec![
        &f.env,
        VoucherClaim {
            channel_id: cid.clone(),
            max_claimable_amount: 1_234_567,
            signature: vsig.clone(),
            total_claimed: 1_000_000,
        },
    ];
    let cmsg = f.client.claim_message(&rows);
    let x = |a: &Address| hex(&to_vec(&a.clone().to_xdr(&f.env)));
    let json = format!(
        concat!(
            "{{\n",
            "  \"comment\": \"Generated by contracts/channel/src/test.rs vectors_match_fixture. Do not edit by hand.\",\n",
            "  \"networkId\": \"{}\",\n",
            "  \"contractXdr\": \"{}\",\n",
            "  \"config\": {{\n",
            "    \"payerXdr\": \"{}\",\n",
            "    \"payerAuthorizer\": \"{}\",\n",
            "    \"receiverXdr\": \"{}\",\n",
            "    \"receiverAuthorizer\": \"{}\",\n",
            "    \"tokenXdr\": \"{}\",\n",
            "    \"withdrawDelay\": {},\n",
            "    \"salt\": \"{}\"\n",
            "  }},\n",
            "  \"payerAuthorizerSeed\": \"{}\",\n",
            "  \"channelId\": \"{}\",\n",
            "  \"voucher\": {{ \"maxClaimableAmount\": \"1234567\", \"message\": \"{}\", \"signature\": \"{}\" }},\n",
            "  \"refund\": {{ \"nonce\": 3, \"amount\": \"250\", \"message\": \"{}\" }},\n",
            "  \"claim\": {{ \"totalClaimed\": \"1000000\", \"message\": \"{}\" }}\n",
            "}}\n"
        ),
        hex(&testnet_network_id(&f.env).to_array()),
        x(&f.id),
        x(&cfg.payer),
        hex(&cfg.payer_authorizer.to_array()),
        x(&cfg.receiver),
        hex(&cfg.receiver_authorizer.to_array()),
        x(&cfg.token),
        cfg.withdraw_delay,
        hex(&cfg.salt.to_array()),
        hex(&[7u8; 32]),
        hex(&cid.to_array()),
        hex(&to_vec(&vmsg)),
        hex(&vsig.to_array()),
        hex(&to_vec(&rmsg)),
        hex(&to_vec(&cmsg)),
    );
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../fixtures/batch-settlement/vectors/encoding.json"
    );
    if std::env::var("UPDATE_VECTORS").is_ok() {
        std::fs::write(path, &json).unwrap();
    } else {
        let on_disk = std::fs::read_to_string(path).expect("run UPDATE_VECTORS=1 cargo test once");
        assert_eq!(on_disk, json);
    }
}
