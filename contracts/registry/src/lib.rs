// SPDX-License-Identifier: Apache-2.0
//! Relay Mesh staking and slashing registry (PRD Phase 3).
//!
//! Operators bond stake to register a facilitator node. Registration is
//! permissionless: there is no allow-list, only a minimum bond. The contract
//! holds operator bonds and nothing else; payer and merchant funds never pass
//! through it.
//!
//! Slashing has three reasons, matching the PRD:
//!
//! * `IncorrectVerification` and `LivenessBreach` are raised by the slasher
//!   (the `admin` address, expected to be a multisig or governance contract)
//!   with a reference to off-chain evidence, e.g. a conformance run or a
//!   health-board export.
//! * `CensorshipProven` can additionally be reached without the admin through
//!   the challenge mechanism: anyone posts a bond and names a payment the node
//!   refused to settle; if the operator does not answer on-chain before the
//!   deadline, anyone may convert the unanswered challenge into a slash.
//!
//! Every slash is first held in escrow for a dispute window. The operator can
//! flag it as disputed, which blocks finalization until the admin resolves it.
//! Undisputed slashes are finalized by anyone once the window closes.
//!
//! Unbonding is delayed, and stake that is unbonding stays slashable until it
//! is withdrawn, so an operator cannot escape a slash by exiting first.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env, String, Vec,
};

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyRegistered = 1,
    NotRegistered = 2,
    StakeBelowMinimum = 3,
    InvalidAmount = 4,
    InsufficientStake = 5,
    NothingToWithdraw = 6,
    StillUnbonding = 7,
    SlashNotFound = 8,
    SlashNotPending = 9,
    DisputeWindowClosed = 10,
    DisputeWindowOpen = 11,
    NotNodeOperator = 12,
    SlashNotDisputed = 13,
    ChallengeNotFound = 14,
    ChallengeNotOpen = 15,
    ChallengeDeadlinePassed = 16,
    ChallengeDeadlineNotReached = 17,
    NodeNotActive = 18,
    InvalidConfig = 19,
    PendingSlashes = 20,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// Slasher / dispute resolver. Expected to be a multisig or governance contract.
    pub admin: Address,
    /// SEP-41 token used for bonds.
    pub token: Address,
    /// Where finalized slashes are sent.
    pub treasury: Address,
    pub min_stake: i128,
    /// Ledgers between `begin_unbond` and `withdraw`.
    pub unbonding_ledgers: u32,
    /// Ledgers an operator has to dispute a slash.
    pub dispute_ledgers: u32,
    /// Bond a challenger must post to open a censorship challenge.
    pub challenge_bond: i128,
    /// Ledgers an operator has to answer a challenge.
    pub challenge_response_ledgers: u32,
    /// Amount slashed for an unanswered censorship challenge.
    pub censorship_slash_amount: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum NodeStatus {
    Active = 0,
    /// Bond fell below `min_stake` after a slash. Not eligible for routing.
    Jailed = 1,
    /// Fully unbonded and withdrawn.
    Exited = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Node {
    pub operator: Address,
    pub endpoint_url: String,
    /// Ed25519 key the node signs telemetry and health responses with.
    pub node_pubkey: BytesN<32>,
    /// Bonded and counted toward routing weight.
    pub staked: i128,
    /// Unbonding; no routing weight, still slashable.
    pub unbonding: i128,
    pub unbonding_unlock_ledger: u32,
    pub bonded_at_ledger: u32,
    pub status: NodeStatus,
    /// Slashes currently pending or disputed.
    pub open_slashes: u32,
    /// Slashes finalized against this node, ever.
    pub finalized_slashes: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum SlashReason {
    IncorrectVerification = 0,
    CensorshipProven = 1,
    LivenessBreach = 2,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum SlashStatus {
    Pending = 0,
    Disputed = 1,
    Finalized = 2,
    Reversed = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SlashRecord {
    pub id: u32,
    pub node: Address,
    pub reason: SlashReason,
    /// Pointer to the evidence (URL, content hash, conformance run id, challenge id).
    pub evidence_ref: String,
    /// Amount actually taken into escrow; may be less than requested if the
    /// node did not have that much bonded.
    pub amount: i128,
    pub slashed_at_ledger: u32,
    pub dispute_deadline_ledger: u32,
    pub disputed: bool,
    pub status: SlashStatus,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ChallengeStatus {
    Open = 0,
    Answered = 1,
    Slashed = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Challenge {
    pub id: u32,
    pub challenger: Address,
    pub node: Address,
    /// SHA-256 of the x402 payment payload the node is accused of refusing.
    pub payload_hash: BytesN<32>,
    pub bond: i128,
    pub opened_at_ledger: u32,
    pub deadline_ledger: u32,
    pub status: ChallengeStatus,
    /// Operator's answer: the settlement transaction hash or a rejection reason.
    pub answer_ref: String,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    NodeList,
    TotalStaked,
    SlashCount,
    ChallengeCount,
    Node(Address),
    Slash(u32),
    Challenge(u32),
}

#[contractevent]
pub struct NodeRegistered {
    #[topic]
    pub operator: Address,
    pub endpoint_url: String,
    pub node_pubkey: BytesN<32>,
    pub staked: i128,
}

#[contractevent]
pub struct StakeAdded {
    #[topic]
    pub operator: Address,
    pub amount: i128,
    pub staked: i128,
}

#[contractevent]
pub struct UnbondStarted {
    #[topic]
    pub operator: Address,
    pub amount: i128,
    pub unlock_ledger: u32,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub operator: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Slashed {
    #[topic]
    pub node: Address,
    #[topic]
    pub slash_id: u32,
    pub reason: SlashReason,
    pub evidence_ref: String,
    pub amount: i128,
    pub dispute_deadline_ledger: u32,
}

#[contractevent]
pub struct SlashDisputed {
    #[topic]
    pub node: Address,
    #[topic]
    pub slash_id: u32,
}

#[contractevent]
pub struct SlashResolved {
    #[topic]
    pub node: Address,
    #[topic]
    pub slash_id: u32,
    pub status: SlashStatus,
    pub amount: i128,
}

#[contractevent]
pub struct ChallengeOpened {
    #[topic]
    pub node: Address,
    #[topic]
    pub challenge_id: u32,
    pub challenger: Address,
    pub payload_hash: BytesN<32>,
    pub deadline_ledger: u32,
}

#[contractevent]
pub struct ChallengeAnswered {
    #[topic]
    pub node: Address,
    #[topic]
    pub challenge_id: u32,
    pub answer_ref: String,
}

#[contractevent]
pub struct NodeUpdated {
    #[topic]
    pub operator: Address,
    pub endpoint_url: String,
    pub node_pubkey: BytesN<32>,
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    pub fn __constructor(env: Env, config: Config) {
        if config.min_stake <= 0
            || config.challenge_bond < 0
            || config.censorship_slash_amount <= 0
            || config.unbonding_ledgers == 0
            || config.dispute_ledgers == 0
            || config.challenge_response_ledgers == 0
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::NodeList, &Vec::<Address>::new(&env));
        env.storage().instance().set(&DataKey::TotalStaked, &0_i128);
        env.storage().instance().set(&DataKey::SlashCount, &0_u32);
        env.storage().instance().set(&DataKey::ChallengeCount, &0_u32);
    }

    // ---------------------------------------------------------------- staking

    /// Permissionless registration: any address that bonds at least
    /// `min_stake` becomes a registered node. An operator that previously
    /// exited may register again.
    pub fn register(
        env: Env,
        operator: Address,
        endpoint_url: String,
        node_pubkey: BytesN<32>,
        amount: i128,
    ) {
        operator.require_auth();
        let cfg = config(&env);
        if amount < cfg.min_stake {
            panic_with_error!(&env, Error::StakeBelowMinimum);
        }
        let key = DataKey::Node(operator.clone());
        let previous: Option<Node> = env.storage().persistent().get(&key);
        let mut finalized_slashes = 0;
        match previous {
            Some(n) if n.status != NodeStatus::Exited => {
                panic_with_error!(&env, Error::AlreadyRegistered)
            }
            Some(n) => finalized_slashes = n.finalized_slashes,
            None => {
                let mut list = node_list(&env);
                list.push_back(operator.clone());
                env.storage().instance().set(&DataKey::NodeList, &list);
            }
        }

        token::Client::new(&env, &cfg.token).transfer(
            &operator,
            &env.current_contract_address(),
            &amount,
        );

        let node = Node {
            operator: operator.clone(),
            endpoint_url: endpoint_url.clone(),
            node_pubkey: node_pubkey.clone(),
            staked: amount,
            unbonding: 0,
            unbonding_unlock_ledger: 0,
            bonded_at_ledger: env.ledger().sequence(),
            status: NodeStatus::Active,
            open_slashes: 0,
            finalized_slashes,
        };
        save_node(&env, &node);
        add_total(&env, amount);
        bump_instance(&env);

        NodeRegistered { operator, endpoint_url, node_pubkey, staked: amount }.publish(&env);
    }

    /// Updates the advertised endpoint and node key.
    pub fn update_node(env: Env, operator: Address, endpoint_url: String, node_pubkey: BytesN<32>) {
        operator.require_auth();
        let mut node = load_node(&env, &operator);
        if node.status == NodeStatus::Exited {
            panic_with_error!(&env, Error::NodeNotActive);
        }
        node.endpoint_url = endpoint_url.clone();
        node.node_pubkey = node_pubkey.clone();
        save_node(&env, &node);
        NodeUpdated { operator, endpoint_url, node_pubkey }.publish(&env);
    }

    /// Adds to the bond. Lifts a jailed node back to active once the bond
    /// reaches `min_stake` again.
    pub fn add_stake(env: Env, operator: Address, amount: i128) {
        operator.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let cfg = config(&env);
        let mut node = load_node(&env, &operator);
        if node.status == NodeStatus::Exited {
            panic_with_error!(&env, Error::NodeNotActive);
        }
        token::Client::new(&env, &cfg.token).transfer(
            &operator,
            &env.current_contract_address(),
            &amount,
        );
        node.staked += amount;
        if node.status == NodeStatus::Jailed && node.staked >= cfg.min_stake {
            node.status = NodeStatus::Active;
        }
        save_node(&env, &node);
        add_total(&env, amount);
        bump_instance(&env);
        StakeAdded { operator, amount, staked: node.staked }.publish(&env);
    }

    /// Moves `amount` from bonded to unbonding and (re)starts the unbonding
    /// delay for everything that is unbonding. The remaining bond must either
    /// stay at or above `min_stake`, or be zero (a full exit).
    pub fn begin_unbond(env: Env, operator: Address, amount: i128) {
        operator.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let cfg = config(&env);
        let mut node = load_node(&env, &operator);
        if amount > node.staked {
            panic_with_error!(&env, Error::InsufficientStake);
        }
        let remaining = node.staked - amount;
        if remaining != 0 && remaining < cfg.min_stake && node.status == NodeStatus::Active {
            panic_with_error!(&env, Error::StakeBelowMinimum);
        }
        node.staked = remaining;
        node.unbonding += amount;
        node.unbonding_unlock_ledger = env.ledger().sequence() + cfg.unbonding_ledgers;
        save_node(&env, &node);
        add_total(&env, -amount);
        bump_instance(&env);
        UnbondStarted { operator, amount, unlock_ledger: node.unbonding_unlock_ledger }
            .publish(&env);
    }

    /// Pays out unbonded stake once the delay has passed. Blocked while any
    /// slash against the node is still pending or disputed, so the outcome of
    /// a dispute can always be honored.
    pub fn withdraw(env: Env, operator: Address) -> i128 {
        operator.require_auth();
        let cfg = config(&env);
        let mut node = load_node(&env, &operator);
        if node.unbonding <= 0 {
            panic_with_error!(&env, Error::NothingToWithdraw);
        }
        if env.ledger().sequence() < node.unbonding_unlock_ledger {
            panic_with_error!(&env, Error::StillUnbonding);
        }
        if node.open_slashes > 0 {
            panic_with_error!(&env, Error::PendingSlashes);
        }
        let amount = node.unbonding;
        node.unbonding = 0;
        node.unbonding_unlock_ledger = 0;
        if node.staked == 0 {
            node.status = NodeStatus::Exited;
        }
        save_node(&env, &node);
        token::Client::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &operator,
            &amount,
        );
        Withdrawn { operator, amount }.publish(&env);
        amount
    }

    // --------------------------------------------------------------- slashing

    /// Slasher-initiated slash. Takes up to `amount` from the node's bond
    /// (bonded first, then unbonding) into escrow and opens the dispute window.
    pub fn slash(
        env: Env,
        node: Address,
        reason: SlashReason,
        evidence_ref: String,
        amount: i128,
    ) -> u32 {
        let cfg = config(&env);
        cfg.admin.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        apply_slash(&env, &cfg, &node, reason, evidence_ref, amount)
    }

    /// Operator flags a pending slash as disputed. Blocks finalization until
    /// the admin resolves it.
    pub fn dispute(env: Env, operator: Address, slash_id: u32) {
        operator.require_auth();
        let mut rec = load_slash(&env, slash_id);
        if rec.node != operator {
            panic_with_error!(&env, Error::NotNodeOperator);
        }
        if rec.status != SlashStatus::Pending {
            panic_with_error!(&env, Error::SlashNotPending);
        }
        if env.ledger().sequence() > rec.dispute_deadline_ledger {
            panic_with_error!(&env, Error::DisputeWindowClosed);
        }
        rec.disputed = true;
        rec.status = SlashStatus::Disputed;
        save_slash(&env, &rec);
        SlashDisputed { node: operator, slash_id }.publish(&env);
    }

    /// Admin resolves a disputed slash. `uphold = true` sends the escrowed
    /// amount to the treasury; `false` returns it to the node's bond.
    pub fn resolve_dispute(env: Env, slash_id: u32, uphold: bool) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        let rec = load_slash(&env, slash_id);
        if rec.status != SlashStatus::Disputed {
            panic_with_error!(&env, Error::SlashNotDisputed);
        }
        if uphold {
            finalize(&env, &cfg, rec);
        } else {
            reverse(&env, &cfg, rec);
        }
    }

    /// Anyone may finalize an undisputed slash after the dispute window.
    pub fn finalize_slash(env: Env, slash_id: u32) {
        let cfg = config(&env);
        let rec = load_slash(&env, slash_id);
        if rec.status != SlashStatus::Pending {
            panic_with_error!(&env, Error::SlashNotPending);
        }
        if env.ledger().sequence() <= rec.dispute_deadline_ledger {
            panic_with_error!(&env, Error::DisputeWindowOpen);
        }
        finalize(&env, &cfg, rec);
    }

    // ------------------------------------------------- censorship challenges

    /// Opens a censorship challenge against an active node. The challenger
    /// posts `challenge_bond` and names the payment (by payload hash) the node
    /// is accused of refusing to settle.
    pub fn open_challenge(
        env: Env,
        challenger: Address,
        node: Address,
        payload_hash: BytesN<32>,
    ) -> u32 {
        challenger.require_auth();
        let cfg = config(&env);
        let target = load_node(&env, &node);
        if target.status != NodeStatus::Active {
            panic_with_error!(&env, Error::NodeNotActive);
        }
        if cfg.challenge_bond > 0 {
            token::Client::new(&env, &cfg.token).transfer(
                &challenger,
                &env.current_contract_address(),
                &cfg.challenge_bond,
            );
        }
        let id = next_id(&env, &DataKey::ChallengeCount);
        let challenge = Challenge {
            id,
            challenger: challenger.clone(),
            node: node.clone(),
            payload_hash: payload_hash.clone(),
            bond: cfg.challenge_bond,
            opened_at_ledger: env.ledger().sequence(),
            deadline_ledger: env.ledger().sequence() + cfg.challenge_response_ledgers,
            status: ChallengeStatus::Open,
            answer_ref: String::from_str(&env, ""),
        };
        save_challenge(&env, &challenge);
        bump_instance(&env);
        ChallengeOpened {
            node,
            challenge_id: id,
            challenger,
            payload_hash,
            deadline_ledger: challenge.deadline_ledger,
        }
        .publish(&env);
        id
    }

    /// Operator answers a challenge before its deadline with a reference to
    /// the settlement (transaction hash) or the reason the payment was
    /// invalid. Answering forfeits the challenger's bond to the operator. The
    /// contract cannot check the answer itself; a false answer is on-chain
    /// evidence for an `IncorrectVerification` slash by the admin.
    pub fn answer_challenge(env: Env, operator: Address, challenge_id: u32, answer_ref: String) {
        operator.require_auth();
        let cfg = config(&env);
        let mut challenge = load_challenge(&env, challenge_id);
        if challenge.node != operator {
            panic_with_error!(&env, Error::NotNodeOperator);
        }
        if challenge.status != ChallengeStatus::Open {
            panic_with_error!(&env, Error::ChallengeNotOpen);
        }
        if env.ledger().sequence() > challenge.deadline_ledger {
            panic_with_error!(&env, Error::ChallengeDeadlinePassed);
        }
        challenge.status = ChallengeStatus::Answered;
        challenge.answer_ref = answer_ref.clone();
        save_challenge(&env, &challenge);
        if challenge.bond > 0 {
            token::Client::new(&env, &cfg.token).transfer(
                &env.current_contract_address(),
                &operator,
                &challenge.bond,
            );
        }
        ChallengeAnswered { node: operator, challenge_id, answer_ref }.publish(&env);
    }

    /// Anyone may turn a challenge that went unanswered past its deadline into
    /// a `CensorshipProven` slash. The challenger's bond is returned.
    pub fn slash_unanswered(env: Env, challenge_id: u32) -> u32 {
        let cfg = config(&env);
        let mut challenge = load_challenge(&env, challenge_id);
        if challenge.status != ChallengeStatus::Open {
            panic_with_error!(&env, Error::ChallengeNotOpen);
        }
        if env.ledger().sequence() <= challenge.deadline_ledger {
            panic_with_error!(&env, Error::ChallengeDeadlineNotReached);
        }
        challenge.status = ChallengeStatus::Slashed;
        save_challenge(&env, &challenge);
        if challenge.bond > 0 {
            token::Client::new(&env, &cfg.token).transfer(
                &env.current_contract_address(),
                &challenge.challenger,
                &challenge.bond,
            );
        }
        apply_slash(
            &env,
            &cfg,
            &challenge.node,
            SlashReason::CensorshipProven,
            String::from_str(&env, "unanswered-challenge"),
            cfg.censorship_slash_amount,
        )
    }

    // ------------------------------------------------------------------ views

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn get_node(env: Env, operator: Address) -> Option<Node> {
        env.storage().persistent().get(&DataKey::Node(operator))
    }

    /// Paged list of every node that ever registered, in registration order.
    pub fn list_nodes(env: Env, start: u32, limit: u32) -> Vec<Node> {
        let list = node_list(&env);
        let mut out = Vec::new(&env);
        let end = start.saturating_add(limit).min(list.len());
        let mut i = start;
        while i < end {
            if let Some(n) = env
                .storage()
                .persistent()
                .get::<_, Node>(&DataKey::Node(list.get_unchecked(i)))
            {
                out.push_back(n);
            }
            i += 1;
        }
        out
    }

    pub fn node_count(env: Env) -> u32 {
        node_list(&env).len()
    }

    pub fn total_staked(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::TotalStaked).unwrap_or(0)
    }

    pub fn get_slash(env: Env, slash_id: u32) -> Option<SlashRecord> {
        env.storage().persistent().get(&DataKey::Slash(slash_id))
    }

    pub fn slash_count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::SlashCount).unwrap_or(0)
    }

    pub fn get_challenge(env: Env, challenge_id: u32) -> Option<Challenge> {
        env.storage().persistent().get(&DataKey::Challenge(challenge_id))
    }

    pub fn challenge_count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::ChallengeCount).unwrap_or(0)
    }
}

// ------------------------------------------------------------------- helpers

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn node_list(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::NodeList)
        .unwrap_or_else(|| Vec::new(env))
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn bump_persistent(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load_node(env: &Env, operator: &Address) -> Node {
    match env.storage().persistent().get(&DataKey::Node(operator.clone())) {
        Some(n) => n,
        None => panic_with_error!(env, Error::NotRegistered),
    }
}

fn save_node(env: &Env, node: &Node) {
    let key = DataKey::Node(node.operator.clone());
    env.storage().persistent().set(&key, node);
    bump_persistent(env, &key);
}

fn load_slash(env: &Env, id: u32) -> SlashRecord {
    match env.storage().persistent().get(&DataKey::Slash(id)) {
        Some(s) => s,
        None => panic_with_error!(env, Error::SlashNotFound),
    }
}

fn save_slash(env: &Env, rec: &SlashRecord) {
    let key = DataKey::Slash(rec.id);
    env.storage().persistent().set(&key, rec);
    bump_persistent(env, &key);
}

fn load_challenge(env: &Env, id: u32) -> Challenge {
    match env.storage().persistent().get(&DataKey::Challenge(id)) {
        Some(c) => c,
        None => panic_with_error!(env, Error::ChallengeNotFound),
    }
}

fn save_challenge(env: &Env, challenge: &Challenge) {
    let key = DataKey::Challenge(challenge.id);
    env.storage().persistent().set(&key, challenge);
    bump_persistent(env, &key);
}

fn next_id(env: &Env, counter: &DataKey) -> u32 {
    let id: u32 = env.storage().instance().get(counter).unwrap_or(0) + 1;
    env.storage().instance().set(counter, &id);
    id
}

fn add_total(env: &Env, delta: i128) {
    let total: i128 = env.storage().instance().get(&DataKey::TotalStaked).unwrap_or(0);
    env.storage().instance().set(&DataKey::TotalStaked, &(total + delta));
}

fn apply_slash(
    env: &Env,
    cfg: &Config,
    operator: &Address,
    reason: SlashReason,
    evidence_ref: String,
    requested: i128,
) -> u32 {
    let mut node = load_node(env, operator);
    let from_staked = requested.min(node.staked);
    let from_unbonding = (requested - from_staked).min(node.unbonding);
    let amount = from_staked + from_unbonding;
    if amount <= 0 {
        panic_with_error!(env, Error::InsufficientStake);
    }
    node.staked -= from_staked;
    node.unbonding -= from_unbonding;
    node.open_slashes += 1;
    if node.status == NodeStatus::Active && node.staked < cfg.min_stake {
        node.status = NodeStatus::Jailed;
    }
    save_node(env, &node);
    add_total(env, -from_staked);

    let id = next_id(env, &DataKey::SlashCount);
    let rec = SlashRecord {
        id,
        node: operator.clone(),
        reason,
        evidence_ref: evidence_ref.clone(),
        amount,
        slashed_at_ledger: env.ledger().sequence(),
        dispute_deadline_ledger: env.ledger().sequence() + cfg.dispute_ledgers,
        disputed: false,
        status: SlashStatus::Pending,
    };
    save_slash(env, &rec);
    bump_instance(env);
    Slashed {
        node: operator.clone(),
        slash_id: id,
        reason,
        evidence_ref,
        amount,
        dispute_deadline_ledger: rec.dispute_deadline_ledger,
    }
    .publish(env);
    id
}

fn finalize(env: &Env, cfg: &Config, mut rec: SlashRecord) {
    rec.status = SlashStatus::Finalized;
    save_slash(env, &rec);
    let mut node = load_node(env, &rec.node);
    node.open_slashes -= 1;
    node.finalized_slashes += 1;
    save_node(env, &node);
    token::Client::new(env, &cfg.token).transfer(
        &env.current_contract_address(),
        &cfg.treasury,
        &rec.amount,
    );
    SlashResolved {
        node: rec.node.clone(),
        slash_id: rec.id,
        status: SlashStatus::Finalized,
        amount: rec.amount,
    }
    .publish(env);
}

fn reverse(env: &Env, cfg: &Config, mut rec: SlashRecord) {
    rec.status = SlashStatus::Reversed;
    save_slash(env, &rec);
    let mut node = load_node(env, &rec.node);
    node.open_slashes -= 1;
    // Returned stake goes back to the bonded balance and counts toward routing again.
    node.staked += rec.amount;
    if node.status == NodeStatus::Jailed && node.staked >= cfg.min_stake {
        node.status = NodeStatus::Active;
    }
    save_node(env, &node);
    add_total(env, rec.amount);
    SlashResolved {
        node: rec.node.clone(),
        slash_id: rec.id,
        status: SlashStatus::Reversed,
        amount: rec.amount,
    }
    .publish(env);
}
