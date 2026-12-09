# Running T3 Code on a small server

A cheap Linux server with 2–8 GB of memory can host T3 Code, a couple of small services, and agents that build and test software. Builds are what run such a server out of memory: a compile or test run can need 1–2 GB more for a minute. This page sets the server up so those spikes make it slower for a while instead of stopping your agents or T3 Code itself.

## Pick a server

Choose a **full virtual machine** (KVM, or what your provider calls a "cloud server" or "VPS") running Ubuntu 22.04 or newer or Debian 12 or newer. Container plans (OpenVZ, LXC, some "budget VPS" offers) cannot add swap, so nothing on this page works there.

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

The setup script adds compressed swap in memory (zram), a small swap file on disk behind it, memory settings tuned for zram, and earlyoom, which stops the largest build process if memory and swap both run out.

1. Download the script and see what it would change. This changes nothing and does not need `sudo`:

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/DanielGGordon/t3code/main/scripts/small-server-memory.sh
   bash small-server-memory.sh --check
   ```

2. Apply it:

   ```sh
   sudo bash small-server-memory.sh --apply
   ```

   It prints memory and swap before and after. Swap you already have is left as it is. If the check says the kernel has no zram module, it adds a larger swap file instead; on Ubuntu you can usually get zram with `sudo apt install linux-modules-extra-$(uname -r)` and a reboot, then run `--apply` again.

3. Protect T3 Code itself. As the user that runs T3 Code (not root):

   ```sh
   t3 service protect
   t3 service restart
   ```

   This reserves memory for the T3 Code server and makes sure agents, never the server or SSH, are stopped first when memory runs out. See [Running T3 Code in the background](./background-service.md#keep-the-server-responsive-under-memory-pressure-linux).

Nothing else needs restarting: agents started after the setup are slowed down under memory pressure instead of being stopped.

Options: `--no-swapfile` skips the disk swap file, `--no-earlyoom` skips earlyoom, and `--user NAME` names the T3 Code account when you run the script as root without `sudo`.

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

Undo removes only what the script added. If too much is swapped out to remove the swap safely, it says so and keeps it; run it again when the server is quieter.
