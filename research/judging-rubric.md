# UHI judging rubric (from the UHI10 BiShield feedback)

Five categories, each scored 0–5. BiShield scored 3.3 overall: Original 3, Execution 3.5, Impact 3, Functionality 3.5, Presentation 4.

1. **Original Idea:** a genuinely new v4 primitive or mechanism, with little precedent. A score of 1–2 means it closely mirrors an existing solution.
2. **Unique Execution:** meaningful use of v4 primitives (hook callbacks, flash accounting, BeforeSwapDelta), correct BaseHook / getHookPermissions, thoughtful engineering, and solid tests.
3. **Impact:** if deployed at scale, does it solve a meaningful problem for LPs, traders or protocols? Judges weigh both how big the market is and how much it improves.
4. **Functionality:** it works as described. A Unichain Sepolia deployment, passing tests, and an end-to-end demo.
5. **Presentation:** the why before the what, clear visuals, within the time limit, and real understanding of the code.

## How the judge behaved (BiShield)
- Read the code at the function level, naming `_getTargetUnspecified`, `reactiveCallback` and specific test names.
- Rewarded tests that PROVE a claim, for example one that shows the gap against the upstream contract.
- Rewarded fail-safe design: a dead controller leaves the pool normal.
- The "Improve" note hit a limit that our OWN test admitted (tick spacing under 52 rejected), and gave a concrete fix.
  - Lesson: judges find the documented limits and mark down the ones that restrict real pools.
- Slides were praised: they highlighted the data and followed problem, then solution, then reasoning.
- Lowest scores were Original and Impact, which are the pitch categories, not the code.
