# Arbiter

Send the current head to one read-only arbiter for one verdict. Give it the open IDs, both sides of each dispute with evidence, the patch since the last reviewed state, and the diff size before and after review. Limit it to those IDs, regressions from that patch, and whether review growth goes beyond the change's intent. It settles each dispute.

Choose a model that neither led nor reviewed. Models from the same provider can be independent, such as Opus and Fable. Use the user's named arbiter if independent. If it participated, ask for a different one. Without an explicit choice, use Astra unless it led or reviewed, then Fable. If both participated, ask the user to name an independent arbiter. Use the latest version at high effort unless the user specifies otherwise. No delegation. Require `file:line` evidence. Only findings that would make someone do the wrong thing block approval.

- APPROVE approves the loop. A spent budget alone never does.
- Anything else, or no route to the selected arbiter, leaves the loop stuck. Any later change to behavior goes to the user. Do not substitute a model or arbitrate again.
