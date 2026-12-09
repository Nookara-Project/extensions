# Nookara extensions

TurboWarp / PenguinMod extensions for Nookara: sign-in, payments, data, social, profiles, voice and chat.
Load them as custom extensions from `https://ikelene.net/gallery/extensions/nookara-login.js` (start there), then add the add-ons you need.
Guide: https://nookara.cc/guides/nookara-extensions

## How it's built

`velora_extension.js` stays the one file to edit. `split/build.js` cuts it into a small core and add-ons, using `split/manifest.js` to say which block goes where.

| File in `dist/` | ID |
|---|---|
| `nookara-login.js` (core) | `ikelenenookaralogin` |
| `nookara-payments.js` | `ikelenenookarapayments` |
| `nookara-data.js` | `ikelenenookaradata` |
| `nookara-social.js` | `ikelenenookarasocial` |
| `nookara-profiles.js` | `ikelenenookaraprofiles` |
| `nookara-voice.js` | `ikelenenookaravoice` |
| `nookara-chat.js` | `ikelenenookarachat` |
| `nookara-forums.js` (written by hand in `split/forums.js`) | `ikelenenookaraforums` |

## After changing `velora_extension.js`

```bash
cd split
npm i
node build.js
node check.js
```

- `build.js` stops without writing anything if a new block or socket message type has no home in `manifest.js`, or if a patch no longer matches the source. Add it to the manifest.
- `check.js` runs the blocks of the old extension and the split ones against the same fake server and compares results and requests. It also checks missing-core errors, load order, socket frames, logout and the project converter. Blocks that wait on a popup or a real socket reply are only checked to exist.
- Commit the rebuilt `dist/` and `migrate/block-map.json`.

## Evolving badges (2.4.0)

- Account age, Pro streak and credits are one badge each that levels up. `level of account badge [BADGE]` gives its level (0 if you don't have it).
- `account owns badge [BADGE]?` and `details for account badge [BADGE]` also take the badge's name (`Account age`, `Pro streak`, `Credits`) or slug (`account_age`, `pro`, `credits`), not only the current level's name. The details JSON has `level`, `max_level` and `progress`.

## Polls, forums and dynamic channels (2.3.0)

- Polls: send one, vote, read it, who voted, end it. Event `chat_poll`.
- Forums: list posts, make one, lock / pin, delete. A post is a channel of its own, so the other channel blocks take its channel id.
- Dynamic channels: what a plugin shows, whether it is online, its logs, and pressing a button (also under a message). Bots can send messages with parts.
- The Minecraft blocks also work on servers where game channels became dynamic channels (Ember Link 0.3). There, what a command prints comes as console lines.

## Nookara Chat signs people in itself (2.2.0)

`nookara-chat.js` no longer needs the core. The "sign in to Ember" block takes a homeserver (or a handle like `alice@example.org`), shows that homeserver's own sign-in page, and the Ember blocks then work with that account, there and on other homeservers. The extension ids and every older block are unchanged: a project that signs in through Nookara Login runs as before. Nookara's own blocks (instant messages, friends, payments) still need the core, and say so.

New blocks: sign in to Ember, sign out, signed in?, account property, my servers, and profile fields (set, delete, read one, all of a user's). "Games of a user" also lists games played outside Hyperfocus.
## Homeservers (2.0.13)

Ember servers are communities on homeservers now. Every block that takes `[URL]` also takes one server of a homeserver: `slug@domain`, an invite page link (`https://domain/i/slug[/code]`) or an Ember link (`#/s/slug@domain/...`). A plain homeserver url still means its default server, so old projects run as before.

- Nookara accounts sign in on homeservers whose accounts are Nookara's (`accounts.nookara_identity`, like nookara.cc). Accounts of other homeservers use the username + password block; the homeserver's OAuth page only answers Ember apps.
- Invite links are the homeserver's own page (`url_base` + `slug/code`); one-server instances keep the old Ember link.
- DMs on homeservers are end-to-end encrypted (nke1) and a project holds no keys, so no block reads them; Nookara DM threads mark sealed messages `encrypted: true`.
- Hosting plans are gone: "my hosted servers" answers an empty list with `hosting_plans: "retired"`.
- New blocks: server address / homeserver of a server or user, public servers on a homeserver, personal emojis and server emojis (list, add, rename, delete, id / url / message text), channel and category permission overwrites for roles and members (every channel permission; older servers: roles and view / send / attach only), sync a channel with its category, a member's effective permissions, friends with their status.

## How the add-ons connect

The core sets `runtime.ext_ikelenenookaralogin = this` itself, because neither TurboWarp nor PenguinMod does that for custom extensions. Add-ons use `.api` on it (contract in `/guides/nookara-extensions`). They look it up when used and watch `EXTENSION_ADDED`, because a project loads its extensions in parallel. There is one Nookara socket, owned by the core, and every frame is passed on to the add-ons.

Bump `API_VERSION` in `build.js` only for a breaking change. An add-on refuses a core with a different version and says to update it.

Voice and Chat also reach each other: voice channels on Ember servers need Chat to find the channel, and the server gateway hands voice frames back to Voice. Voice says so if Chat is missing; Chat works alone.

## Project converter

`migrate/` turns a project that used the old all-in-one `velora_extension.js` into one that uses the split extensions (served at `nookara.cc/assets/extensions/migrate.html`). `jszip.min.js` is JSZip (MIT).

## License

MIT, see [LICENSE](LICENSE).
