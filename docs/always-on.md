# Running Echo on an always-on machine

Echo only plans, publishes and answers while it runs. If your PC sleeps at night, posts due then wait until it wakes. To keep Echo running all the time for free, run it on a machine that stays on, and reach the dashboard privately over Tailscale. The dashboard has no login, so it must never be exposed to the internet.

Two free options:

- **A spare PC or mini PC at home** (Windows, macOS or Linux). On Windows, install Echo for Windows, turn on *Start with Windows* in its tray menu, and set the PC to never sleep.
- **An Oracle Cloud Always Free VM** (Ampere A1, up to 4 cores and 24 GB of RAM, Linux). Oracle asks for a card to verify your identity, but Always Free resources aren't charged. This guide uses it.

In both cases, Ollama runs on the same machine. A machine without a GPU drafts slowly with `qwen3:8b`; `qwen3:4b` is faster.

## 1. Create the VM

1. Sign up at https://www.oracle.com/cloud/free/ and create a Compute instance: image **Ubuntu 24.04**, shape **VM.Standard.A1.Flex** (for example 4 OCPUs and 24 GB), and add your SSH key.
2. Leave the default security list as it is: it opens only SSH (port 22). Don't open port 3000 or any other port for Echo.
3. Sign in: `ssh ubuntu@<public-ip>`.

## 2. Install what Echo needs

```
sudo apt update && sudo apt install -y git curl
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen3:4b
ollama pull nomic-embed-text
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

`tailscale up` prints a link: open it and add the VM to your tailnet (the free plan is enough). Install Tailscale on your own PC and phone too, signed in to the same account.

## 3. Install Echo

```
git clone <your Echo repository> echo && cd echo
corepack enable
corepack pnpm install
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # put this in APP_SECRET
```

Set `AI_MODEL=qwen3:4b` in `.env` (or keep `qwen3:8b` on a bigger VM), then build:

```
corepack pnpm build
```

## 4. Run it as services

Run each part under systemd so it starts at boot and restarts if it stops. Create `/etc/systemd/system/echo-db.service`:

```
[Unit]
Description=Echo database (PGlite)
After=network.target

[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/echo
ExecStart=/usr/bin/corepack pnpm db:lite
Restart=always

[Install]
WantedBy=multi-user.target
```

And `/etc/systemd/system/echo.service`:

```
[Unit]
Description=Echo dashboard, worker and bots
After=echo-db.service ollama.service
Requires=echo-db.service

[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/echo
ExecStartPre=/usr/bin/corepack pnpm db:migrate
ExecStart=/usr/bin/corepack pnpm start
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

Then:

```
sudo systemctl daemon-reload
sudo systemctl enable --now echo-db echo
journalctl -u echo -f      # the worker logs "[worker] running" once it's up
```

The dashboard listens on 127.0.0.1:3000 only, so nothing on the internet can reach it.

## 5. Open the dashboard over Tailscale

Share the dashboard with your tailnet only:

```
sudo tailscale serve --bg 3000
```

It prints an address like `https://echo-vm.your-tailnet.ts.net`. Open it from any device signed in to your Tailscale account. `tailscale serve` is private to your tailnet; **never use `tailscale funnel` for port 3000**, because Funnel makes a port public.

If you use LinkedIn, set `LINKEDIN_REDIRECT_URI` to `https://echo-vm.your-tailnet.ts.net/api/linkedin/callback` and add the same address in your LinkedIn app.

## 6. Public parts (optional)

Instagram image cards, the newsletter sign-up form and unsubscribe links need a public address. They're served by Echo's separate public server (port 3101 by default), which exposes only those routes. To publish just that port:

```
sudo tailscale funnel --bg 3101
```

Put the address it prints in `PUBLIC_URL` in `.env`, then `sudo systemctl restart echo`.

## Day to day

- Drafts and replies still arrive in Telegram, so you rarely need the dashboard.
- To update: `cd ~/echo && git pull && corepack pnpm install && corepack pnpm build && sudo systemctl restart echo`.
- To back up: stop Echo (`sudo systemctl stop echo echo-db`), copy `~/echo/data` and `~/echo/.env`, then start it again.
