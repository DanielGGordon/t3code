# Running T3 Code on a small server

A cheap Linux server with 2–8 GB of memory can host T3 Code, a couple of small services, and agents that build and test software. Builds are what run such a server out of memory: a compile or test run can need 1–2 GB more for a minute. This page sets the server up so those spikes make it slower for a while instead of stopping your agents or T3 Code itself.

## Pick a server

Choose a **full virtual machine** (KVM, or what your provider calls a "cloud server" or "VPS") running Ubuntu 22.04 or newer or Debian 12 or newer, with **at least 4 GB of memory**. 2 GB works for light use only: one or two agents writing code, without real builds.

Container plans (OpenVZ, LXC, some "budget VPS" offers) cannot add swap, the overflow space the server uses when its memory is full, so nothing on this page works there. The check below tells you if your server is one.

What T3 Code uses:

| Part                                    | Memory                                  |
| --------------------------------------- | --------------------------------------- |
| T3 Code server                          | about 650 MB                            |
| Each running agent with its tools       | 200–700 MB, about 350 MB on average     |
| Preview browser, while open             | about 300 MB                            |
| A build or test run started by an agent | 0.5–2 GB or more for as long as it runs |

On a server with 8 GB of memory or less, or when T3 Code runs under a memory limit of 8 GB or less, the T3 Code server switches to a smaller memory profile by itself: it uses about 450 MB instead of 650 MB and takes about a second longer to start. Set `T3CODE_MEMORY_PROFILE=small` to use it on a larger server or `T3CODE_MEMORY_PROFILE=default` to turn it off; for the background service, put the line in [`service.env`](./background-service.md#configure-the-service-environment) and run `t3 service restart`.

What to expect after the setup below:

| Memory | Works well                                                                 | Gets slow                                                              |
| ------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 2 GB   | One or two agents writing code, one small service                          | Any real build; two agents building at once can take many times longer |
| 4 GB   | Three or four agents, a small service, one build at a time                 | Two large builds at once, or a build with the preview browser open     |
| 8 GB   | Six or more agents, a couple of services, parallel builds, preview browser | Several large builds at once (big Rust, C++, or Android projects)      |

There is no limit on how many agents you run. More agents than the table suggests still work, they just spend more time waiting on memory.

## Set up swap and the out-of-memory policy

The setup script adds:

- **zram**: swap kept in memory, compressed. Idle memory is squeezed to a third or half of its size instead of being written to disk, which is far faster.
- A small **swap file** on disk behind zram, for when zram is full.
- Memory settings tuned for zram.
- **earlyoom**: a small service that stops the largest build or tool process when memory and swap are both nearly gone, before the server freezes.

1. Download the script and see what it would change. This changes nothing and does not need `sudo`:

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/DanielGGordon/t3code/main/scripts/small-server-memory.sh
   bash small-server-memory.sh --check
   ```

   The end of the output, under **What --apply would do**, lists each change. If it says the server is a container instead, stop here: swap cannot be added on that plan.

2. On Ubuntu, check the line `zram kernel module:`. Ubuntu's standard cloud images leave zram out, so it usually says `no`, and the plan prints the command that adds it:

   ```sh
   sudo apt install linux-modules-extra-$(uname -r) linux-image-generic
   ```

   This takes about 1 GB of disk and keeps zram working after kernel updates. No reboot is needed. Skip it and the script uses a larger swap file on disk instead, which works but is slower. Debian 12 already has zram.

3. Apply it:

   ```sh
   sudo bash small-server-memory.sh --apply
   ```

   It prints memory and swap before and after. With zram, the `After` list shows `/dev/zram0` with priority 100 and `/t3code.swapfile` with priority 10. Swap, zram, or earlyoom you already had is left as it is. Running `--apply` again is safe; if nothing needs changing it says `Everything was already set up; nothing changed.` Everything comes back by itself after a reboot.

4. Protect T3 Code itself. As the user that runs T3 Code (not root):

   ```sh
   t3 service protect
   t3 service restart
   ```

   This reserves memory for the T3 Code server and makes sure agents, never the server or SSH, are stopped first when memory runs out. See [Running T3 Code in the background](./background-service.md#keep-the-server-responsive-under-memory-pressure-linux).

Nothing else needs restarting: agents started after the setup are slowed down under memory pressure instead of being stopped.

Options: `--no-swapfile` skips the disk swap file, `--no-earlyoom` skips earlyoom, and `--user NAME` names the T3 Code account when you run the script as root without `sudo`.

If a kernel update ever leaves the server without zram, `--check` says so and prints the command that brings it back; the swap file keeps working in the meantime.

## What happens when memory runs low

1. Agents slow down first. Their memory is moved into compressed swap while T3 Code and your services keep theirs.
2. When compressed swap fills up, the disk swap file takes the overflow. This is much slower.
3. If memory and swap both run out, earlyoom stops the biggest build or tool process (a compiler, a linker, a test browser). The agent sees its command fail and can retry with less parallelism.
4. If the agent itself has to be stopped, its turn ends with an error such as **Killed: out of memory.** Send a new message to continue the thread.

The T3 Code server and SSH stay up through all of this, so you can still connect and see what happened.

## Your own services

Services you run with systemd already rank behind agents when something has to be stopped. To make an important one rank behind everything else, add an override:

```sh
sudo systemctl edit myapp.service
```

```ini
[Service]
OOMScoreAdjust=-500
```

Then run `sudo systemctl restart myapp.service`.

## Is the server swapping too much?

- T3 Code shows **Low on memory** in the sidebar and names the agents using the most memory; you can force stop one there.
- `free -h` shows how much swap is in use. Some swap in use is normal and fine.
- `vmstat 5` shows memory moving in and out of swap in the `si` and `so` columns. Small numbers now and then are fine; large numbers on every line for minutes mean the server is spending its time swapping.
- `cat /proc/pressure/memory` shows the share of time work waited on memory. A `some avg60` above 20 for long stretches means agents are noticeably slowed.

If it happens often:

- Ask agents to build with less parallelism (for example `make -j1`, `cargo build -j 1`, or `--workers=1` for test runners), or put that in the project's agent instructions.
- Close preview browsers you are not using.
- Settle or stop idle threads that keep background processes, like dev servers, running.
- Move to the next server size. Swap smooths out spikes; it does not replace memory you use all the time.

## Undo

```sh
sudo bash small-server-memory.sh --undo
t3 service protect --undo
```

Undo removes only what the script added, including earlyoom if the script installed it, and puts the memory settings back as they were. If too much is swapped out to take back into memory safely, it says so and changes nothing; run it again when the server is quieter.
