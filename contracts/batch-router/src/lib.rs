// SPDX-License-Identifier: Apache-2.0
//! Relay Mesh batch router.
//!
//! Settles several x402 `exact` payments in one Stellar transaction. A Soroban
//! transaction carries exactly one `InvokeHostFunction` operation, so a
//! facilitator that wants to settle N payments per ledger with a single source
//! account needs one contract call that fans out into N `transfer` calls.
//!
//! The router holds no funds and has no privileges. Every transfer still
//! requires the payer's own signed authorization entry: the token contract
//! calls `from.require_auth()`, and Soroban matches that against an entry
//! whose root invocation is `transfer(from, to, amount)` on the token. That is
//! byte-for-byte the entry an x402 client signs, so a payer's authorization is
//! usable either directly or through this router and in neither case can the
//! caller change the recipient or the amount.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transfer {
    pub token: Address,
    pub from: Address,
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct BatchRouter;

#[contractimpl]
impl BatchRouter {
    /// Executes every transfer in order. The call is atomic: if any transfer
    /// fails (missing or expired authorization, insufficient balance) the
    /// whole transaction fails and no authorization nonce is consumed, so the
    /// facilitator can fall back to settling each payment on its own.
    pub fn batch_transfer(env: Env, transfers: Vec<Transfer>) -> u32 {
        for t in transfers.iter() {
            token::Client::new(&env, &t.token).transfer(&t.from, &t.to, &t.amount);
        }
        transfers.len()
    }
}

#[cfg(test)]
mod test {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation},
        vec, IntoVal, Symbol,
    };

    fn setup(env: &Env) -> (BatchRouterClient<'_>, Address, token::Client<'_>) {
        let admin = Address::generate(env);
        let sac = env.register_stellar_asset_contract_v2(admin);
        let token_id = sac.address();
        let router = env.register(BatchRouter, ());
        (
            BatchRouterClient::new(env, &router),
            token_id.clone(),
            token::Client::new(env, &token_id),
        )
    }

    #[test]
    fn settles_several_payers_in_one_call() {
        let env = Env::default();
        // The payers authorize a nested call, not the router call at the root.
        env.mock_all_auths_allowing_non_root_auth();
        let (router, token_id, token) = setup(&env);
        let asset_admin = token::StellarAssetClient::new(&env, &token_id);

        let (alice, bob, merchant) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        asset_admin.mint(&alice, &1_000);
        asset_admin.mint(&bob, &1_000);

        let n = router.batch_transfer(&vec![
            &env,
            Transfer { token: token_id.clone(), from: alice.clone(), to: merchant.clone(), amount: 100 },
            Transfer { token: token_id.clone(), from: bob.clone(), to: merchant.clone(), amount: 250 },
        ]);

        assert_eq!(n, 2);
        assert_eq!(token.balance(&alice), 900);
        assert_eq!(token.balance(&bob), 750);
        assert_eq!(token.balance(&merchant), 350);
    }

    /// The authorization each payer must supply is rooted at the token's
    /// `transfer`, not at the router. This is what lets an unmodified x402
    /// auth entry be settled through the router.
    #[test]
    fn required_auth_is_rooted_at_token_transfer() {
        let env = Env::default();
        // The payers authorize a nested call, not the router call at the root.
        env.mock_all_auths_allowing_non_root_auth();
        let (router, token_id, _token) = setup(&env);
        let asset_admin = token::StellarAssetClient::new(&env, &token_id);
        let (alice, merchant) = (Address::generate(&env), Address::generate(&env));
        asset_admin.mint(&alice, &500);

        router.batch_transfer(&vec![
            &env,
            Transfer { token: token_id.clone(), from: alice.clone(), to: merchant.clone(), amount: 42 },
        ]);

        let auths = env.auths();
        assert_eq!(auths.len(), 1);
        assert_eq!(auths[0].0, alice);
        assert_eq!(
            auths[0].1,
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    token_id.clone(),
                    Symbol::new(&env, "transfer"),
                    (alice.clone(), merchant.clone(), 42_i128).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        );
    }

    #[test]
    #[should_panic]
    fn fails_atomically_without_authorization() {
        let env = Env::default();
        let (router, token_id, _token) = setup(&env);
        let (alice, merchant) = (Address::generate(&env), Address::generate(&env));
        // No mocked auth: alice never authorized the transfer.
        router.batch_transfer(&vec![
            &env,
            Transfer { token: token_id, from: alice, to: merchant, amount: 1 },
        ]);
    }

    #[test]
    fn one_bad_transfer_reverts_the_whole_batch() {
        let env = Env::default();
        // The payers authorize a nested call, not the router call at the root.
        env.mock_all_auths_allowing_non_root_auth();
        let (router, token_id, token) = setup(&env);
        let asset_admin = token::StellarAssetClient::new(&env, &token_id);
        let (alice, bob, merchant) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        asset_admin.mint(&alice, &1_000);
        // bob has no balance, so his transfer fails.
        let res = router.try_batch_transfer(&vec![
            &env,
            Transfer { token: token_id.clone(), from: alice.clone(), to: merchant.clone(), amount: 100 },
            Transfer { token: token_id.clone(), from: bob, to: merchant.clone(), amount: 1 },
        ]);
        assert!(res.is_err());
        assert_eq!(token.balance(&alice), 1_000);
        assert_eq!(token.balance(&merchant), 0);
    }
}
