# Security

## What Farmhand trusts

Farmhand is made for a home or workshop network that you trust. **Set a password in Settings:** until you do, anyone who
can reach its ports can see and change everything in it, send prints to your printers, and read the printer passwords and
API keys saved in it. It's one password for the whole farm, so everyone who has it can do all of that. The README's
[The password](README.md#the-password) says how it works, and what to do if it's forgotten.

- **The password keeps people out of Farmhand only.** The printers, cameras and plugins still answer at their own
  addresses on your network.
- **Farmhand is served over plain `http`:** someone able to listen in on your network could read the password as it's
  typed. Use one you use nowhere else.
- **Don't put Farmhand on the internet, with a password or without:** no port forwarding to 3636, 4545 or
  8554. To use it from elsewhere, connect to your network with a VPN (WireGuard, Tailscale).
- On a network with guests or devices you don't trust, keep Farmhand and the printers apart from them, with a VLAN or
  firewall rules.
- **A plugin's page can do anything Farmhand's own page can.** Its permissions limit what its container may read through
  the plugin API, not what its page does in your browser. Only add plugins you trust.
- The server's container can mount network shares, which takes extra privileges (`SYS_ADMIN`, and no AppArmor profile).
  Run it on a computer where that's acceptable.
- **Another website open in your browser can't read Farmhand's answers.** Only Farmhand's own page can: the one on port
  3636 of the address or name you opened it at. If you open it another way (through your own web server, say) and it
  can't reach Farmhand, put that address in the `.env` file beside `docker-compose.yml`, like
  `FARMHAND_CORS_ORIGINS=https://farm.example`, and run `sudo docker compose up -d`.
- Camera streams passed on by go2rtc (port 8554) don't ask for the password.
- The database's port (2727) can only be reached from the computer Farmhand runs on.
- The settings copy on your NAS holds the printers' API keys and passwords: keep that folder private.

## Which versions get fixes

The newest one. `sudo sh update.sh` brings an installation up to date.

## Reporting a problem

Please don't open a public issue for a security problem. Use **Report a vulnerability** on the repository's
[Security page](https://github.com/The-Original-Reth/farmhand/security), which only the maintainers can see. Say which
version you have, what someone could do, and the steps that show it.
