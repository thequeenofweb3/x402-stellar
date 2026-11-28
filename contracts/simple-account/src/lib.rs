// SPDX-License-Identifier: Apache-2.0
//! A minimal contract account: one Ed25519 owner key.
//!
//! It exists so the facilitator can be exercised with a payer that is a
//! contract (a `C...` address) rather than a classic account. When a token
//! calls `require_auth` on this contract's address, the Soroban host calls
//! `__check_auth` here with the authorization payload hash and whatever the
//! client put in the credential's signature field. This contract expects that
//! field to be a single 64-byte Ed25519 signature by the owner.
//!
//! It is deliberately bare: no key rotation, no spending policy, no upgrade
//! path. It is a test fixture, not a wallet.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
}

#[contracttype]
enum DataKey {
    Owner,
}

#[contract]
pub struct SimpleAccount;

#[contractimpl]
impl SimpleAccount {
    pub fn __constructor(env: Env, owner: BytesN<32>) {
        env.storage().instance().set(&DataKey::Owner, &owner);
    }

    pub fn owner(env: Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::Owner)
    }
}

#[contractimpl]
impl CustomAccountInterface for SimpleAccount {
    type Signature = BytesN<64>;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let owner: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)?;
        // Traps on a bad signature, which fails the authorization.
        env.crypto()
            .ed25519_verify(&owner, &signature_payload.into(), &signature);
        Ok(())
    }
}

#[cfg(test)]
mod test {
    extern crate std;

    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{testutils::BytesN as _, vec, IntoVal};

    fn setup(env: &Env) -> (soroban_sdk::Address, SigningKey) {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let owner = BytesN::from_array(env, &key.verifying_key().to_bytes());
        (env.register(SimpleAccount, (owner,)), key)
    }

    #[test]
    fn accepts_the_owners_signature() {
        let env = Env::default();
        let (account, key) = setup(&env);
        let payload = BytesN::<32>::random(&env);
        let signature = BytesN::from_array(&env, &key.sign(&payload.to_array()).to_bytes());
        let result = env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            signature.into_val(&env),
            &vec![&env],
        );
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn rejects_a_signature_by_another_key() {
        let env = Env::default();
        let (account, _) = setup(&env);
        let other = SigningKey::from_bytes(&[9u8; 32]);
        let payload = BytesN::<32>::random(&env);
        let signature = BytesN::from_array(&env, &other.sign(&payload.to_array()).to_bytes());
        let result = env.try_invoke_contract_check_auth::<Error>(
            &account,
            &payload,
            signature.into_val(&env),
            &vec![&env],
        );
        assert!(result.is_err());
    }
}
