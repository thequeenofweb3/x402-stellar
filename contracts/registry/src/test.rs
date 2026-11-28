// SPDX-License-Identifier: Apache-2.0
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, String,
};

const MIN_STAKE: i128 = 1_000;
const UNBONDING: u32 = 100;
const DISPUTE: u32 = 50;
const CHALLENGE_BOND: i128 = 10;
const CHALLENGE_RESPONSE: u32 = 20;
const CENSORSHIP_SLASH: i128 = 300;

/// Contract functions fail with `panic_with_error!`, so the client reports the
/// failure as the host's error type carrying the contract error code.
fn err(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct Fixture<'a> {
    env: Env,
    registry: RegistryClient<'a>,
    token: TokenClient<'a>,
    treasury: Address,
}

impl<'a> Fixture<'a> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(1_000);

        let admin = Address::generate(&env);
        let treasury = Address::generate(&env);
        let token_id = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let config = Config {
            admin,
            token: token_id.clone(),
            treasury: treasury.clone(),
            min_stake: MIN_STAKE,
            unbonding_ledgers: UNBONDING,
            dispute_ledgers: DISPUTE,
            challenge_bond: CHALLENGE_BOND,
            challenge_response_ledgers: CHALLENGE_RESPONSE,
            censorship_slash_amount: CENSORSHIP_SLASH,
        };
        let registry_id = env.register(Registry, (config,));
        Fixture {
            registry: RegistryClient::new(&env, &registry_id),
            token: TokenClient::new(&env, &token_id),
            treasury,
            env,
        }
    }

    fn funded(&self, amount: i128) -> Address {
        let a = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address).mint(&a, &amount);
        a
    }

    fn register(&self, stake: i128) -> Address {
        let op = self.funded(stake);
        self.registry.register(&op, &self.url("https://node.example"), &self.key(7), &stake);
        op
    }

    fn url(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    fn key(&self, b: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[b; 32])
    }

    fn advance(&self, ledgers: u32) {
        self.env.ledger().with_mut(|l| l.sequence_number += ledgers);
    }
}

#[test]
fn registration_is_permissionless_and_bonds_stake() {
    let f = Fixture::new();
    let op = f.funded(5_000);
    f.registry.register(&op, &f.url("https://a.example"), &f.key(1), &2_000);

    let node = f.registry.get_node(&op).unwrap();
    assert_eq!(node.staked, 2_000);
    assert_eq!(node.status, NodeStatus::Active);
    assert_eq!(node.endpoint_url, f.url("https://a.example"));
    assert_eq!(f.token.balance(&op), 3_000);
    assert_eq!(f.token.balance(&f.registry.address), 2_000);
    assert_eq!(f.registry.total_staked(), 2_000);
    assert_eq!(f.registry.node_count(), 1);
    assert_eq!(f.registry.list_nodes(&0, &10).len(), 1);
}

#[test]
fn registration_below_minimum_is_rejected() {
    let f = Fixture::new();
    let op = f.funded(5_000);
    let res = f.registry.try_register(&op, &f.url("https://a.example"), &f.key(1), &(MIN_STAKE - 1));
    assert_eq!(res, Err(Ok(err(Error::StakeBelowMinimum))));
}

#[test]
fn double_registration_is_rejected() {
    let f = Fixture::new();
    let op = f.funded(5_000);
    f.registry.register(&op, &f.url("https://a.example"), &f.key(1), &MIN_STAKE);
    let res = f.registry.try_register(&op, &f.url("https://a.example"), &f.key(1), &MIN_STAKE);
    assert_eq!(res, Err(Ok(err(Error::AlreadyRegistered))));
}

#[test]
fn unbonding_is_delayed() {
    let f = Fixture::new();
    let op = f.register(3_000);

    f.registry.begin_unbond(&op, &1_000);
    let node = f.registry.get_node(&op).unwrap();
    assert_eq!((node.staked, node.unbonding), (2_000, 1_000));
    assert_eq!(f.registry.total_staked(), 2_000);

    assert_eq!(f.registry.try_withdraw(&op), Err(Ok(err(Error::StillUnbonding))));
    f.advance(UNBONDING - 1);
    assert_eq!(f.registry.try_withdraw(&op), Err(Ok(err(Error::StillUnbonding))));
    f.advance(1);
    assert_eq!(f.registry.withdraw(&op), 1_000);
    assert_eq!(f.token.balance(&op), 1_000);
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Active);
}

#[test]
fn partial_unbond_may_not_leave_dust_below_minimum() {
    let f = Fixture::new();
    let op = f.register(1_500);
    assert_eq!(f.registry.try_begin_unbond(&op, &600), Err(Ok(err(Error::StakeBelowMinimum))));
    // A full exit is always allowed.
    f.registry.begin_unbond(&op, &1_500);
    f.advance(UNBONDING);
    f.registry.withdraw(&op);
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Exited);
    assert_eq!(f.token.balance(&op), 1_500);
}

#[test]
fn exited_operator_can_register_again() {
    let f = Fixture::new();
    let op = f.register(MIN_STAKE);
    f.registry.begin_unbond(&op, &MIN_STAKE);
    f.advance(UNBONDING);
    f.registry.withdraw(&op);
    f.registry.register(&op, &f.url("https://b.example"), &f.key(2), &MIN_STAKE);
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Active);
    assert_eq!(f.registry.node_count(), 1);
}

#[test]
fn undisputed_slash_finalizes_to_treasury_after_window() {
    let f = Fixture::new();
    let op = f.register(3_000);

    let id = f.registry.slash(
        &op,
        &SlashReason::IncorrectVerification,
        &f.url("conformance-run:42"),
        &500,
    );
    let rec = f.registry.get_slash(&id).unwrap();
    assert_eq!(rec.amount, 500);
    assert_eq!(rec.status, SlashStatus::Pending);
    assert!(!rec.disputed);
    assert_eq!(rec.evidence_ref, f.url("conformance-run:42"));
    assert_eq!(f.registry.get_node(&op).unwrap().staked, 2_500);
    // Escrowed, not yet in the treasury.
    assert_eq!(f.token.balance(&f.treasury), 0);

    assert_eq!(f.registry.try_finalize_slash(&id), Err(Ok(err(Error::DisputeWindowOpen))));
    f.advance(DISPUTE + 1);
    f.registry.finalize_slash(&id);

    assert_eq!(f.registry.get_slash(&id).unwrap().status, SlashStatus::Finalized);
    assert_eq!(f.token.balance(&f.treasury), 500);
    let node = f.registry.get_node(&op).unwrap();
    assert_eq!((node.open_slashes, node.finalized_slashes), (0, 1));
    assert_eq!(f.registry.total_staked(), 2_500);
}

#[test]
fn disputed_slash_can_be_reversed() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let id = f.registry.slash(&op, &SlashReason::LivenessBreach, &f.url("board:2026-10"), &2_500);
    // Bond fell below the minimum: jailed.
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Jailed);

    f.registry.dispute(&op, &id);
    let rec = f.registry.get_slash(&id).unwrap();
    assert!(rec.disputed);
    assert_eq!(rec.status, SlashStatus::Disputed);

    // A disputed slash cannot be finalized by the permissionless path.
    f.advance(DISPUTE + 1);
    assert_eq!(f.registry.try_finalize_slash(&id), Err(Ok(err(Error::SlashNotPending))));

    f.registry.resolve_dispute(&id, &false);
    let node = f.registry.get_node(&op).unwrap();
    assert_eq!(node.staked, 3_000);
    assert_eq!(node.status, NodeStatus::Active);
    assert_eq!(node.open_slashes, 0);
    assert_eq!(f.registry.get_slash(&id).unwrap().status, SlashStatus::Reversed);
    assert_eq!(f.token.balance(&f.treasury), 0);
    assert_eq!(f.registry.total_staked(), 3_000);
}

#[test]
fn disputed_slash_can_be_upheld() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let id = f.registry.slash(&op, &SlashReason::CensorshipProven, &f.url("ev"), &400);
    f.registry.dispute(&op, &id);
    f.registry.resolve_dispute(&id, &true);
    assert_eq!(f.token.balance(&f.treasury), 400);
    assert_eq!(f.registry.get_slash(&id).unwrap().status, SlashStatus::Finalized);
    assert!(f.registry.get_slash(&id).unwrap().disputed);
}

#[test]
fn dispute_rules_are_enforced() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let other = f.register(3_000);
    let id = f.registry.slash(&op, &SlashReason::LivenessBreach, &f.url("ev"), &100);

    assert_eq!(f.registry.try_dispute(&other, &id), Err(Ok(err(Error::NotNodeOperator))));
    f.advance(DISPUTE + 1);
    assert_eq!(f.registry.try_dispute(&op, &id), Err(Ok(err(Error::DisputeWindowClosed))));
    assert_eq!(f.registry.try_resolve_dispute(&id, &true), Err(Ok(err(Error::SlashNotDisputed))));
}

#[test]
fn unbonding_stake_stays_slashable_and_withdraw_waits_for_open_slashes() {
    let f = Fixture::new();
    let op = f.register(2_000);
    f.registry.begin_unbond(&op, &2_000);

    // The operator tried to exit; the bond is still reachable.
    let id = f.registry.slash(&op, &SlashReason::IncorrectVerification, &f.url("ev"), &700);
    assert_eq!(f.registry.get_slash(&id).unwrap().amount, 700);
    assert_eq!(f.registry.get_node(&op).unwrap().unbonding, 1_300);

    f.advance(UNBONDING);
    assert_eq!(f.registry.try_withdraw(&op), Err(Ok(err(Error::PendingSlashes))));
    f.registry.finalize_slash(&id);
    assert_eq!(f.registry.withdraw(&op), 1_300);
    assert_eq!(f.token.balance(&op), 1_300);
    assert_eq!(f.token.balance(&f.treasury), 700);
}

#[test]
fn slash_is_capped_at_available_bond() {
    let f = Fixture::new();
    let op = f.register(1_000);
    let id = f.registry.slash(&op, &SlashReason::LivenessBreach, &f.url("ev"), &9_999);
    assert_eq!(f.registry.get_slash(&id).unwrap().amount, 1_000);
    let node = f.registry.get_node(&op).unwrap();
    assert_eq!(node.staked, 0);
    assert_eq!(node.status, NodeStatus::Jailed);
    // Nothing left to take.
    assert_eq!(
        f.registry.try_slash(&op, &SlashReason::LivenessBreach, &f.url("ev"), &1),
        Err(Ok(err(Error::InsufficientStake)))
    );
}

#[test]
fn jailed_node_recovers_by_topping_up() {
    let f = Fixture::new();
    let op = f.funded(5_000);
    f.registry.register(&op, &f.url("https://a.example"), &f.key(1), &1_000);
    f.registry.slash(&op, &SlashReason::LivenessBreach, &f.url("ev"), &400);
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Jailed);
    f.registry.add_stake(&op, &400);
    assert_eq!(f.registry.get_node(&op).unwrap().status, NodeStatus::Active);
}

#[test]
fn unanswered_challenge_becomes_a_censorship_slash() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let challenger = f.funded(100);

    let cid = f.registry.open_challenge(&challenger, &op, &f.key(9));
    assert_eq!(f.token.balance(&challenger), 100 - CHALLENGE_BOND);
    assert_eq!(
        f.registry.try_slash_unanswered(&cid),
        Err(Ok(err(Error::ChallengeDeadlineNotReached)))
    );

    f.advance(CHALLENGE_RESPONSE + 1);
    // Too late for the operator.
    assert_eq!(
        f.registry.try_answer_challenge(&op, &cid, &f.url("tx:abc")),
        Err(Ok(err(Error::ChallengeDeadlinePassed)))
    );
    // Anyone can convert it; no admin involved.
    let sid = f.registry.slash_unanswered(&cid);

    let rec = f.registry.get_slash(&sid).unwrap();
    assert_eq!(rec.reason, SlashReason::CensorshipProven);
    assert_eq!(rec.amount, CENSORSHIP_SLASH);
    assert_eq!(f.registry.get_challenge(&cid).unwrap().status, ChallengeStatus::Slashed);
    // Challenger gets the bond back.
    assert_eq!(f.token.balance(&challenger), 100);
    assert_eq!(f.registry.try_slash_unanswered(&cid), Err(Ok(err(Error::ChallengeNotOpen))));
}

#[test]
fn answered_challenge_forfeits_bond_to_operator() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let challenger = f.funded(100);
    let cid = f.registry.open_challenge(&challenger, &op, &f.key(9));

    f.registry.answer_challenge(&op, &cid, &f.url("tx:deadbeef"));
    let c = f.registry.get_challenge(&cid).unwrap();
    assert_eq!(c.status, ChallengeStatus::Answered);
    assert_eq!(c.answer_ref, f.url("tx:deadbeef"));
    assert_eq!(f.token.balance(&op), CHALLENGE_BOND);
    assert_eq!(f.registry.get_node(&op).unwrap().staked, 3_000);

    f.advance(CHALLENGE_RESPONSE + 1);
    assert_eq!(f.registry.try_slash_unanswered(&cid), Err(Ok(err(Error::ChallengeNotOpen))));
}

#[test]
fn only_the_challenged_operator_can_answer() {
    let f = Fixture::new();
    let op = f.register(3_000);
    let other = f.register(3_000);
    let challenger = f.funded(100);
    let cid = f.registry.open_challenge(&challenger, &op, &f.key(9));
    assert_eq!(
        f.registry.try_answer_challenge(&other, &cid, &f.url("tx")),
        Err(Ok(err(Error::NotNodeOperator)))
    );
}

#[test]
fn slash_requires_admin_authorization() {
    let env = Env::default();
    env.ledger().set_sequence_number(1_000);
    let admin = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let config = Config {
        admin,
        token: token_id,
        treasury: Address::generate(&env),
        min_stake: MIN_STAKE,
        unbonding_ledgers: UNBONDING,
        dispute_ledgers: DISPUTE,
        challenge_bond: CHALLENGE_BOND,
        challenge_response_ledgers: CHALLENGE_RESPONSE,
        censorship_slash_amount: CENSORSHIP_SLASH,
    };
    let registry = RegistryClient::new(&env, &env.register(Registry, (config,)));
    // No auth mocked: the admin did not sign.
    let res = registry.try_slash(
        &Address::generate(&env),
        &SlashReason::LivenessBreach,
        &String::from_str(&env, "ev"),
        &1,
    );
    assert!(res.is_err());
}

#[test]
fn invalid_config_is_rejected() {
    let env = Env::default();
    let config = Config {
        admin: Address::generate(&env),
        token: Address::generate(&env),
        treasury: Address::generate(&env),
        min_stake: 0,
        unbonding_ledgers: UNBONDING,
        dispute_ledgers: DISPUTE,
        challenge_bond: CHALLENGE_BOND,
        challenge_response_ledgers: CHALLENGE_RESPONSE,
        censorship_slash_amount: CENSORSHIP_SLASH,
    };
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(Registry, (config,));
    }));
    assert!(res.is_err());
}
