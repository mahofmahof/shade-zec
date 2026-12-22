import Std

/-!
An abstract transition model of `ShadeZECVault.sol`, not a proof about EVM
bytecode. List indices are swap IDs and missing entries correspond to `None`.
`Nat` represents exact arithmetic on successful checked Solidity operations;
`Word` and `Address` model the corresponding fixed-width values. The SHA-256
function is a parameter: no cryptographic property of it is assumed or proved.

Claim/refund steps represent committed effects, after successful payment. A
reverted transaction contributes no state changes (`stutter`). Callbacks,
serialization, gas, and the external Zcash leg are not modeled. The balance
invariants concern recorded liabilities, not the vault's raw BNB balance.
Registry activation, advertised fees, and statistics are abstracted away;
the model covers the accounting of successful deposits, swaps and withdrawals.
-/

namespace ShadeZEC

abbrev Word := BitVec 256
abbrev Address := BitVec 160

inductive Status where
  | open | claimed | refunded
  deriving DecidableEq

structure Swap where
  maker : Address
  stealthRecipient : Address
  amount : Nat
  hashlock : Word
  noteCommitment : Word
  timelock : BitVec 64
  status : Status
  claimedNullifier : Word
  solver : Address
  bondLock : Nat
  auditCommitment : Word

def Swap.openAmount (s : Swap) : Nat :=
  if s.status = .open then s.amount else 0

def openSum (swaps : List Swap) : Nat :=
  (swaps.map Swap.openAmount).sum

def Swap.openLockFor (s : Swap) (solver : Address) : Nat :=
  if s.status = .open ∧ s.solver = solver then s.bondLock else 0

def lockSum (swaps : List Swap) (solver : Address) : Nat :=
  (swaps.map (fun s => s.openLockFor solver)).sum

structure Bonds where
  total : Address → Nat
  locked : Address → Nat
  aggregate : Nat

def Bonds.empty : Bonds := ⟨fun _ => 0, fun _ => 0, 0⟩

private def adjust (f : Address → Nat) (solver : Address) (op : Nat → Nat) : Address → Nat :=
  fun a => if a = solver then op (f a) else f a

def Bonds.deposit (b : Bonds) (solver : Address) (amount : Nat) : Bonds :=
  { b with total := adjust b.total solver (· + amount), aggregate := b.aggregate + amount }

def Bonds.withdraw (b : Bonds) (solver : Address) (amount : Nat) : Bonds :=
  { b with total := adjust b.total solver (· - amount), aggregate := b.aggregate - amount }

def Bonds.lock (b : Bonds) (solver : Address) (amount : Nat) : Bonds :=
  { b with locked := adjust b.locked solver (· + amount) }

def Bonds.release (b : Bonds) (solver : Address) (amount : Nat) : Bonds :=
  { b with locked := adjust b.locked solver (· - amount) }

def Bonds.slash (b : Bonds) (solver : Address) (amount : Nat) : Bonds :=
  (b.withdraw solver amount).release solver amount

def requiredBond (solver : Address) (amount : Nat) : Nat :=
  if solver = 0 then 0 else max 1 (amount / 10)

structure State where
  swaps : List Swap
  escrow : Nat
  usedNullifiers : List Word
  bonds : Bonds

def initial : State := ⟨[], 0, [], .empty⟩

def State.swapAt (s : State) (id : Nat) : Option Swap := s.swaps[id]?

inductive Action where
  | open (id : Nat)
  | claim (id : Nat) (now : Nat) (preimage nullifier : Word)
  | refund (id : Nat) (now : Nat)
  | deposit (solver : Address) (amount : Nat)
  | withdraw (solver : Address) (amount : Nat)
  | stutter

/-- Successful operations and effect-free reverts. The nullifier list models
membership in the Solidity mapping, not a Zcash protocol validity check. -/
inductive Step (hash : Word → Word) : State → Action → State → Prop where
  | opened {xs used escrow now maker stealthRecipient amount hashlock note deadline solver audit bonds}
      (positive : 0 < amount) (validHash : hashlock ≠ 0) (validNote : note ≠ 0)
      (validRecipient : stealthRecipient ≠ 0) (distinct : stealthRecipient ≠ maker)
      (future : now < deadline.toNat) (otherSolver : solver = 0 ∨ solver ≠ maker)
      (free : requiredBond solver amount ≤ bonds.total solver - bonds.locked solver) :
      Step hash ⟨xs, escrow, used, bonds⟩ (.open xs.length)
        ⟨xs ++ [⟨maker, stealthRecipient, amount, hashlock, note, deadline, .open, 0,
            solver, requiredBond solver amount, audit⟩],
          escrow + amount, used, bonds.lock solver (requiredBond solver amount)⟩
  | claim {pre post swap escrow used now preimage nullifier bonds}
      (isOpen : swap.status = .open) (unexpired : now < swap.timelock.toNat)
      (nonzero : nullifier ≠ 0) (fresh : nullifier ∉ used)
      (hashMatches : hash preimage = swap.hashlock) (funded : swap.amount ≤ escrow) :
      Step hash ⟨pre ++ swap :: post, escrow, used, bonds⟩
        (.claim pre.length now preimage nullifier)
        ⟨pre ++ { swap with status := .claimed, claimedNullifier := nullifier } :: post,
          escrow - swap.amount, nullifier :: used, bonds.release swap.solver swap.bondLock⟩
  | refund {pre post swap escrow used now bonds}
      (isOpen : swap.status = .open) (expired : swap.timelock.toNat ≤ now)
      (funded : swap.amount ≤ escrow) (covered : swap.bondLock ≤ bonds.aggregate) :
      Step hash ⟨pre ++ swap :: post, escrow, used, bonds⟩ (.refund pre.length now)
        ⟨pre ++ { swap with status := .refunded } :: post, escrow - swap.amount, used,
          bonds.slash swap.solver swap.bondLock⟩
  | deposit {xs escrow used bonds solver amount} :
      Step hash ⟨xs, escrow, used, bonds⟩ (.deposit solver amount)
        ⟨xs, escrow, used, bonds.deposit solver amount⟩
  | withdraw {xs escrow used bonds solver amount}
      (free : amount ≤ bonds.total solver - bonds.locked solver)
      (covered : amount ≤ bonds.aggregate) :
      Step hash ⟨xs, escrow, used, bonds⟩ (.withdraw solver amount)
        ⟨xs, escrow, used, bonds.withdraw solver amount⟩
  | stutter (s : State) : Step hash s .stutter s

/-- A finite execution, extended by one operation at a time. -/
inductive Trace (hash : Word → Word) (start : State) : State → Prop where
  | refl : Trace hash start start
  | tail {before after action} :
      Trace hash start before → Step hash before action after → Trace hash start after

private theorem at_middle (pre post : List Swap) (s : Swap) :
    (pre ++ s :: post)[pre.length]? = some s := by
  rw [List.getElem?_append_right (Nat.le_refl _)]
  simp

private theorem at_other (pre post : List Swap) (s t : Swap) (id : Nat)
    (other : id ≠ pre.length) :
    (pre ++ s :: post)[id]? = (pre ++ t :: post)[id]? := by
  rw [List.getElem?_append, List.getElem?_append]
  split
  · rfl
  · have h : id - pre.length = (id - pre.length - 1) + 1 := by omega
    rw [h]
    rfl

private theorem append_preserves_existing {xs : List Swap} {id : Nat} {s t : Swap}
    (found : xs[id]? = some s) : (xs ++ [t])[id]? = some s := by
  have bound : id < xs.length := by
    by_cases h : id < xs.length
    · exact h
    ·
      rw [List.getElem?_eq_none (Nat.le_of_not_gt h)] at found
      contradiction
  rw [List.getElem?_append_left bound, found]

/-- A successful refund starts from an open swap at or past its timelock. -/
theorem timelock_refund_safety {hash : Word → Word} {before after : State} {id now : Nat}
    (step : Step hash before (.refund id now) after) :
    ∃ s, before.swapAt id = some s ∧ s.status = .open ∧ s.timelock.toNat ≤ now := by
  cases step with
  | refund isOpen expired _ _ =>
    exact ⟨_, at_middle _ _ _, isOpen, expired⟩

/-- A successful claim starts from an open, unexpired swap and matches its hashlock. -/
theorem preimage_hashlock_soundness {hash : Word → Word} {before after : State}
    {id now : Nat} {preimage nullifier : Word}
    (step : Step hash before (.claim id now preimage nullifier) after) :
    ∃ s, before.swapAt id = some s ∧ s.status = .open ∧ now < s.timelock.toNat ∧
      hash preimage = s.hashlock := by
  cases step with
  | claim isOpen unexpired _ _ hashMatches _ =>
    exact ⟨_, at_middle _ _ _, isOpen, unexpired, hashMatches⟩

private theorem openSum_append (xs ys : List Swap) :
    openSum (xs ++ ys) = openSum xs + openSum ys := by
  simp [openSum, List.map_append, List.sum_append]

private theorem openSum_cons (s : Swap) (xs : List Swap) :
    openSum (s :: xs) = s.openAmount + openSum xs := rfl

/-- Each committed operation preserves the equality between the recorded escrow
and the sum of *all* open swaps, not just the swap being acted upon. -/
theorem escrow_step_conservation {hash : Word → Word} {before after : State} {a : Action}
    (step : Step hash before a after) (balanced : before.escrow = openSum before.swaps) :
    after.escrow = openSum after.swaps := by
  cases step with
  | opened =>
    simpa [openSum_append, openSum_cons, Swap.openAmount, openSum] using balanced
  | claim isOpen _ _ _ _ _ =>
    simp [openSum_append, openSum_cons, Swap.openAmount, isOpen] at balanced ⊢
    omega
  | refund isOpen _ _ _ =>
    simp [openSum_append, openSum_cons, Swap.openAmount, isOpen] at balanced ⊢
    omega
  | deposit | withdraw | stutter => exact balanced

/-- The liability invariant holds from deployment along every finite execution. -/
theorem escrow_balance_conservation {hash : Word → Word} {s : State}
    (execution : Trace hash initial s) : s.escrow = openSum s.swaps := by
  induction execution with
  | refl => rfl
  | tail _ step ih => exact escrow_step_conservation step ih

private theorem terminal_step {hash : Word → Word} {before after : State} {a : Action}
    {id : Nat} {s : Swap} (step : Step hash before a after)
    (found : before.swapAt id = some s) (terminal : s.status ≠ .open) :
    after.swapAt id = some s := by
  cases step with
  | opened => exact append_preserves_existing found
  | deposit | withdraw | stutter => exact found
  | @claim pre post target _ _ _ _ _ _ isOpen _ _ _ _ _ =>
    change (pre ++ target :: post)[id]? = some s at found
    by_cases h : id = pre.length
    · rw [h, at_middle] at found
      cases found
      exact False.elim (terminal isOpen)
    · change (pre ++ _ :: post)[id]? = some s
      rw [← at_other pre post target _ id h]
      exact found
  | @refund pre post target _ _ _ _ isOpen _ _ _ =>
    change (pre ++ target :: post)[id]? = some s at found
    by_cases h : id = pre.length
    · rw [h, at_middle] at found
      cases found
      exact False.elim (terminal isOpen)
    · change (pre ++ _ :: post)[id]? = some s
      rw [← at_other pre post target _ id h]
      exact found

/-- A terminal swap keeps its entire record, including its status, forever. -/
theorem swap_terminal_stability {hash : Word → Word} {before after : State}
    {id : Nat} {s : Swap} (execution : Trace hash before after)
    (found : before.swapAt id = some s) (terminal : s.status ≠ .open) :
    after.swapAt id = some s := by
  induction execution with
  | refl => exact found
  | tail _ step ih => exact terminal_step step ih terminal

/-- An ID cannot exhibit both terminal statuses on a single execution, in
    either order. This does not rule out different outcomes on different traces. -/
theorem atomic_exclusivity {hash : Word → Word} {before after : State}
    {id : Nat} {s t : Swap} (execution : Trace hash before after)
    (first : before.swapAt id = some s) (last : after.swapAt id = some t) :
    ¬ ((s.status = .claimed ∧ t.status = .refunded) ∨
       (s.status = .refunded ∧ t.status = .claimed)) := by
  intro both
  have terminal : s.status ≠ .open := by
    rcases both with ⟨h, _⟩ | ⟨h, _⟩ <;> simp [h]
  have stable := swap_terminal_stability execution first terminal
  have same : s = t := Option.some.inj (stable.symm.trans last)
  subst t
  rcases both with ⟨left, right⟩ | ⟨left, right⟩ <;> simp [left] at right

private theorem nullifier_step_monotone {hash : Word → Word} {before after : State}
    {a : Action} {n : Word} (step : Step hash before a after)
    (used : n ∈ before.usedNullifiers) : n ∈ after.usedNullifiers := by
  cases step with
  | claim => exact List.mem_cons_of_mem _ used
  | opened | refund | deposit | withdraw | stutter => exact used

private theorem nullifier_trace_monotone {hash : Word → Word} {before after : State}
    {n : Word} (execution : Trace hash before after) (used : n ∈ before.usedNullifiers) :
    n ∈ after.usedNullifiers := by
  induction execution with
  | refl => exact used
  | tail _ step ih => exact nullifier_step_monotone step ih

/-- After any successful claim, its nullifier cannot be used in a later claim
    on any ID, even after an arbitrary intervening execution. -/
theorem nullifier_uniqueness {hash : Word → Word} {before claimed later final : State}
    {id otherId now laterNow : Nat} {preimage laterPreimage n : Word}
    (first : Step hash before (.claim id now preimage n) claimed)
    (execution : Trace hash claimed later) :
    ¬ Step hash later (.claim otherId laterNow laterPreimage n) final := by
  have recorded : n ∈ claimed.usedNullifiers := by
    cases first with
    | claim => exact List.mem_cons_self
  have stillUsed := nullifier_trace_monotone execution recorded
  intro second
  cases second with
  | claim _ _ _ fresh _ _ => exact fresh stillUsed

private theorem lockSum_append (xs ys : List Swap) (solver : Address) :
    lockSum (xs ++ ys) solver = lockSum xs solver + lockSum ys solver := by
  simp [lockSum, List.map_append, List.sum_append]

private theorem lockSum_cons (s : Swap) (xs : List Swap) (solver : Address) :
    lockSum (s :: xs) solver = s.openLockFor solver + lockSum xs solver := rfl

/-- Every recorded lock belongs to an open swap, and each solver covers all
    its open locks with its own total bond. -/
def State.bondsBalanced (s : State) : Prop :=
  ∀ solver, s.bonds.locked solver = lockSum s.swaps solver ∧
    s.bonds.locked solver ≤ s.bonds.total solver

theorem bond_step_conservation {hash : Word → Word} {before after : State} {a : Action}
    (step : Step hash before a after) (balanced : before.bondsBalanced) :
    after.bondsBalanced := by
  intro who
  have ⟨locks, funded⟩ := balanced who
  cases step with
  | @opened xs _ _ _ _ _ _ _ _ _ solver _ _ _ _ _ _ _ _ free =>
    by_cases same : who = solver
    · subst who
      simp [Bonds.lock, adjust, lockSum, Swap.openLockFor] at locks funded ⊢
      omega
    · simp [Bonds.lock, adjust, lockSum, Swap.openLockFor,
        same, Ne.symm same] at locks funded ⊢
      exact ⟨locks, funded⟩
  | @claim pre post swap _ _ _ _ _ _ isOpen _ _ _ _ _ =>
    by_cases same : who = swap.solver
    · subst who
      simp [Bonds.release, adjust, lockSum_append, lockSum_cons, Swap.openLockFor, isOpen] at locks funded ⊢
      omega
    · simp [Bonds.release, adjust, lockSum_append, lockSum_cons, Swap.openLockFor,
        same, Ne.symm same] at locks funded ⊢
      exact ⟨locks, funded⟩
  | @refund pre post swap _ _ _ _ isOpen _ _ _ =>
    by_cases same : who = swap.solver
    · subst who
      simp [Bonds.slash, Bonds.release, Bonds.withdraw, adjust, lockSum_append, lockSum_cons,
        Swap.openLockFor, isOpen] at locks funded ⊢
      omega
    · simp [Bonds.slash, Bonds.release, Bonds.withdraw, adjust, lockSum_append, lockSum_cons,
        Swap.openLockFor, same, Ne.symm same] at locks funded ⊢
      exact ⟨locks, funded⟩
  | @deposit _ _ _ _ solver _ =>
    by_cases same : who = solver <;> simp [Bonds.deposit, adjust, same] at locks funded ⊢ <;> omega
  | @withdraw _ _ _ _ solver _ free _ =>
    by_cases same : who = solver
    · subst who
      simp [Bonds.withdraw, adjust] at locks funded ⊢
      omega
    · simpa [Bonds.withdraw, adjust, same] using And.intro locks funded
  | stutter => exact ⟨locks, funded⟩

/-- Collateral conservation holds for every successful execution from deployment. -/
theorem solver_bond_conservation {hash : Word → Word} {s : State}
    (execution : Trace hash initial s) : s.bondsBalanced := by
  induction execution with
  | refl => intro solver; exact ⟨rfl, Nat.le_refl _⟩
  | tail _ step ih => exact bond_step_conservation step ih

/-- An expired refund removes exactly its own lock from both the assigned
    solver's balance and aggregate bonds. It preserves free collateral, and the joint
    liability falls by the exact maker payout (principal plus slashed bond). -/
theorem solver_slashing_safety {hash : Word → Word} {before after : State} {id now : Nat}
    (balanced : before.bondsBalanced) (step : Step hash before (.refund id now) after) :
    ∃ swap, before.swapAt id = some swap ∧ swap.status = .open ∧ swap.timelock.toNat ≤ now ∧
      after.bonds.aggregate + swap.bondLock = before.bonds.aggregate ∧
      after.bonds.total swap.solver + swap.bondLock = before.bonds.total swap.solver ∧
      after.bonds.locked swap.solver + swap.bondLock = before.bonds.locked swap.solver ∧
      after.bonds.total swap.solver - after.bonds.locked swap.solver =
        before.bonds.total swap.solver - before.bonds.locked swap.solver ∧
      after.escrow + after.bonds.aggregate + (swap.amount + swap.bondLock) =
        before.escrow + before.bonds.aggregate := by
  cases step with
  | @refund pre post swap _ _ _ bonds isOpen expired principalCovered covered =>
    have ⟨locks, funded⟩ := balanced swap.solver
    simp [lockSum_append, lockSum_cons, Swap.openLockFor, isOpen] at locks
    change bonds.locked swap.solver ≤ bonds.total swap.solver at funded
    refine ⟨swap, at_middle _ _ _, isOpen, expired, ?_⟩
    simp [Bonds.slash, Bonds.release, Bonds.withdraw, adjust]
    omega

end ShadeZEC

#print axioms ShadeZEC.atomic_exclusivity
#print axioms ShadeZEC.timelock_refund_safety
#print axioms ShadeZEC.preimage_hashlock_soundness
#print axioms ShadeZEC.escrow_balance_conservation
#print axioms ShadeZEC.nullifier_uniqueness
#print axioms ShadeZEC.swap_terminal_stability
#print axioms ShadeZEC.solver_bond_conservation
#print axioms ShadeZEC.solver_slashing_safety
