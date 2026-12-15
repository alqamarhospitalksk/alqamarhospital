# Issue: "Sorry, you have been blocked" on the hospital network

## What happens

After some days of normal use, opening **alqamarhospital.com** from the hospital's internet connection shows:

> Sorry, You have been blocked
> You are unable to access secureservercdv2airo.net

The same site works on any other network (mobile data, home internet).

Affected addresses (the hospital's public IPs):

| Type | Address |
|---|---|
| IPv4 | `119.152.199.10` |
| IPv6 | `2001:4860:7:1722::f8` |

## Cause

- The block is **not in our app**. `secureservercdv2airo.net` is GoDaddy's CDN/firewall, which sits in front of the hosting. It stops the request before it ever reaches our server, so no change to the code or database can lift it.
- Every PC and phone in the hospital reaches the internet through the same public IP. To GoDaddy's firewall, all staff together look like **one very busy visitor**.
- The app also checks the server in the background while screens are open. Before the fix below, the lab and results screens checked every 15 seconds and every operator tab checked every 20 seconds, all day. Together with normal use, that was enough to trip a rate-limit or bot rule after a few days.
- The IPv6 address starts with `2001:4860:`, which is a range Google owns. Traffic from such ranges is often treated as proxy or bot traffic by firewalls. This may be adding to the problem (not confirmed).

## How to fix it

### 1. Ask GoDaddy to unblock and allowlist the IPs (do this first)

1. On the blocked network, open the block page and take a screenshot. Note the **Ray ID / incident ID / reference number** at the bottom of the page.
2. Contact GoDaddy support (chat or phone) and say:
   > My site alqamarhospital.com is blocked at your CDN/firewall (secureservercdv2airo.net) for my office IP. Please unblock it and add it to the allowlist.
3. Give them both IPs: `119.152.199.10` and `2001:4860:7:1722::f8`, and the screenshot or reference number.
4. Ask which rule blocked us (rate limit, bot protection or country filter), so we know if it can happen again.

### 2. If the account has GoDaddy Website Security (firewall), allowlist the IPs yourself

GoDaddy → **My Products** → **Website Security** → **Firewall** → **Settings** → **Access Control** → **Allowlist IP**. Add both addresses.

### 3. Or take the CDN/firewall out of the path

This is a staff-only internal app; it does not need a CDN or bot protection in front of it.

1. In GoDaddy → **Domain** → **DNS**, look at the `A` record for `alqamarhospital.com`.
2. Compare it with the server's IP shown in cPanel (**Shared IP Address** on the cPanel home page).
3. If the record points somewhere else (the CDN/firewall), ask GoDaddy to turn the CDN/firewall off for this domain, or point the `A` record straight at the cPanel IP.
4. HTTPS keeps working: cPanel's AutoSSL issues the certificate. (HTTPS is required, because the login cookie is secure-only.)

### 4. Check the IPv6 path

1. On a hospital PC, open an IP-check website. If it shows the `2001:4860:` address, ask the internet provider why traffic is going through a Google range.
2. Turn off any VPN, "IP Protection" or proxy extension in the browsers.
3. Allowlisting both IPs in step 1 covers this case either way.

### 5. Less background traffic from the app (done in code)

The app now sends far fewer background requests:

- **New "Auto-refresh" dropdown** on the Lab dashboard (`/lab`), Enter results (`/lab/upload`) and the operator's Lab results (`/results`) pages. The choices are **30 seconds, 1 minute (default), 2 minutes, 5 minutes**. The choice is saved in that browser and applies to all its tabs.
- The operator's "result uploaded" pop-up alerts follow the same setting (before: every 20 seconds).
- With longer intervals, the full list reload is also spaced out (at most every 2 minutes, or 4 × the chosen interval).
- Background checks run **only while someone is signed in**. They stop on the login page, after logout, and when the session expires. The update check (every 2 minutes) also no longer runs on the login page.
- As before, nothing is checked while a tab is hidden or minimised, and the **Refresh** button still loads the latest data at once.

The lower request rate makes another block less likely. It does not lift the current block: that still needs steps 1–3.

Files changed: `app/results-refresh-interval.tsx` (new), `app/use-results-polling.ts`, `app/workspace-shell.tsx`, `app/lab/page.tsx`, `app/lab/upload/page.tsx`, `app/results/page.tsx`.

To deploy: push the code and update the hosting as in `deploy/README.md` ("Updating the app later"). There is no database change.

## Workaround until GoDaddy responds

Staff can use the site over mobile data or a phone hotspot, which uses a different IP.
