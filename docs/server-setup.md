# Setting up the server (Oracle Cloud, free)

This puts the app on a free Oracle Cloud server, at `https://maintenance.example.org`. It takes about an hour, most of it waiting. Google Cloud works the same way from step 4; see the end.

You need: the Oracle account, a private folder (not in the repository) with `.env` and `setup.sh` in it, and access to the GitHub repository.

## 1. Stay on free only

- Never click **Upgrade to Pay As You Go**. Without it, nothing is charged, and after 30 days the account keeps only what is **Always Free**.
- Make a budget alert: menu **☰ → Billing & Cost Management → Budgets → Create Budget**. Amount **1** (US$), alert at **100%** of actual spending, to your email. Any charge at all then sends an email.

## 2. Create the server

Menu **☰ → Compute → Instances → Create instance**.

1. **Name:** `hic-maintenance`.
2. **Image and shape → Edit.**
   - **Image:** Change image → **Ubuntu** → **Canonical Ubuntu 24.04** (the one without "Minimal").
   - **Shape:** Change shape → **Ampere** → **VM.Standard.A1.Flex**, **2 OCPUs** and **12 GB** memory. It must say **Always Free-eligible**.
   - If it says **Out of capacity**: try another **availability domain** (AD-1, AD-2, AD-3) under Placement, or 1 OCPU and 6 GB, or try again later.
3. **Networking:** keep **Create new virtual cloud network** and **public subnet**, and **Assign a public IPv4 address** on.
4. **Add SSH keys:** **Generate a key pair for me → Save private key**. Save it into that private folder as `server-key.key`. Without it you cannot reach the server; keep it with the passwords.
5. **Boot volume:** leave as it is.
6. **Create.** After a minute or two it says **Running**. Copy its **Public IP address**.

## 3. Open the web ports in Oracle

On the instance page: **Subnet** link → **Security** (or Security Lists) → **Default Security List** → **Add Ingress Rules**. Add two rules:

| Source CIDR | IP protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

## 4. Point the address at the server

Send this to the person who manages `example.org`:

> Please add an **A record**: name `maintenance`, value **(the public IP address)**, TTL as low as allowed. If the domain uses Cloudflare, set it to **DNS only** (grey cloud).

The setup works before this is done; only HTTPS waits for it.

## 5. Run the setup

On this computer, open **PowerShell** in that private folder (in File Explorer: click the address bar, type `powershell`, Enter). Replace `IP` with the public IP address.

```
icacls server-key.key /inheritance:r /grant:r "$($env:USERNAME):(R)"
scp -i server-key.key setup.sh .env ubuntu@IP:~
ssh -i server-key.key ubuntu@IP
```

The first time, it asks whether to trust the server: type `yes`. You are now on the server. Run:

```
DOMAIN=maintenance.example.org REPO=git@github.com:you/your-copy.git bash setup.sh
```

It takes about 10 minutes. Once, it stops and shows a line starting with `ssh-ed25519`. Then, on github.com: the repository → **Settings → Deploy keys → Add deploy key**, title `Oracle server`, paste that line, leave **Allow write access** off, **Add key**. Press Enter on the server.

At the end it says **Done. Open https://maintenance.example.org**, or that the address does not point here yet. In that case, wait for step 4 and run the same command again.

Then remove the settings from the home folder, since the app has its own copy now: `rm ~/.env`, and type `exit`.

## 6. Check

- Open `https://maintenance.example.org` and sign in with your usual password. The data is the same as before, since it is in Supabase.
- Click **Forgot password** and check that the email arrives and its link opens.
- **Stop the app on your own computer.** Only one copy may run at a time.

## Later: updates

Connect as in step 5 (`ssh -i server-key.key ubuntu@IP`) and run:

```
bash /opt/hic-maintenance/deploy/update.sh
```

It fetches the newest version from GitHub, builds it and restarts the app.

## When something is wrong

| What you see | What to do |
|---|---|
| The page does not open at all | Steps 3 and 4: the ports in Oracle, and the A record. Running the setup command again opens the ports on the server. |
| "502 Bad Gateway" | The app is not running. On the server: `sudo journalctl -u hic-maintenance -n 50` shows why. |
| A setting is missing or wrong | On the server: `sudo nano /opt/hic-maintenance/.env`, save, then `sudo systemctl restart hic-maintenance`. |
| `ssh` says the key is too open | Run the `icacls` line of step 5 again. |

## Google Cloud instead

Create the server under **Compute Engine → VM instances → Create instance**: region `us-east1`, type **e2-micro**, boot disk **Ubuntu 24.04**, disk type **Standard persistent disk**, and **Allow HTTP and HTTPS traffic** on. Add your SSH key under **Security → Manage access**, or use the **SSH** button in the console and upload `setup.sh` and `.env` with its **Upload file** menu. Then continue with step 4. The setup adds spare memory by itself, since this server has only 1 GB. Expect about $3.65 a month for its public address.
