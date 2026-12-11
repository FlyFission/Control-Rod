# Working as a team

Control Rod runs on one machine and serves a team from there. Each person signs in with their own passkey, holds a role, and every decision they sign goes on the same record. This page covers giving the team an address, inviting people, giving them roles, and exporting the record for an audit.

## 1. Give the team an HTTPS address

Passkeys work only on `localhost` or over HTTPS, so teammates reach the machine through an HTTPS address. Control Rod keeps listening on `127.0.0.1`, and a proxy on the same machine carries HTTPS to it.

[Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) does this with one command and gives the machine a certificate for its tailnet name. Turn on HTTPS certificates for your tailnet once, then on the machine that runs Control Rod:

```sh
tailscale serve --bg 7300
```

It prints the address, for example `https://studio.example.ts.net`. Save it as your team address:

```sh
controlrod team https://studio.example.ts.net
controlrod restart
```

- Every start uses it from now on: `controlrod start`, `controlrod restart` and the desktop app. Everyone, you included, uses this address.
- It is the one address the app accepts writes and passkeys from, and passkeys belong to its host name (set `CONTROLROD_RP_ID` only to use a parent domain instead).
- Passkeys are on for everyone, so every signature names one person and one key.
- `controlrod team` shows the saved address, and `controlrod team --off` goes back to this machine only. `CONTROLROD_ORIGIN` and `CONTROLROD_PASSKEYS` in the environment, when set, take precedence for that launch.
- Any HTTPS reverse proxy on the same machine works the same way. Add any extra host name it sends to `CONTROLROD_ALLOWED_HOSTS` (comma-separated).

A passkey you made on `localhost` belongs to `localhost`. Add one for the new address with `controlrod passkey add`, which opens the team address for you.

## 2. Invite people

Open **Policies**, then **Members and passkeys**, and use **Enroll a member** with their user name and display name. You sign it with your passkey, and the form shows a one-time invitation link on the team address. Send the link to that person only. They open it, create their passkey, and are in. **Invite a member** makes a new link for someone whose link expired.

**Suspend a member** ends their sessions at once and **Reactivate** brings them back. **Remove a member** ends their access for good, and their past signatures stay on the record.

## 3. Give each person a role

A new member can sign in, and every decision on work needs a role. Open **Policies**, then **Qualifications**, and use **Give a role**. (If Policies offers **Issue your own first qualification**, do that first: giving roles needs administrator and policy authority.)

| Role | What they can do |
| --- | --- |
| Contributor | Confirm what a piece of work should do |
| Reviewer | Confirm work, send it back, and accept or release it |
| Administrator | Everything a reviewer does, and manage members, policies and data lanes |

Each role is a qualification for general-service work, and giving one replaces the person's qualification. Safety and Material work needs disciplines and, for Safety, a current license: use **Issue a detailed qualification** for those. A member can also hand one of their roles to someone else for a while with **Delegate authority**.

The control plane checks the role on every decision, inside the same transaction, and a refusal names what is missing.

## 4. Export the record

Every change, who made it and what they signed is on one hash-linked record. Open **Records**, seal the record with your passkey, then use **Export a time window for audit** to download every event in a period. Anyone can check the file on their own machine with `pnpm cr verify`, with no access to your installation. [auditing.md](auditing.md) walks through it.
