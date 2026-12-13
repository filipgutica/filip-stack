# Daily T3 gates on WSL

Restore both checks from a reviewed checkout. The installer copies one file.
It leaves the schedules, prompts and thread settings alone.

```sh
python3 -B scripts/schedule-gates/test_stack.py
scripts/schedule-gates/install.sh
cmp scripts/schedule-gates/stack.py "$HOME/.local/share/t3-schedule-gates/stack.py"
```

Use the standard WSL setup with the main checkout at `~/code/filip-stack`,
Linuxbrew at `/home/linuxbrew/.linuxbrew`, an authenticated `gh` and T3's
default data directory. The gate reads T3's local database in read-only mode
to check whether earlier worktrees still need attention.

If you restore the tasks in **Settings → Scheduled tasks**, keep their
existing prompts and use these **Gate script** commands.

**Daily upstream-sync** checks the sources in the third-party notices.

```sh
result=$(/usr/bin/timeout -k 2 48 /usr/bin/python3 -IB "$HOME/.local/share/t3-schedule-gates/stack.py" upstream) || exit 0; [ "$result" != skip ]
```

**Daily release-and-refresh** checks publication, CI, the tap and the local CLI.

```sh
result=$(/usr/bin/timeout -k 2 48 /usr/bin/python3 -IB "$HOME/.local/share/t3-schedule-gates/stack.py" release) || exit 0; [ "$result" != skip ]
```

Only an explicit `skip` suppresses the agent. Errors, missing scripts and
timeouts let the agent investigate. To test without starting a task, run
the Python command directly and check for `run` or `skip`. **Run now**
bypasses the gate.
