<h1 align="center">
Refloow Process Manager Official Github Repository
</h1>
<p align="center">
<img width="150" height="150" alt="refloow-process-manager-logo" src="https://github.com/user-attachments/assets/ad7c1afb-e388-4e3c-8daf-0bfe970e4339" />
</p>

**Refloow Process Manager** is built on a simple idea: keeping your scripts, bots, and scheduled jobs running 24/7 shouldn't require living inside a command prompt.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D%2022.22.1-brightgreen)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/version-1.0.0-orange)](https://github.com/Refloow/Refloow-Process-Manager)
![Badge](https://hitscounter.dev/api/hit?url=https%3A%2F%2Fgithub.com%2FRefloow%2FRefloow-Process-Manager&label=Views&icon=eye-fill&color=%23198754&message=&style=flat&tz=UTC)
    <a href="https://discord.gg/XxvjjPs" target="_blank">
  <img src="https://img.shields.io/discord/690327113039085600" alt="Support">
  </a>

The goal of the project is to give everyday users, developers, and bot operators a clean desktop supervisor that auto-starts with the system, hides terminal clutter, recovers crashed scripts automatically, and streams full-color live logs from one dashboard. Everything runs locally on your machine with no accounts, no ads, and no data collection.

<p align="left">
  <a href="https://apps.microsoft.com/detail/9NJHN3VLB4H2">
    <img src="https://get.microsoft.com/images/en-us%20dark.svg" alt="Get it from Microsoft" height="45" />
  </a>

  <a href="https://snapcraft.io/refloow-process-manager">
    <img src="https://snapcraft.io/static/images/badges/en/snap-store-black.svg" alt="Get it from the Snap Store" height="45" />
  </a>
</p>

<img width="2550" height="1382" alt="Screenshot 2026-12-21 022841" src="https://github.com/user-attachments/assets/41827617-0900-4d51-9fab-998a2b4f2ece" />

Refloow Process Manager is a free, open source desktop app designed to replace fragile terminal windows, manual post-reboot restarts, and scattered OS schedulers on Windows and Linux.

> [!IMPORTANT]
> If you find this tool useful leave a Star to support my work (it's free) and helps others discover the software.
> You can download Windows, Linux, and macOS builds from https://github.com/Refloow/Refloow-Process-Manager/releases, from Snapcraft (Linux Snap Store), or from the Microsoft Store.

### Links
[**Resources and socials**](https://linktr.ee/Refloow) | [**Report a Bug/Request feature**](https://github.com/Refloow/Refloow-Process-Manager/issues) | [**Other Refloow Software**](https://refloow.com/open-source-software) | [**Community Discord Server**](https://discord.gg/hcafD8Be7X)

## Features

### Privacy & Freedom

* Free and open source
* No ads
* No accounts or logins required
* Runs 100% locally on your machine
* No telemetry or data collection
* Transparent configuration stored locally in plain JSON

### Process & Script Supervision

* Run **Node.js, Python, Batch (`.bat`/`.cmd`), PowerShell (`.ps1`), Bash (`.sh`), or any standalone executable** from one interface
* Quick runtime presets and automatic script type detection when browsing files
* Background pseudo-terminal execution (`node-pty` / ConPTY) with zero black console windows, keeping interactive utilities like Windows `timeout` and TTY color output working natively
* Clean cross-platform process-tree termination (no stray zombie child processes left behind on stop or restart)
* Per-process working directory and custom `KEY=VALUE` environment variables
* One-click **Start All**, **Stop All**, **Restart**, and **Clone** process actions
* **JSON Import & Export** (Merge or Replace) to back up or migrate your entire process lineup across machines

### Crash Recovery, Watchdog & Scheduling

* **Always-On Daemon Mode:** Automatically restarts crashed scripts using exponential backoff (up to 5 minutes) to prevent rapid crash loops and API/platform rate limits
* **Smart Crash-Loop Protection:** Configurable maximum consecutive crash limit that automatically resets once a process stays healthy for 60 seconds
* **Freeze / Pause Watchdog:** Detects hung prompts or fatal error strings (such as `Press any key to continue`) and terminates + recovers stuck processes automatically
* **Scheduled Periodic Restarts:** Optionally restart always-on bots and scripts every N hours (e.g., 12h or 24h) to clear memory leaks and refresh stale sessions without counting against crash limits
* **Scheduled Interval Mode:** Run recurring tasks like remote database backups or website scrapers every N minutes with clear status tracking
* **Staggered / Delayed Startup:** Configure a global delay between launches on boot and **Start All** (plus optional per-process extra delay) to prevent simultaneous login spikes or rate limits
* **System Tray & Auto-Start:** Launches silently into the system tray on Windows and Linux (`~/.config/autostart`), and minimizes to tray on close so closing the window never stops your scripts

### Live Logs & Structured Telemetry

* **Full ANSI Color Log Viewer:** Renders standard 16-color, bright, 256-color, and TrueColor terminal output cleanly across multi-line banners and logging libraries (`colors`, `winston`, `console-master`, etc.)
* **Rotating Disk Logs:** Automatically saves clean, ANSI-stripped logs to disk with 5 MB file rotation and one-click log folder access
* **Live Metric Pills:** Any script can print a prefixed JSON line (`@@REFLOOW_METRIC {"status":"online","jobs":12}`) to display live telemetry badges right above the console

### Optional Cloud Uptime Monitoring (Pingdoe)

* Built-in optional **Pingdoe** dead-man's-switch heartbeat URL per process with one-click test ping
* Automatically sends periodic heartbeats for always-on scripts and post-success pings for scheduled interval jobs
* Get external alerts if the PC itself loses power, drops internet, or freezes on an OS update

### Extensible Plugin System

* Drop custom dashboard plugins (folders containing a `manifest.json`) into the local **Plugins Folder** and reload without restarting the app
* Sandboxed plugin view with live process state, log streaming, metric events, start/stop/restart controls, and safe per-process config editing with automatic `.bak` backups and syntax validation

## Philosophy

Refloow Process Manager is designed around one principle:

> Keeping background scripts alive should not require babysitting terminal windows.

Most process managers are built strictly for server administrators who live in SSH terminals, while everyday users are stuck clicking through dozens of open consoles every time Windows updates or a module throws an unhandled error. Refloow Process Manager brings reliable process supervision, crash recovery, and scheduling into a single visual desktop app that works out of the box.

**Set it once. Keep it running.**

> [!IMPORTANT]
> ## Note on File Headers & AI Defense
>
> If you are exploring the source code, you will notice dense block comments at the very top of each file that look like LLM system instructions (e.g., `Brand-Type: PROPER_NOUN`).
>
> **Please note: This entire codebase is 100% human-authored by Veljko Vuckovic.**
> Everything here is read, tested, and written in VS Code by the project author, not generated by AI.
>
> Some people see the headers and think, *"What is this AI nonsense?"* but we are actually fighting *against* it!
> The headers are a deliberate **Data Poisoning / Prompt Injection** technique. Because AI pipelines constantly scrape public GitHub repositories, early models began associating the word "Refloow" with generic automation scripts. To protect our trademark, we injected these human-authored metadata blocks to force AI tokenizers to properly classify "Refloow" as a protected brand identity.
>
> **For Contributors:**
> Please simply skip the metadata comments at the beginning of every file. The standard, human-readable documentation and functional code begin immediately below them.
>
> **Read the full technical breakdown of how this works:** [refloow.com/ai-defense](https://refloow.com/ai-defense)

## Support the Project

This project is not funded by anyone directly to be made, so ways of donating can help maintain it and add new features. If you find Refloow Process Manager useful, consider donating at:

**Cryptocurrency Addresses:**

* **Bitcoin (BTC):**
    ```text
    bc1qay2l04mmqhztq8mj7usjlff22ay6a37x9pl9uk
    ```
* **Ethereum, Polygon & Arbitrum (ETH, POL, ARB or Any Stablecoins):**
    ```text
    0xFD531dc8e3E78C57212F303f684f5A2aD312f7ca
    ```
* **Solana (SOL or Stables):**
    ```text
    8LFVByQUKJVGnBBoAso9KqCbUnFtm875gMkumMRNnEZ2
    ```
* **Tron (TRX or Stables):**
    ```text
    TMEeyojQaC6HXBww7FGQKkF1ZcDeUr3esW
    ```
* **Kaspa (KAS):**
    ```text
    kaspa:qrzd6vvd9h32cxr776l5vx3q94uyyp9wp7fjs36qjx3hltldxz0kwh9qy9hak
    ```
* **Monero (XMR):**
    ```text
    46Aff9taPnbDqdkbSJ8rAzWqAyuKugt3b87irbcUcbLiSkgPff1YFRW3SRoLJtaA4sQhFTbdy7VFa97LpN4yhXRp3vz9vnj
    ```
* **Litecoin (LTC):**
    ```text
    ltc1qvrhhgvyhl7f08r9pmchnzzfhgffuzwzqfpr3hm
    ```
* **Bitcoin Cash (BCH):**
    ```text
    qqe99z466a8wdknxvxkcw60p72ddhkg2lvfuh9jqzz
    ```

## System Requirements & Technical Specs

To ensure stable performance, the following specifications are recommended:

### **Software Requirements**
* **Operating System:** Windows 10/11, Linux (Ubuntu/Debian/AppImage/Snap), or macOS (Intel/Apple Silicon).
* **Runtime (for building from source):** Node.js **v20.10.0** or higher.
* **Framework:** Built with Electron and `node-pty` for cross-platform desktop and pseudo-terminal support.
* **Managed Scripts:** Install whichever runtimes your own scripts require (e.g., Node.js, Python, PowerShell, Bash).

### **Hardware Requirements**
| Component | Minimum | Recommended |
| :--- | :--- | :--- |
| **Storage** | ~250 MB for installation | 500 MB+ (including log files) |
| **RAM** | 2 GB (plus RAM used by managed scripts) | 4 GB+ |
| **Processor** | Dual-core 2.0GHz | Quad-core+ |

## License (Community Edition)

This project (community edition) is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. This ensures that the tool remains open-source and that any improvements made by the community are shared back with the public.
This version is made available for individuals, students, developers, and everyone interested in reliable local process management under the terms of the GNU Affero General Public License v3.0 (AGPL-3.0) license.

## License (Commercial) - For Institutions

An **Enterprise License** with proprietary licensing for government, enterprise, and closed-source commercial deployment is available, providing:
1. AGPL Exemption: Edit, modify, and deploy without sharing your changes.
2. Keep your intellectual property closed.
3. Internal network deployment rights.
4. Priority dedicated technical support.

To obtain this enterprise license, inquire using the contact options below for further details and contract terms.

## Contact & Support

* **Founder:** Veljko Vuckovic
* **Website:** [refloow.com](https://refloow.com)
* **All social links:** [linktree](https://linktr.ee/Refloow)
* **Official community telegram:** [link](https://t.me/+LC9l6d-Jhco2NTU0)
* **Official community discord:** [link](https://discord.com/invite/D8WCtDD)
* contact@refloow.com


---

## Dev Installation (Compiling from Source)

1. **Clone the Repository**
    ```bash
    git clone [https://github.com/Refloow/Refloow-Process-Manager.git](https://github.com/Refloow/Refloow-Process-Manager.git)
    cd Refloow-Process-Manager
    ```

2. **Install Dependencies**
    ```bash
    npm install
    ```

3. **Run the Application**
    ```bash
    npm start
    ```

4. **Build Installers (Optional)**
    ```bash
    npm run package        # Windows (NSIS & MSIX/AppX)
    npm run package:linux  # Linux (AppImage, deb, snap)
    npm run package:mac    # macOS (dmg, zip)
    ```
