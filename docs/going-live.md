# Going live

This guide takes the app from your own computer to a website your team can use. You do not need to be a programmer, but you do need patience for a few accounts and settings. Plan one quiet day for the steps, then a few weeks of trial beside the old system.

Nothing goes live by itself. Until you fill in the settings below, the app sends no email and uses no outside service.

> The steps for hosting, Supabase and email were written without trying them on real accounts. Follow them on a **trial copy** first (step 6). If something does not match, stop there and have it looked at.

## What you have to decide

| Decision | Why it matters | A sensible choice |
|---|---|---|
| Who owns the accounts | If one person leaves, the app must not leave with them | A shared organization address, with two people who can sign in |
| Who pays | Three or four small subscriptions, possibly a domain | Look up current prices before you start |
| The web address | It is in every email and printed QR code, and is hard to change later | Something like `maintenance.` in front of your own domain |
| Where the data is stored | Supabase asks for a region and it cannot be changed later. Your organization may have rules | The region closest to you that your rules allow |
| Which web host | It must run a Docker container all the time, as exactly **one** copy | Any host that offers this; see step 4 |
| The address emails come from | Staff must recognize it | `maintenance@` your own domain |
| When the old system stops | Two systems for too long means nobody trusts either | Choose the date before the trial starts |
| Who may make and keep backups | A backup holds everything, including contacts | Two named people |

## The accounts

| Account | What it is for |
|---|---|
| **Supabase** | Keeps the database and the pictures and files |
| **A web host** that runs Docker containers | Runs the app day and night |
| **An email service** that offers SMTP | Sends invitations, password links and notices |
| **Your domain** (probably there already) | The web address, and proof that emails are really yours |
| **A private code repository**, such as on GitHub | Most hosts fetch the app from there |

Use a different strong password for each, and switch on two-step sign-in everywhere.

**About paid plans.** Free plans are fine for the trial copy. Some pause when nobody uses them, and many have no backups. Use paid plans for the real one.

## 1. Make the secrets

Open a command window in the folder of the app and type:

```
npm run secret
```

It prints three lines: `SESSION_SECRET`, `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Save them in a password manager. Do this once for the trial copy and once for the real one.

Do not change them later. A new `SESSION_SECRET` signs everyone out, and new VAPID keys stop notices on every phone until it is switched on again there.

## 2. Set up Supabase

1. Create a project. Choose the region with care, and save the database password.
2. Open **Connect** and copy the address called **Session pooler**. It uses port **5432**. Do not take "Transaction pooler" (port 6543), because the app does not work with it. Put your database password in the place marked for it. This is `DATABASE_URL`. If the password has characters such as `@`, `/` or `#`, it is easiest to set a new one with only letters and digits.
3. Open **Storage** and create a bucket, for example `files`. Leave **Public** switched **off**. Its name is `SUPABASE_BUCKET`. If the bucket has a size limit for files, set it to at least 50 MB.
4. In the project settings, find the project address (`SUPABASE_URL`) and the secret key, also called `service_role` (`SUPABASE_SERVICE_KEY`). This key opens everything. It belongs only in the two places named in step 3.

You do not need to create any tables. The app does that when it starts, and closes them to Supabase's own public address.

## 3. Write down the settings

The settings go in **two places**:

1. At your web host, on the page usually called **Environment variables** or **Variables**.
2. On your computer, in a file called `.env.live` in the folder of the app. Copy `.env.example`, rename the copy and fill it in. Commands that end in `--live` use it. Commands without `--live` only ever touch your own computer.

`.env.example` explains every setting. The file `.env.live` is never uploaded with the code. Keep it only on a computer that is locked when nobody is there.

Then check them:

```
npm run check -- --live
```

It says in plain words what is missing, and whether the database, the files and the email account can be reached. It sends nothing to anyone and changes nothing.

## 4. Set up the web host

1. Connect the host to your private code repository, and choose **Dockerfile** as the way to build.
2. Fill in the settings from step 3.
3. Run exactly **one** copy ("instance" or "replica"), and switch off automatic scaling. With two copies, people would not see each other's changes right away.
4. Set the port to **3001**, unless the host gives its own `PORT`.
5. Set the health check to `/api/health`.
6. Allow at least 1 GB of memory, and do not choose a plan that puts the app to sleep. Reminders and maintenance plans run in the background.
7. Set `TRUSTED_PROXIES` to `uniquelocal`. If the host documents other addresses for its proxy, use those. This lets the app tell visitors apart.

If a setting is missing, the app does not start, and the log of the host lists what to fill in.

## 5. Connect the domain and email

**Domain.** At the host, add your address, such as `maintenance.example.org`. The host shows one or two DNS records. Whoever manages your domain adds them. After some minutes to a day, the address opens with a lock in the browser. `BASE_URL` must be exactly this address, beginning with `https://` and without a slash at the end.

**Email.** In the email service, add your domain and have the DNS records it shows (SPF, DKIM and DMARC) added too. Without them, emails end up in spam. Then fill in the `SMTP_` settings and `EMAIL_FROM`. Use port 587 or 465.

During the trial, also set `EMAIL_ONLY_TO`, for example to your own address. Everyone else is then held back, whatever happens in the app. You can give several addresses or whole domains, separated by commas.

Good to know:

- Emails written before email was connected are **never** sent later.
- **Settings → Email Log** shows what was sent, what failed and why.
- A failed email is tried again for about ten hours. After that, use **Send Again**.

## 6. Try it on a copy first

Do steps 1 to 5 once for a trial copy, with its own Supabase project, its own secrets and its own address. Never let the trial copy use the real database.

Then create the first Administrator:

```
npm run setup -- --org "Your organization" --name "Your name" --email you@example.org --live
```

It prints a link to choose a password. The link works for 24 hours and only once. Do not pass it on.

Go through this on the trial copy, on a computer and on a phone:

- [ ] Sign in, sign out, and use "Forgot password". The email arrives and is not in spam.
- [ ] Invite a second person. They can join.
- [ ] Create a work order with a photo, finish it, and open the photo again.
- [ ] Restart the app at the host. The photo is still there.
- [ ] Scan a QR code with the phone camera.
- [ ] Switch on notices on a phone and receive one.
- [ ] Make a backup and restore it (step 9).

## 7. Set up the real one

The trial copy stays as it is. The real one gets everything of its own.

1. Rename `.env.live` to `.env.trial`, so that its settings are not lost. Like `.env.live`, it is never uploaded.
2. Do steps 1 to 5 again: new secrets, a new Supabase project and bucket, a second app at the host, the real address. Write the new settings into a new `.env.live`.
3. Run `npm run check -- --live`. It names the database it found. Make sure that this is the **new** one, not the one of the trial.
4. If you will use way A below, create the first Administrator with the `npm run setup` command from step 6. For way B, do **not**, because the database must be empty.

From now on every command with `--live` reaches the real app. To reach the trial copy again, swap the two files, and swap them back afterwards.

## 8. Bring in your real data

Choose **one** way.

**A. From lists of the old system (the usual way).** Export the lists from the old system as CSV files. In the app, open **Settings → Import** and bring in the lists in the order the page shows, because later lists name what is in earlier ones. Each import shows what will happen before anything is saved. Try all of it on the trial copy first, and correct the files until the result is right. Then do the same once on the real one. People brought over get no email and have no password yet. Once the app has its real web address, open **Teams / Users** and click **Send Sign-in Emails**: each of them gets a link to choose a password, which works for 7 days. One person at a time is in the **⋯** menu on their row.

Files with real names and contacts are private. Do not email them around, and delete them when you are done.

**B. From your own computer.** Only if you already entered real data there. Stop the app, then:

```
npm run move-database -- --live
npm run move-files -- --live
```

The new database must be empty. Either everything is copied or nothing, and every count is checked. Your computer keeps its own copy. If copying the files stops half way, run it again; it goes on where it stopped. The invented sample data is refused. Everyone has to sign in again, with the same password.

If your data is not in the folder `.data`, add the folder: `npm run move-database -- other-folder --live`.

## 9. Backups

Supabase's paid plans make their own backups of the database, but **not of pictures and files**. So also make your own, which hold both.

```
npm run backup -- --live
```

This writes one file into the folder `backups`, named after the date and time (in UTC). Copy it to a second place that is not Supabase, not the web host and not only this computer.

**It is not encrypted.** It holds names, contacts, encrypted passwords and the secrets of API keys and webhooks. Keep it where only the two people you named can open it. Passwords to Supabase, the host and email are not in it, so keep those in the password manager.

**Automatic backups.** If the app runs where a disk stays, set `BACKUP_DIR` to a folder there. The app then makes one each day and keeps the newest 14, or as many as `BACKUP_KEEP` says. This is an addition. If that computer is lost, its backups are lost too. Many web hosts empty their disk at every update; there, make the backup from your own computer, at least each week and before every update.

**Practise restoring.** A backup you have never restored is only a hope. Do this before going live, then every three months:

1. Choose an empty place. On your own computer, in PowerShell:

   ```
   $env:DATA_DIR = ".data/practice"
   npm run restore -- backups/the-file.hicbackup
   $env:NODE_ENV = "production"; $env:PORT = "5180"; $env:BASE_URL = "http://localhost:5180"
   npm run build
   npm start
   ```

2. Open `http://localhost:5180` and sign in with your usual password.
3. Look for a recent work order and open a photo.
4. Write down the date and how long it took.
5. Close the window, and delete the folder `.data/practice`. It holds real data.

A copy on your own computer sends no email, and its webhooks are paused.

**In an emergency**, create a new, empty Supabase project with an empty bucket, put its settings in `.env.live`, and run `npm run restore -- backups/the-file.hicbackup --live`. Then give the host the same settings. A backup can never be put over existing data, so you cannot make things worse. What was entered after the backup is lost.

## 10. The trial period

Two to four weeks is usually enough.

1. Keep the old system as the one that counts. Choose one team or one building to use the new app as well.
2. Agree which one is right when they differ, and who decides.
3. Once a week, compare: open work orders, overdue plans, parts in stock.
4. Collect what people miss in one list. Fix what stops their work, and leave the rest for later.
5. When two weeks pass without a serious problem, choose the day to change over.

**The day before:** export everything from the old system one last time, and keep those files safely. Import what changed.

**On the day:** make a backup, remove `EMAIL_ONLY_TO` at the host, invite everyone, and ask them to enter new work only here. Emails held back during the trial are not sent by this.

**Afterwards:** keep the old system readable for a while before cancelling it. Check how long your organization must keep its records.

## Checklist

**Before anyone else gets in**
- [ ] Two people can sign in to each account, with two-step sign-in
- [ ] Secrets are in the password manager, and nowhere else but the host and `.env.live`
- [ ] `npm run check -- --live` reports no problems
- [ ] The address opens with `https://` and a lock
- [ ] The bucket is private
- [ ] The host runs one copy, always on
- [ ] Everything in step 6 works on a computer and on a phone

**Before the change-over**
- [ ] The real lists are imported, and someone who knows them has looked through them
- [ ] Each person has the right role, and nobody is an Administrator without a reason
- [ ] A backup was made **and restored**
- [ ] `EMAIL_ONLY_TO` is removed
- [ ] The old system's last export is stored safely
- [ ] Everyone knows the day, the address and whom to ask

**From then on**
- [ ] Each week: a backup in a second place, and a look at the Email Log for failures
- [ ] Before each update: a backup, then the update on the trial copy first
- [ ] Every three months: practise restoring
- [ ] When someone leaves: deactivate them in the app, and change shared passwords

## When something is wrong

| What you see | What to do |
|---|---|
| The app does not start | Read the last lines of the host's log. Missing settings are listed there |
| "The bucket ... is public" | Make the bucket private in Supabase, then restart |
| Nobody gets email | Settings → Email Log shows the reason. "Held back" means `EMAIL_ONLY_TO` is still set |
| Sign-in does nothing | `BASE_URL` is not exactly the address in the browser |
| "Too many attempts" for everyone at once | `TRUSTED_PROXIES` does not match the host |
| "The data ... is in use" | The app still runs on this computer. Close it first |
| A secret may have leaked | Make a new one at the service it belongs to, change it at the host and in `.env.live`, and restart |
